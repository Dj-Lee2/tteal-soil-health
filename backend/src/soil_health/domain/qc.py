"""Versioned QC checks for imported wide CSV data."""

import hashlib
import json
import math
import statistics
from collections import Counter
from dataclasses import dataclass
from enum import StrEnum
from itertools import combinations

from soil_health.domain.csv_contract import ParsedWideCsv
from soil_health.domain.indicator_dictionary import INDICATOR_BY_ID
from soil_health.domain.mapping import ColumnRole, MappingColumn

QC_RULE_VERSION = "qc-v0.1"
HIGH_CORRELATION_THRESHOLD = 0.85


class FindingSeverity(StrEnum):
    ERROR = "error"
    WARNING = "warning"
    INFO = "info"


@dataclass(frozen=True, slots=True)
class QcFinding:
    id: str
    code: str
    severity: FindingSeverity
    message: str
    row: int | None = None
    column: str | None = None
    context: dict[str, object] | None = None

    def as_dict(self) -> dict[str, object]:
        return {
            "id": self.id,
            "code": self.code,
            "severity": self.severity.value,
            "message": self.message,
            "row": self.row,
            "column": self.column,
            "context": self.context,
        }


@dataclass(frozen=True, slots=True)
class QcEvaluation:
    findings: tuple[QcFinding, ...]

    @property
    def errors(self) -> tuple[QcFinding, ...]:
        return tuple(
            finding for finding in self.findings if finding.severity is FindingSeverity.ERROR
        )

    @property
    def warnings(self) -> tuple[QcFinding, ...]:
        return tuple(
            finding for finding in self.findings if finding.severity is FindingSeverity.WARNING
        )

    @property
    def infos(self) -> tuple[QcFinding, ...]:
        return tuple(
            finding for finding in self.findings if finding.severity is FindingSeverity.INFO
        )


def _finding(
    code: str,
    severity: FindingSeverity,
    message: str,
    *,
    row: int | None = None,
    column: str | None = None,
    context: dict[str, object] | None = None,
) -> QcFinding:
    canonical = json.dumps(
        {
            "code": code,
            "severity": severity.value,
            "row": row,
            "column": column,
            "context": context,
        },
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    )
    finding_id = hashlib.sha256(canonical.encode()).hexdigest()[:24]
    return QcFinding(finding_id, code, severity, message, row, column, context)


def _average_ranks(values: list[float]) -> list[float]:
    ordered = sorted(enumerate(values), key=lambda item: item[1])
    ranks = [0.0] * len(values)
    position = 0
    while position < len(ordered):
        end = position + 1
        while end < len(ordered) and ordered[end][1] == ordered[position][1]:
            end += 1
        average_rank = (position + 1 + end) / 2
        for index in range(position, end):
            ranks[ordered[index][0]] = average_rank
        position = end
    return ranks


def _pearson(left: list[float], right: list[float]) -> float:
    left_mean = statistics.fmean(left)
    right_mean = statistics.fmean(right)
    numerator = sum((x - left_mean) * (y - right_mean) for x, y in zip(left, right, strict=True))
    left_scale = math.sqrt(sum((x - left_mean) ** 2 for x in left))
    right_scale = math.sqrt(sum((y - right_mean) ** 2 for y in right))
    if left_scale == 0 or right_scale == 0:
        return 0.0
    return numerator / (left_scale * right_scale)


def _spearman(left: list[float], right: list[float]) -> float:
    return _pearson(_average_ranks(left), _average_ranks(right))


