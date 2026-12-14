"""Dataset-first XLSX/CSV upload parser for workspace projects."""

from __future__ import annotations

import csv
import io
import re
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from pathlib import PurePath
from typing import Literal

from openpyxl import load_workbook

SoilSystem = Literal["upland", "paddy"]

MAX_UPLOAD_BYTES = 5_000_000
MAX_ROWS = 3_000
MAX_COLUMNS = 128
MAX_HEADER_CHARACTERS = 255
MAX_ABS_MEASUREMENT_VALUE = 1_000_000_000
MIN_COMPLETE_ROWS = 30
MIN_INDICATORS = 1

LAND_USE_HEADERS = ("토지이용", "논밭구분", "경지구분", "land_use", "landuse")
REGION_HEADERS = ("권역", "지역", "시도", "region", "province")


class WorkspaceUploadError(ValueError):
    def __init__(self, code: str, message: str, *, details: tuple[str, ...] = ()) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details


@dataclass(frozen=True, slots=True)
class IndicatorItem:
    key: str
    display_name: str
    aliases: tuple[str, ...]


def _item(key: str, display_name: str, *aliases: str) -> IndicatorItem:
    return IndicatorItem(key, display_name, (key, display_name, *aliases))


_SHARED = {
    "bulk_density": _item("bulk_density", "용적밀도", "bulk density", "bd"),
    "water_stable_aggregates": _item(
        "water_stable_aggregates", "내수성입단율", "내수성 입단율", "water stable aggregates", "wsa"
    ),
    "water_holding_capacity": _item(
        "water_holding_capacity", "수분보유력", "수분 보유력", "water holding capacity", "whc"
    ),
    "soil_hardness": _item("soil_hardness", "경도", "토양경도", "soil hardness"),
    "ph": _item("ph", "pH", "soil ph", "산도"),
    "organic_matter": _item("organic_matter", "유기물", "유기물함량", "organic matter", "om"),
    "available_phosphorus": _item(
        "available_phosphorus", "유효인산", "유효 인산", "available phosphorus", "avail p"
    ),
    "total_nitrogen": _item("total_nitrogen", "총질소", "총 질소", "total nitrogen", "tn"),
    "cation_exchange_capacity": _item(
        "cation_exchange_capacity",
        "양이온교환용량",
        "양이온 교환용량",
        "cation exchange capacity",
        "cec",
    ),
    "exchangeable_ca": _item(
        "exchangeable_ca", "치환성 칼슘", "치환성칼슘", "exchangeable calcium", "ex ca"
    ),
    "exchangeable_k": _item(
        "exchangeable_k", "치환성 칼륨", "치환성칼륨", "exchangeable potassium", "ex k"
    ),
    "exchangeable_mg": _item(
        "exchangeable_mg", "치환성 마그네슘", "치환성마그네슘", "exchangeable magnesium", "ex mg"
    ),
    "exchangeable_na": _item(
        "exchangeable_na", "치환성 나트륨", "치환성나트륨", "exchangeable sodium", "ex na"
    ),
    "soil_respiration": _item("soil_respiration", "토양호흡", "토양 호흡", "soil respiration"),
    "microbial_biomass_carbon": _item(
        "microbial_biomass_carbon",
        "미생물체 탄소",
        "미생물체탄소",
        "microbial biomass carbon",
        "mbc",
    ),
    "microbial_biomass_nitrogen": _item(
        "microbial_biomass_nitrogen",
        "미생물체 질소",
        "미생물체질소",
        "microbial biomass nitrogen",
        "mbn",
    ),
    "dehydrogenase_activity": _item("dehydrogenase_activity", "DHA", "dehydrogenase", "탈수소효소"),
    "beta_glucosidase_activity": _item(
        "beta_glucosidase_activity",
        "β-Glu",
        "beta glucosidase",
        "β-glucosidase",
        "베타글루코시다아제",
    ),
    "urease_activity": _item("urease_activity", "URE", "urease", "우레아제"),
    "ap_activity": _item("ap_activity", "AP", "acid phosphatase", "인산가수분해효소"),
}

