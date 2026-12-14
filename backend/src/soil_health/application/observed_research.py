"""Verified, preloaded local artifacts for aggregate observed-research routes."""

import csv
import io
import json
import re
import stat as stat_module
import zipfile
from dataclasses import dataclass
from pathlib import PurePosixPath
from typing import Any

from pydantic import ValidationError

from soil_health.api.errors import ApiError
from soil_health.api.schemas.observed_research import (
    ObservedDownloads,
    ObservedResearchSnapshot,
)
from soil_health.application.artifact_verification import (
    read_verified_owner_only_file as _read_verified_file,
)
from soil_health.application.artifact_verification import (
    reject_duplicate_json_pairs as _reject_duplicate_pairs,
)
from soil_health.application.artifact_verification import (
    reject_non_finite_json_constant as _reject_non_finite_constant,
)
from soil_health.config import Settings

_MAX_SNAPSHOT_BYTES = 1024 * 1024
_MAX_REPORT_BYTES = 10 * 1024 * 1024
_MAX_REPORT_UNCOMPRESSED_BYTES = 5 * 1024 * 1024
_MAX_REPORT_MEMBERS = 32
_MAX_REPORT_COMPRESSION_RATIO = 200
_MAX_TEMPLATE_BYTES = 5 * 1024 * 1024
_REPORT_ROOT = "observed-upland-research-reports-v0.1"
_ALLOWED_REPORT_MEMBERS = {
    f"{_REPORT_ROOT}/README.md",
    f"{_REPORT_ROOT}/01_research_design.md",
    f"{_REPORT_ROOT}/02_qc_addendum.md",
    f"{_REPORT_ROOT}/03_pca_mds_pilot_report.md",
    f"{_REPORT_ROOT}/04_region_centered_sensitivity.md",
    f"{_REPORT_ROOT}/05_representative_indicator_shortlist.md",
    f"{_REPORT_ROOT}/06_domain_diagnostic_report.md",
    f"{_REPORT_ROOT}/07_regional_comparison_report.md",
    f"{_REPORT_ROOT}/08_study_contract.json",
    f"{_REPORT_ROOT}/09_site_snapshot.json",
}
_ALLOWED_REPORT_SUFFIXES = {".json", ".md"}
_SNAPSHOT_FORBIDDEN_PATTERNS = (
    re.compile(rb"\bUF-\d{4}\b"),
    re.compile(rb"/" + rb"home/"),
    re.compile(rb'"(?:row_id|source_excel_row|street_address|latitude|longitude|gps)"\s*:'),
)
_REPORT_FORBIDDEN_PATTERNS = (
    re.compile(rb"\bUF-\d{4}\b"),
    re.compile(rb"/" + rb"home/"),
    re.compile(rb"certification_number\s*[:=]\s*[\"']?\d", re.IGNORECASE),
)
_REPORT_FORBIDDEN_JSON_KEYS = {
    "address",
    "certification_number",
    "gps",
    "latitude",
    "locality_name",
    "longitude",
    "measurements",
    "pnu",
    "raw_measurements",
    "raw_values",
    "records",
    "region_name",
    "row_id",
    "row_level_records",
    "sample_id",
    "source_excel_row",
    "source_serial",
    "street_address",
}
_MANAGEMENT_HEADER = (
    "row_id",
    "source_excel_row",
    "region",
    "locality",
    "source_serial",
    "management_system",
    "certification_type",
    "organic_years",
    "crop_group",
    "crop_name",
    "rotation",
    "cover_crop",
    "green_manure",
    "tillage_system",
    "organic_amendment",
    "compost_rate",
    "livestock_manure_use",
    "chemical_fertilizer_use",
    "irrigation",
    "drainage",
    "sampling_year_confirmed",
    "sampling_date",
    "sampling_depth_from_cm",
    "sampling_depth_to_cm",
    "notes",
)
_FORMULA_PREFIXES = ("=", "+", "-", "@")


@dataclass(frozen=True, slots=True)
class ObservedResearchArtifacts:
    snapshot: ObservedResearchSnapshot
    report: bytes | None
    management_template: bytes | None


def _contains_forbidden_json_key(value: Any) -> bool:
    if isinstance(value, dict):
        return any(
            key.lower() in _REPORT_FORBIDDEN_JSON_KEYS or _contains_forbidden_json_key(child)
            for key, child in value.items()
        )
    if isinstance(value, list):
        return any(_contains_forbidden_json_key(child) for child in value)
    return False