def evaluate_qc(
    parsed: ParsedWideCsv,
    mappings: tuple[MappingColumn, ...],
) -> QcEvaluation:
    findings: list[QcFinding] = []
    by_role = {mapping.role: mapping.source_column for mapping in mappings}

    for id_column in ("row_id", "sample_id"):
        id_values = parsed.column_values(id_column)
        blank_rows = [index for index, value in enumerate(id_values, start=2) if not value.strip()]
        for row in blank_rows:
            findings.append(
                _finding(
                    "identifier_missing",
                    FindingSeverity.ERROR,
                    f"{id_column} 값이 비어 있습니다.",
                    row=row,
                    column=id_column,
                )
            )
        duplicates = sorted(
            value for value, count in Counter(id_values).items() if value and count > 1
        )
        if duplicates:
            findings.append(
                _finding(
                    "identifier_duplicate",
                    FindingSeverity.ERROR,
                    f"{id_column} 값이 중복되었습니다.",
                    column=id_column,
                    context={"duplicate_count": len(duplicates)},
                )
            )

    numeric_columns: dict[str, list[float]] = {}
    for mapping in mappings:
        if mapping.role is not ColumnRole.INDICATOR or mapping.indicator_id is None:
            continue
        definition = INDICATOR_BY_ID[mapping.indicator_id]
        missing_codes = {code.casefold() for code in definition.missing_codes}
        numeric_values: list[float] = []
        for row_number, raw_value in enumerate(
            parsed.column_values(mapping.source_column), start=2
        ):
            if raw_value.strip().casefold() in missing_codes:
                findings.append(
                    _finding(
                        "indicator_missing",
                        FindingSeverity.ERROR,
                        "v0.1 분석 지표에는 결측값을 허용하지 않습니다.",
                        row=row_number,
                        column=mapping.source_column,
                    )
                )
                continue
            try:
                value = float(raw_value)
            except ValueError:
                findings.append(
                    _finding(
                        "indicator_parse_failed",
                        FindingSeverity.ERROR,
                        "지표 값은 숫자여야 합니다.",
                        row=row_number,
                        column=mapping.source_column,
                    )
                )
                continue
            if not math.isfinite(value):
                findings.append(
                    _finding(
                        "indicator_not_finite",
                        FindingSeverity.ERROR,
                        "지표 값은 유한한 숫자여야 합니다.",
                        row=row_number,
                        column=mapping.source_column,
                    )
                )
                continue
            numeric_values.append(value)
        numeric_columns[mapping.source_column] = numeric_values
        if len(numeric_values) == parsed.row_count and len(set(numeric_values)) <= 1:
            findings.append(
                _finding(
                    "indicator_constant",
                    FindingSeverity.ERROR,
                    "상수 지표 열은 분석할 수 없습니다.",
                    column=mapping.source_column,
                )
            )
        if len(numeric_values) >= 4 and len(set(numeric_values)) > 1:
            quartiles = statistics.quantiles(numeric_values, n=4, method="inclusive")
            iqr = quartiles[2] - quartiles[0]
            if iqr > 0:
                lower = quartiles[0] - 3 * iqr
                upper = quartiles[2] + 3 * iqr
                outlier_count = sum(value < lower or value > upper for value in numeric_values)
                if outlier_count:
                    findings.append(
                        _finding(
                            "extreme_values_review",
                            FindingSeverity.WARNING,
                            "극단값 후보는 자동 삭제하지 않고 검토해야 합니다.",
                            column=mapping.source_column,
                            context={"candidate_count": outlier_count, "rule": "3*IQR"},
                        )
                    )

    usable_numeric = {
        name: values for name, values in numeric_columns.items() if len(values) == parsed.row_count
    }
    for (left_name, left), (right_name, right) in combinations(usable_numeric.items(), 2):
        rho = _spearman(left, right)
        if abs(rho) >= HIGH_CORRELATION_THRESHOLD:
            findings.append(
                _finding(
                    "high_correlation_review",
                    FindingSeverity.WARNING,
                    "지표 쌍의 높은 Spearman 상관을 검토해야 합니다.",
                    context={
                        "columns": [left_name, right_name],
                        "absolute_rho": round(abs(rho), 6),
                        "threshold": HIGH_CORRELATION_THRESHOLD,
                    },
                )
            )

    grouping_column = by_role.get(ColumnRole.SITE_ID) or by_role.get(ColumnRole.FIELD_ID)
    if grouping_column:
        group_counts = Counter(parsed.column_values(grouping_column))
        if len(set(group_counts.values())) > 1:
            findings.append(
                _finding(
                    "group_imbalance_review",
                    FindingSeverity.WARNING,
                    "독립 그룹별 행 수가 같지 않아 검토가 필요합니다.",
                    column=grouping_column,
                    context={
                        "group_count": len(group_counts),
                        "minimum_rows": min(group_counts.values()),
                        "maximum_rows": max(group_counts.values()),
                    },
                )
            )
    else:
        findings.append(
            _finding(
                "independent_unit_missing",
                FindingSeverity.WARNING,
                "site_id 또는 field_id가 없어 이를 요구하는 분석 protocol은 차단됩니다.",
            )
        )

    if ColumnRole.YEAR not in by_role and ColumnRole.SAMPLING_DATE not in by_role:
        findings.append(
            _finding(
                "sampling_time_missing",
                FindingSeverity.WARNING,
                "year 또는 sampling_date가 없어 이를 요구하는 분석 protocol은 차단됩니다.",
            )
        )

    return QcEvaluation(tuple(findings))