# 논·밭 기본 목록 밖이지만 알아보는 지표(브라우저 사전과 같다). 연구자는 이 중 일부만 올려도 된다.
_EXTRA_KNOWN = {
    "porosity": _item("porosity", "공극률", "공극율", "porosity", "총공극률"),
    "ec": _item("ec", "EC", "electrical conductivity", "전기전도도"),
    "available_silicate": _item(
        "available_silicate", "유효규산", "유효 규산", "available silicate", "avail si"
    ),
}

INDICATOR_CATALOGS: dict[SoilSystem, tuple[IndicatorItem, ...]] = {
    "upland": (
        _SHARED["urease_activity"],
        _SHARED["microbial_biomass_nitrogen"],
        _SHARED["exchangeable_ca"],
        _SHARED["total_nitrogen"],
        _SHARED["exchangeable_na"],
        _SHARED["water_stable_aggregates"],
        _SHARED["bulk_density"],
        _SHARED["beta_glucosidase_activity"],
        _SHARED["dehydrogenase_activity"],
        _EXTRA_KNOWN["ec"],
        _SHARED["ph"],
        _SHARED["organic_matter"],
        _SHARED["microbial_biomass_carbon"],
        _SHARED["ap_activity"],
        _SHARED["soil_respiration"],
        _SHARED["exchangeable_mg"],
        _SHARED["exchangeable_k"],
        _SHARED["available_phosphorus"],
        _SHARED["cation_exchange_capacity"],
        _SHARED["soil_hardness"],
        _SHARED["water_holding_capacity"],
    ),
    "paddy": (
        _SHARED["bulk_density"],
        _SHARED["water_stable_aggregates"],
        _SHARED["water_holding_capacity"],
        _SHARED["soil_hardness"],
        _SHARED["ph"],
        _SHARED["organic_matter"],
        _SHARED["available_phosphorus"],
        _EXTRA_KNOWN["available_silicate"],
        _SHARED["total_nitrogen"],
        _SHARED["cation_exchange_capacity"],
        _SHARED["exchangeable_ca"],
        _SHARED["exchangeable_k"],
        _SHARED["exchangeable_mg"],
        _SHARED["exchangeable_na"],
        _SHARED["soil_respiration"],
        _SHARED["microbial_biomass_carbon"],
        _SHARED["microbial_biomass_nitrogen"],
        _SHARED["dehydrogenase_activity"],
        _SHARED["beta_glucosidase_activity"],
        _SHARED["urease_activity"],
        _SHARED["ap_activity"],
    ),
}


@dataclass(frozen=True, slots=True)
class ParsedWorkspaceUpload:
    file_name: str
    land_use: SoilSystem
    total_rows: int
    complete_rows: int
    excluded_rows: int
    exact_duplicate_rows: int
    indicator_keys: tuple[str, ...]
    values: tuple[tuple[float, ...], ...]
    regions: tuple[str, ...]
    region_count: int
    ignored_columns: tuple[str, ...]
    headers: tuple[str, ...]


_REMOVE_UNITS = re.compile(r"\([^)]*\)|\[[^\]]*\]")
_NOT_WORD = re.compile(r"[^a-z0-9가-힣]+")
_DECIMAL = re.compile(r"^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$")
_GROUPED = re.compile(r"^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d*)?(?:[eE][+-]?\d+)?$")


def normalize_column_name(value: str) -> str:
    normalized = value.strip().casefold().replace("β", "beta")
    normalized = _REMOVE_UNITS.sub("", normalized)
    return _NOT_WORD.sub("", normalized)


def _sheet_cell(value: object) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int | float | Decimal):
        return str(value)
    return str(value).strip()


def _read_xlsx_table(content: bytes) -> list[list[str]]:
    try:
        workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    except Exception as exc:
        raise WorkspaceUploadError(
            "xlsx_parse_invalid",
            "엑셀 파일을 해석하지 못했습니다. 암호화·손상·매크로 전용 파일은 지원하지 않습니다.",
        ) from exc
    try:
        for sheet in workbook.worksheets:
            rows = [
                [_sheet_cell(cell) for cell in row]
                for row in sheet.iter_rows(values_only=True)
                if any(_sheet_cell(cell) for cell in row)
            ]
            if len(rows) >= 2:
                return rows
    finally:
        workbook.close()
    raise WorkspaceUploadError("empty_file", "분석할 수 있는 시트를 찾지 못했습니다.")


