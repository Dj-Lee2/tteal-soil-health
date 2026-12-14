"""Strict v0.1 UTF-8 comma-separated wide CSV parser."""

import csv
import io
from dataclasses import dataclass

MAX_UPLOAD_BYTES = 5_000_000
MAX_COLUMNS = 512
MAX_HEADER_CHARACTERS = 255
MAX_CELL_CHARACTERS = 10_000


class CsvContractError(ValueError):
    def __init__(self, code: str, message: str, *, column: str | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.column = column


@dataclass(frozen=True, slots=True)
class ParsedWideCsv:
    headers: tuple[str, ...]
    rows: tuple[tuple[str, ...], ...]

    @property
    def row_count(self) -> int:
        return len(self.rows)

    def column_values(self, name: str) -> tuple[str, ...]:
        index = self.headers.index(name)
        return tuple(row[index] for row in self.rows)


def parse_wide_csv(content: bytes, *, filename: str) -> ParsedWideCsv:
    if len(content) > MAX_UPLOAD_BYTES:
        raise CsvContractError("file_too_large", "CSV 파일은 최대 5 MB까지 허용됩니다.")
    if not filename.lower().endswith(".csv"):
        raise CsvContractError("csv_extension_required", "v0.1은 .csv 파일만 허용합니다.")
    if not content:
        raise CsvContractError("csv_empty", "빈 CSV 파일은 가져올 수 없습니다.")

    try:
        text = content.decode("utf-8-sig", errors="strict")
    except UnicodeDecodeError as exc:
        raise CsvContractError("csv_encoding_invalid", "CSV는 유효한 UTF-8이어야 합니다.") from exc
    if "\x00" in text:
        raise CsvContractError("csv_nul_invalid", "CSV에 NUL 문자를 포함할 수 없습니다.")

    first_line = text.splitlines()[0] if text.splitlines() else ""
    if "," not in first_line:
        raise CsvContractError("csv_delimiter_invalid", "v0.1 CSV 구분자는 쉼표만 허용됩니다.")

    try:
        records = list(csv.reader(io.StringIO(text, newline=""), dialect="excel", strict=True))
    except csv.Error as exc:
        raise CsvContractError("csv_parse_invalid", "CSV 문법을 해석할 수 없습니다.") from exc
    if len(records) < 2:
        raise CsvContractError("csv_rows_missing", "헤더 뒤에 최소 한 행이 필요합니다.")

    raw_headers = records[0]
    if not raw_headers or any(not header for header in raw_headers):
        raise CsvContractError("csv_header_empty", "모든 열에는 빈 값이 아닌 이름이 필요합니다.")
    if any("\n" in header or "\r" in header for header in raw_headers):
        raise CsvContractError("csv_header_multiline", "헤더는 한 행이어야 합니다.")
    if any(header != header.strip() for header in raw_headers):
        raise CsvContractError("csv_header_whitespace", "열 이름 앞뒤 공백은 허용되지 않습니다.")
    if any(len(header) > MAX_HEADER_CHARACTERS for header in raw_headers):
        raise CsvContractError("csv_header_too_long", "열 이름이 안전 길이를 초과했습니다.")
    folded_headers = [header.casefold() for header in raw_headers]
    if len(set(folded_headers)) != len(folded_headers):
        raise CsvContractError("csv_header_duplicate", "중복 열 이름은 허용되지 않습니다.")
    if len(raw_headers) > MAX_COLUMNS:
        raise CsvContractError("csv_too_many_columns", "CSV 열 수가 안전 한도를 초과했습니다.")
    folded_header_set = set(folded_headers)
    if {"indicator", "value"} <= folded_header_set or {
        "variable",
        "value",
    } <= folded_header_set:
        raise CsvContractError(
            "csv_long_format_forbidden",
            "v0.1은 지표마다 별도 열이 있는 wide CSV만 허용합니다.",
        )

    required = {"row_id", "sample_id"}
    missing = required.difference(raw_headers)
    if missing:
        raise CsvContractError(
            "csv_required_column_missing",
            f"필수 열이 없습니다: {', '.join(sorted(missing))}",
        )
    if len(raw_headers) < 3:
        raise CsvContractError(
            "csv_indicator_column_missing", "식별 열 외에 최소 한 개의 자료 열이 필요합니다."
        )

    parsed_rows: list[tuple[str, ...]] = []
    for row_number, row in enumerate(records[1:], start=2):
        if not row or all(not cell for cell in row):
            raise CsvContractError("csv_blank_row", f"빈 행은 허용되지 않습니다: {row_number}")
        if len(row) != len(raw_headers):
            raise CsvContractError(
                "csv_row_width_invalid",
                f"행 {row_number}의 열 수가 헤더와 다릅니다.",
            )
        if any(len(cell) > MAX_CELL_CHARACTERS for cell in row):
            raise CsvContractError(
                "csv_cell_too_long", f"행 {row_number}의 셀이 안전 길이를 초과했습니다."
            )
        parsed_rows.append(tuple(row))

    return ParsedWideCsv(headers=tuple(raw_headers), rows=tuple(parsed_rows))