def _parse_snapshot(content: bytes) -> ObservedResearchSnapshot:
    if any(pattern.search(content) for pattern in _SNAPSHOT_FORBIDDEN_PATTERNS):
        raise ApiError(
            503,
            "observed_snapshot_contract_error",
            "관측 연구 집계 snapshot에 행 단위 또는 로컬 경로 표식이 포함되어 있습니다.",
        )
    try:
        decoded = content.decode("utf-8")
        json.loads(
            decoded,
            object_pairs_hook=_reject_duplicate_pairs,
            parse_constant=_reject_non_finite_constant,
        )
        snapshot = ObservedResearchSnapshot.model_validate_json(content, strict=True)
        if snapshot.downloads.reports_available or snapshot.downloads.management_template_available:
            raise ValueError("on-disk snapshot download availability must default to false")
        return snapshot
    except (UnicodeDecodeError, json.JSONDecodeError, ValidationError, ValueError) as exc:
        raise ApiError(
            503,
            "observed_snapshot_contract_error",
            "관측 연구 집계 snapshot이 엄격한 API 계약과 일치하지 않습니다.",
        ) from exc


def _validate_report_archive(content: bytes, snapshot_content: bytes) -> None:
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            if archive.comment:
                raise ValueError("report archive comments are not allowed")
            members = archive.infolist()
            if not 1 <= len(members) <= _MAX_REPORT_MEMBERS:
                raise ValueError("report archive member count is outside policy")
            names = [item.filename for item in members]
            if len(names) != len(set(names)):
                raise ValueError("report archive contains duplicate member names")
            if set(names) != _ALLOWED_REPORT_MEMBERS:
                raise ValueError("report archive members must equal the reviewed allowlist")

            declared_total = 0
            extracted_total = 0
            embedded_snapshot: bytes | None = None
            for member in members:
                path = PurePosixPath(member.filename)
                encoded_name = member.filename.encode("utf-8", errors="strict")
                unix_mode = member.external_attr // (1 << 16) if member.create_system == 3 else 0
                unix_type = stat_module.S_IFMT(unix_mode)
                if (
                    member.is_dir()
                    or "\\" in member.filename
                    or path.is_absolute()
                    or ".." in path.parts
                    or not path.parts
                    or path.parts[0] != _REPORT_ROOT
                    or path.suffix.lower() not in _ALLOWED_REPORT_SUFFIXES
                    or member.flag_bits & 0x1
                    or member.comment
                    or member.extra
                    or unix_type not in {0, stat_module.S_IFREG}
                    or any(pattern.search(encoded_name) for pattern in _REPORT_FORBIDDEN_PATTERNS)
                ):
                    raise ValueError("report archive member violates path/type policy")
                declared_total += member.file_size
                if declared_total > _MAX_REPORT_UNCOMPRESSED_BYTES:
                    raise ValueError("report archive uncompressed size exceeds policy")
                if member.file_size > 0:
                    if member.compress_size <= 0:
                        raise ValueError("report archive compression metadata is invalid")
                    if member.file_size / member.compress_size > _MAX_REPORT_COMPRESSION_RATIO:
                        raise ValueError("report archive compression ratio exceeds policy")
                member_content = archive.read(member)
                extracted_total += len(member_content)
                if extracted_total > _MAX_REPORT_UNCOMPRESSED_BYTES:
                    raise ValueError("report archive extracted size exceeds policy")
                if len(member_content) != member.file_size:
                    raise ValueError("report archive member size does not match metadata")
                if any(pattern.search(member_content) for pattern in _REPORT_FORBIDDEN_PATTERNS):
                    raise ValueError("report archive contains row-level or local-path markers")
                if path.suffix.lower() == ".md":
                    markdown = member_content.decode("utf-8")
                    if "\x00" in markdown or any(
                        ord(character) < 32 and character not in "\t\n\r" for character in markdown
                    ):
                        raise ValueError("report Markdown must be safe UTF-8 text")
                if path.suffix.lower() == ".json":
                    report_json = json.loads(
                        member_content.decode("utf-8"),
                        object_pairs_hook=_reject_duplicate_pairs,
                        parse_constant=_reject_non_finite_constant,
                    )
                    if _contains_forbidden_json_key(report_json):
                        raise ValueError("report JSON contains row-level keys")
                if member.filename == f"{_REPORT_ROOT}/09_site_snapshot.json":
                    embedded_snapshot = member_content
            if embedded_snapshot != snapshot_content:
                raise ValueError("report archive snapshot does not match configured snapshot")
    except (OSError, RuntimeError, ValueError, zipfile.BadZipFile) as exc:
        raise ApiError(
            503,
            "observed_report_contract_error",
            "관측 연구 보고서 archive가 reports-only 계약과 일치하지 않습니다.",
        ) from exc