def _read_delimited_table(content: bytes, *, delimiter: str | None = None) -> list[list[str]]:
    try:
        text = content.decode("utf-8-sig", errors="strict")
    except UnicodeDecodeError as exc:
        raise WorkspaceUploadError(
            "csv_encoding_invalid", "CSV/TSV는 유효한 UTF-8이어야 합니다."
        ) from exc
    if not text.strip():
        raise WorkspaceUploadError("empty_file", "파일에 분석할 내용이 없습니다.")
    first_line = text.splitlines()[0] if text.splitlines() else ""
    chosen = delimiter or max((",", "\t", ";"), key=lambda candidate: first_line.count(candidate))
    try:
        table = [
            [cell.strip() for cell in row]
            for row in csv.reader(io.StringIO(text, newline=""), delimiter=chosen, strict=True)
            if any(cell.strip() for cell in row)
        ]
    except csv.Error as exc:
        raise WorkspaceUploadError(
            "invalid_csv_syntax", "CSV/TSV 문법을 해석할 수 없습니다."
        ) from exc
    return table


def _table_for(content: bytes, *, filename: str) -> list[list[str]]:
    if len(content) > MAX_UPLOAD_BYTES:
        raise WorkspaceUploadError("file_too_large", "파일은 최대 5 MB까지 허용됩니다.")
    if not content:
        raise WorkspaceUploadError("empty_file", "빈 파일은 가져올 수 없습니다.")
    extension = PurePath(filename).suffix.lower()
    if extension in {".xlsx", ".xlsm"}:
        return _read_xlsx_table(content)
    if extension == ".xls":
        raise WorkspaceUploadError(
            "legacy_xls_unsupported",
            "이전 형식 .xls는 지원하지 않습니다. Excel에서 .xlsx 또는 CSV UTF-8로 저장해 주세요.",
        )
    if extension in {".csv", ".txt"}:
        return _read_delimited_table(content)
    if extension == ".tsv":
        return _read_delimited_table(content, delimiter="\t")
    raise WorkspaceUploadError(
        "unsupported_file_type", "지원 파일은 .xlsx, .xlsm, .csv, .tsv입니다."
    )


def _land_use_value(value: str) -> SoilSystem | None:
    normalized = normalize_column_name(value)
    if normalized in {"논", "paddy", "ricepaddy"}:
        return "paddy"
    if normalized in {"밭", "upland", "field"}:
        return "upland"
    return None


def _indices_for_header(headers: list[str], candidates: tuple[str, ...]) -> list[int]:
    normalized = {normalize_column_name(candidate) for candidate in candidates}
    return [
        index for index, header in enumerate(headers) if normalize_column_name(header) in normalized
    ]


def _parse_number(value: str) -> float | None:
    raw = value.strip()
    if raw == "" or re.match(r"^(na|n/a|null|nan|-+)$", raw, flags=re.IGNORECASE):
        return None
    token = raw[:-1].strip() if raw.endswith("%") else raw
    if not (_DECIMAL.fullmatch(token) or _GROUPED.fullmatch(token)):
        raise WorkspaceUploadError("invalid_numeric_value", "측정값은 숫자로 입력해 주세요.")
    try:
        decimal = Decimal(token.replace(",", ""))
    except InvalidOperation as exc:
        raise WorkspaceUploadError(
            "invalid_numeric_value", "측정값은 숫자로 입력해 주세요."
        ) from exc
    if not decimal.is_finite() or abs(decimal) > MAX_ABS_MEASUREMENT_VALUE:
        raise WorkspaceUploadError(
            "value_out_of_range", "계산 안전 범위를 벗어난 측정값이 있습니다."
        )
    return float(decimal)


