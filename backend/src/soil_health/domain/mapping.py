"""Immutable column-mapping contract."""

from dataclasses import dataclass
from enum import StrEnum

from soil_health.domain.csv_contract import ParsedWideCsv
from soil_health.domain.indicator_dictionary import (
    DICTIONARY_VERSION,
    INDICATOR_BY_ID,
)


class ColumnRole(StrEnum):
    ROW_ID = "row_id"
    SAMPLE_ID = "sample_id"
    SITE_ID = "site_id"
    FIELD_ID = "field_id"
    YEAR = "year"
    SAMPLING_DATE = "sampling_date"
    METADATA = "metadata"
    INDICATOR = "indicator"


@dataclass(frozen=True, slots=True)
class MappingColumn:
    source_column: str
    role: ColumnRole
    indicator_id: str | None = None
    unit: str | None = None
    method_code: str | None = None


class MappingContractError(ValueError):
    def __init__(self, code: str, message: str, *, field: str | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.field = field


def validate_mapping(
    parsed: ParsedWideCsv,
    *,
    dictionary_version: str,
    columns: tuple[MappingColumn, ...],
) -> None:
    if dictionary_version != DICTIONARY_VERSION:
        raise MappingContractError(
            "dictionary_version_unsupported",
            f"지원하지 않는 지표 사전 버전입니다: {dictionary_version}",
            field="dictionary_version",
        )
    source_names = [column.source_column for column in columns]
    if len(source_names) != len(set(source_names)):
        raise MappingContractError(
            "mapping_source_duplicate", "각 원본 열은 한 번만 매핑할 수 있습니다."
        )
    if set(source_names) != set(parsed.headers):
        missing = sorted(set(parsed.headers).difference(source_names))
        unknown = sorted(set(source_names).difference(parsed.headers))
        raise MappingContractError(
            "mapping_columns_incomplete",
            f"모든 열을 정확히 매핑해야 합니다. missing={missing}, unknown={unknown}",
            field="columns",
        )

    role_sources = {column.role: column.source_column for column in columns}
    if role_sources.get(ColumnRole.ROW_ID) != "row_id":
        raise MappingContractError(
            "mapping_row_id_required", "row_id 열의 역할을 row_id로 지정해야 합니다."
        )
    if role_sources.get(ColumnRole.SAMPLE_ID) != "sample_id":
        raise MappingContractError(
            "mapping_sample_id_required",
            "sample_id 열의 역할을 sample_id로 지정해야 합니다.",
        )

    indicator_ids: list[str] = []
    for column in columns:
        if column.role is ColumnRole.INDICATOR:
            if not column.indicator_id or column.indicator_id not in INDICATOR_BY_ID:
                raise MappingContractError(
                    "mapping_indicator_unknown",
                    f"알 수 없는 지표 ID입니다: {column.indicator_id}",
                    field=column.source_column,
                )
            definition = INDICATOR_BY_ID[column.indicator_id]
            if column.unit != definition.canonical_unit:
                raise MappingContractError(
                    "mapping_unit_invalid",
                    f"{column.indicator_id}의 기준 단위는 {definition.canonical_unit}입니다.",
                    field=column.source_column,
                )
            if not column.method_code or not column.method_code.strip():
                raise MappingContractError(
                    "mapping_method_required",
                    "지표 열에는 측정법 코드가 필요합니다.",
                    field=column.source_column,
                )
            indicator_ids.append(column.indicator_id)
        elif any((column.indicator_id, column.unit, column.method_code)):
            raise MappingContractError(
                "mapping_indicator_fields_forbidden",
                "지표가 아닌 열에는 indicator_id, unit, method_code를 넣을 수 없습니다.",
                field=column.source_column,
            )

    if not indicator_ids:
        raise MappingContractError(
            "mapping_indicator_required", "최소 한 개의 지표 열을 매핑해야 합니다."
        )
    if len(indicator_ids) != len(set(indicator_ids)):
        raise MappingContractError(
            "mapping_indicator_duplicate", "같은 지표 ID를 여러 열에 매핑할 수 없습니다."
        )