def _validate_management_template(content: bytes, snapshot: ObservedResearchSnapshot) -> None:
    try:
        decoded = content.decode("utf-8-sig")
        if "\x00" in decoded:
            raise ValueError("management template contains a NUL byte")
        rows = list(csv.reader(io.StringIO(decoded, newline="")))
        if not rows or tuple(rows[0]) != _MANAGEMENT_HEADER:
            raise ValueError("management template header does not match the contract")
        data_rows = rows[1:]
        if len(data_rows) != snapshot.cohort.total_samples:
            raise ValueError("management template row count does not match the cohort")
        row_ids: set[str] = set()
        source_rows: set[int] = set()
        source_keys: set[tuple[str, int]] = set()
        for row in data_rows:
            if len(row) != len(_MANAGEMENT_HEADER):
                raise ValueError("management template row width does not match the header")
            row_id, source_row, region, locality, source_serial, *_ = row
            if not re.fullmatch(r"UF-\d{4}", row_id) or row_id in row_ids:
                raise ValueError("management template row IDs must be unique UF identifiers")
            if not source_row.isdigit() or int(source_row) <= 0 or int(source_row) in source_rows:
                raise ValueError("management template source rows must be unique positive integers")
            if not source_serial.isdigit() or int(source_serial) <= 0 or not region or not locality:
                raise ValueError("management template linking columns are incomplete")
            source_key = (region, int(source_serial))
            if source_key in source_keys:
                raise ValueError("management template stable source keys must be unique")
            if any(cell.lstrip().startswith(_FORMULA_PREFIXES) for cell in row):
                raise ValueError("management template contains a spreadsheet formula prefix")
            if any(cell.strip() for cell in row[5:]):
                raise ValueError("management template editable metadata cells must be blank")
            row_ids.add(row_id)
            source_rows.add(int(source_row))
            source_keys.add(source_key)
    except (csv.Error, UnicodeDecodeError, ValueError) as exc:
        raise ApiError(
            503,
            "management_template_contract_error",
            "관리체계 입력 양식이 고정 header·행 수·안전 셀 계약과 일치하지 않습니다.",
        ) from exc


def load_observed_research_artifacts(settings: Settings) -> ObservedResearchArtifacts:
    if not settings.observed_research_enabled:
        raise ApiError(
            404, "observed_research_not_enabled", "관측 연구 기능이 활성화되지 않았습니다."
        )
    snapshot_content = _read_verified_file(
        settings.observed_research_snapshot_path,
        settings.observed_research_snapshot_sha256,
        artifact_label="관측 연구 집계 snapshot",
        not_configured_code="observed_research_not_configured",
        checksum_code="observed_snapshot_checksum_mismatch",
        max_bytes=_MAX_SNAPSHOT_BYTES,
    )
    snapshot = _parse_snapshot(snapshot_content)

    report: bytes | None = None
    management_template: bytes | None = None
    if settings.observed_downloads_enabled:
        if settings.observed_research_report_path is not None:
            report = _read_verified_file(
                settings.observed_research_report_path,
                settings.observed_research_report_sha256,
                artifact_label="관측 연구 보고서",
                not_configured_code="observed_report_not_configured",
                checksum_code="observed_report_checksum_mismatch",
                max_bytes=_MAX_REPORT_BYTES,
            )
            _validate_report_archive(report, snapshot_content)
        if settings.observed_management_template_path is not None:
            management_template = _read_verified_file(
                settings.observed_management_template_path,
                settings.observed_management_template_sha256,
                artifact_label="관리체계 입력 양식",
                not_configured_code="management_template_not_configured",
                checksum_code="management_template_checksum_mismatch",
                max_bytes=_MAX_TEMPLATE_BYTES,
            )
            _validate_management_template(management_template, snapshot)

    downloads = ObservedDownloads(
        reports_available=report is not None,
        management_template_available=management_template is not None,
    )
    return ObservedResearchArtifacts(
        snapshot=snapshot.model_copy(update={"downloads": downloads}),
        report=report,
        management_template=management_template,
    )