def recognition_order(land_use: SoilSystem) -> tuple[IndicatorItem, ...]:
    """논·밭 기본 지표 순서를 먼저, 나머지 알아보는 지표를 뒤에 둔다."""
    primary = INDICATOR_CATALOGS[land_use]
    keys = {item.key for item in primary}
    rest = [item for item in (*_SHARED.values(), *_EXTRA_KNOWN.values()) if item.key not in keys]
    return (*primary, *rest)


def _catalog_indices(
    headers: list[str], land_use: SoilSystem
) -> tuple[list[tuple[int, IndicatorItem]], list[str], list[str]]:
    normalized_headers = [normalize_column_name(header) for header in headers]
    found: list[tuple[int, IndicatorItem]] = []
    claimed: set[int] = set()
    ambiguous: list[str] = []
    for indicator in recognition_order(land_use):
        aliases = {normalize_column_name(alias) for alias in indicator.aliases}
        matches = [
            index
            for index, header in enumerate(normalized_headers)
            if header in aliases and index not in claimed
        ]
        if not matches:
            continue
        if len(matches) > 1:
            ambiguous.append(indicator.display_name)
        claimed.add(matches[0])
        found.append((matches[0], indicator))
    found.sort(key=lambda entry: entry[0])  # 연구자 파일의 열 순서
    found_keys = {indicator.key for _, indicator in found}
    missing_primary = [
        indicator.display_name
        for indicator in INDICATOR_CATALOGS[land_use]
        if indicator.key not in found_keys
    ]
    return found, missing_primary, ambiguous


def _count_exact_duplicate_rows(values: tuple[tuple[float, ...], ...]) -> int:
    fingerprints: dict[tuple[float, ...], int] = {}
    for row in values:
        fingerprints[row] = fingerprints.get(row, 0) + 1
    return sum(max(0, count - 1) for count in fingerprints.values())


def parse_workspace_upload(
    content: bytes,
    *,
    filename: str,
    land_use: SoilSystem | None = None,
) -> ParsedWorkspaceUpload:
    table = _table_for(content, filename=filename)
    if len(table) < 2:
        raise WorkspaceUploadError("empty_file", "헤더와 데이터 행을 확인해 주세요.")
    headers = table[0]
    data_rows = table[1:]
    if len(headers) > MAX_COLUMNS:
        raise WorkspaceUploadError(
            "too_many_columns", f"열은 {MAX_COLUMNS}개까지 불러올 수 있습니다."
        )
    if any(not header.strip() or len(header) > MAX_HEADER_CHARACTERS for header in headers):
        raise WorkspaceUploadError("invalid_header", "첫 행의 열 이름을 정리해 주세요.")
    if len(data_rows) > MAX_ROWS:
        raise WorkspaceUploadError("too_many_rows", f"행은 {MAX_ROWS:,}개까지 불러올 수 있습니다.")

    land_use_columns = _indices_for_header(headers, LAND_USE_HEADERS)
    if len(land_use_columns) > 1:
        raise WorkspaceUploadError(
            "ambiguous_land_use_columns",
            "논·밭 메타데이터 열이 두 개 이상입니다.",
            details=tuple(headers[index] for index in land_use_columns),
        )
    land_use_column = land_use_columns[0] if land_use_columns else -1
    explicit_land_uses: set[SoilSystem] = set()
    unknown_land_uses: set[str] = set()
    missing_land_use_rows = 0
    if land_use_column >= 0:
        for row in data_rows:
            raw_value = (row[land_use_column] if land_use_column < len(row) else "").strip()
            parsed_land_use = _land_use_value(raw_value)
            if parsed_land_use:
                explicit_land_uses.add(parsed_land_use)
            elif raw_value:
                unknown_land_uses.add(raw_value[:40])
            elif any(cell.strip() for cell in row):
                missing_land_use_rows += 1
    if missing_land_use_rows > 0:
        raise WorkspaceUploadError("unknown_land_use", "토지이용 열이 비어 있는 행이 있습니다.")
    if unknown_land_uses:
        raise WorkspaceUploadError(
            "unknown_land_use",
            "토지이용 열에 논·밭으로 확인할 수 없는 값이 있습니다.",
            details=tuple(sorted(unknown_land_uses)[:8]),
        )
    if len(explicit_land_uses) > 1:
        raise WorkspaceUploadError(
            "mixed_land_use", "논과 밭이 섞인 파일은 하나의 분석으로 합치지 않습니다."
        )
    explicit = next(iter(explicit_land_uses), None)
    if land_use and explicit and land_use != explicit:
        raise WorkspaceUploadError(
            "land_use_mismatch", "선택한 토지이용과 파일의 논·밭 구분이 일치하지 않습니다."
        )
    resolved_land_use = land_use or explicit
    if resolved_land_use is None:
        raise WorkspaceUploadError("land_use_required", "파일에서 논·밭을 확정할 수 없습니다.")

    found, missing_primary, ambiguous = _catalog_indices(headers, resolved_land_use)
    if len(found) < MIN_INDICATORS:
        raise WorkspaceUploadError(
            "no_indicators",
            "알아볼 수 있는 토양 지표 열이 없습니다.",
            details=tuple(missing_primary),
        )
    indicator_indices = [index for index, _ in found]
    indicators = [indicator for _, indicator in found]
    if ambiguous:
        raise WorkspaceUploadError(
            "ambiguous_indicators",
            "같은 지표로 해석되는 열이 둘 이상 있습니다.",
            details=tuple(ambiguous),
        )

    region_columns = _indices_for_header(headers, REGION_HEADERS)
    region_column = region_columns[0] if region_columns else -1
    used = {index for index in [land_use_column, region_column, *indicator_indices] if index >= 0}
    ignored_columns = tuple(header for index, header in enumerate(headers) if index not in used)
    values: list[tuple[float, ...]] = []
    regions: list[str] = []
    excluded_rows = 0
    for row_index, row in enumerate(data_rows, start=2):
        if len(row) > len(headers):
            raise WorkspaceUploadError(
                "row_width_invalid", f"{row_index}행의 열 수가 헤더보다 많습니다."
            )
        padded = [*row, *([""] * (len(headers) - len(row)))]
        try:
            numeric = tuple(_parse_number(padded[index]) for index in indicator_indices)
        except WorkspaceUploadError as exc:
            raise WorkspaceUploadError(exc.code, f"{row_index}행: {exc.message}") from exc
        if any(value is None for value in numeric):
            excluded_rows += 1
            continue
        complete = tuple(value for value in numeric if value is not None)
        values.append(complete)
        region = padded[region_column].strip()[:40] if region_column >= 0 else ""
        regions.append(region or "전체")

    parsed_values = tuple(values)
    if len(parsed_values) < MIN_COMPLETE_ROWS:
        raise WorkspaceUploadError(
            "too_few_complete_rows",
            f"독립 포장 완전사례가 {MIN_COMPLETE_ROWS}행 이상 필요합니다.",
        )
    if len(parsed_values) <= len(indicators):
        raise WorkspaceUploadError(
            "too_few_complete_rows",
            "완전사례 수가 지표 수보다 많아야 상관·PCA가 성립합니다.",
        )
    constant_indicators = [
        indicator.display_name
        for index, indicator in enumerate(indicators)
        if len({row[index] for row in parsed_values}) < 2
    ]
    if constant_indicators:
        raise WorkspaceUploadError(
            "constant_indicators",
            "모든 분석 행에서 값이 같은 지표가 있습니다.",
            details=tuple(constant_indicators),
        )

    return ParsedWorkspaceUpload(
        file_name=PurePath(filename.replace("\\", "/")).name[:255] or "upload",
        land_use=resolved_land_use,
        total_rows=len(data_rows),
        complete_rows=len(parsed_values),
        excluded_rows=excluded_rows,
        exact_duplicate_rows=_count_exact_duplicate_rows(parsed_values),
        indicator_keys=tuple(indicator.key for indicator in indicators),
        values=parsed_values,
        regions=tuple(regions),
        region_count=len(set(regions)),
        ignored_columns=ignored_columns,
        headers=tuple(headers),
    )
