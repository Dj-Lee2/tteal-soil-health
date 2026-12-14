from __future__ import annotations

import hashlib
import json
import math
from collections.abc import Mapping
from dataclasses import dataclass

import numpy as np
import numpy.typing as npt

from .contracts import AnalysisDataset, IndicatorDefinition
from .errors import InputValidationError

_REQUIRED_FIELDS = (
    "row_id",
    "sample_id",
    "site_id",
    "analysis_unit_id",
    "resampling_unit_id",
    "year",
)


@dataclass(frozen=True, slots=True)
class ValidatedInput:
    matrix: npt.NDArray[np.float64]
    indicator_ids: tuple[str, ...]
    indicators: tuple[IndicatorDefinition, ...]
    site_ids: npt.NDArray[np.str_]
    years: tuple[int, ...]
    site_count: int
    dataset_sha256: str
    dictionary_sha256: str


def _canonical_sha256(value: object) -> str:
    encoded = json.dumps(
        value,
        allow_nan=False,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _require_nonempty_string(row: Mapping[str, object], field: str, row_number: int) -> str:
    if field not in row:
        raise InputValidationError(f"row {row_number} is missing required field {field}")
    value = row[field]
    if not isinstance(value, str) or not value.strip():
        raise InputValidationError(f"row {row_number} field {field} must be a non-empty string")
    return value


def validate_analysis_input(dataset: AnalysisDataset) -> ValidatedInput:
    if not isinstance(dataset, AnalysisDataset):
        raise InputValidationError("dataset must be an AnalysisDataset contract")
    if type(dataset.synthetic) is not bool:
        raise InputValidationError("dataset synthetic must be a boolean")
    for field_name, value in (
        ("dataset_id", dataset.dataset_id),
        ("dataset_version", dataset.dataset_version),
        ("name", dataset.name),
    ):
        if not isinstance(value, str) or not value.strip():
            raise InputValidationError(f"dataset {field_name} must be a non-empty string")
    if not isinstance(dataset.source, str) or not dataset.source.strip():
        raise InputValidationError("dataset source must be explicit and non-empty")
    if len(dataset.rows) < 30:
        raise InputValidationError("PCA-MDS v0.1 requires at least 30 independent analysis units")
    if len(dataset.indicators) < 3:
        raise InputValidationError("PCA-MDS v0.1 requires at least 3 candidate indicators")

    indicator_ids = tuple(indicator.indicator_id for indicator in dataset.indicators)
    if len(set(indicator_ids)) != len(indicator_ids):
        raise InputValidationError("indicator dictionary contains duplicate indicator_id values")
    if dataset.synthetic and any(not indicator.synthetic for indicator in dataset.indicators):
        raise InputValidationError("a synthetic dataset cannot use indicators marked non-synthetic")

    matrix = np.empty((len(dataset.rows), len(indicator_ids)), dtype=np.float64)
    row_ids: list[str] = []
    sample_ids: list[str] = []
    site_ids: list[str] = []
    years: list[int] = []
    canonical_rows: list[dict[str, object]] = []

    for row_index, row in enumerate(dataset.rows):
        row_number = row_index + 1
        if not isinstance(row, Mapping):
            raise InputValidationError(f"row {row_number} must be an object")
        for field in _REQUIRED_FIELDS:
            if field not in row:
                raise InputValidationError(f"row {row_number} is missing required field {field}")
        row_id = _require_nonempty_string(row, "row_id", row_number)
        sample_id = _require_nonempty_string(row, "sample_id", row_number)
        site_id = _require_nonempty_string(row, "site_id", row_number)
        analysis_unit_id = _require_nonempty_string(row, "analysis_unit_id", row_number)
        resampling_unit_id = _require_nonempty_string(row, "resampling_unit_id", row_number)
        if analysis_unit_id != site_id or resampling_unit_id != site_id:
            raise InputValidationError(f"row {row_number} must use analysis_unit_id=resampling_unit_id=site_id in v0.1")
        year = row["year"]
        if type(year) is not int:
            raise InputValidationError(f"row {row_number} field year must be an integer")
        marker = row.get("synthetic")
        if not isinstance(marker, bool) or marker is not dataset.synthetic:
            raise InputValidationError(f"row {row_number} synthetic marker must match dataset.synthetic")

        canonical: dict[str, object] = {
            "row_id": row_id,
            "sample_id": sample_id,
            "site_id": site_id,
            "analysis_unit_id": analysis_unit_id,
            "resampling_unit_id": resampling_unit_id,
            "year": year,
        }
        for column_index, indicator_id in enumerate(indicator_ids):
            if indicator_id not in row:
                raise InputValidationError(
                    f"row {row_number} is missing indicator {indicator_id}; v0.1 does not impute"
                )
            raw_value = row[indicator_id]
            if isinstance(raw_value, bool) or not isinstance(raw_value, int | float):
                raise InputValidationError(f"row {row_number} indicator {indicator_id} must be a finite number")
            numeric_value = float(raw_value)
            if not math.isfinite(numeric_value):
                raise InputValidationError(f"row {row_number} indicator {indicator_id} must be finite")
            matrix[row_index, column_index] = numeric_value
            canonical[indicator_id] = numeric_value
        row_ids.append(row_id)
        sample_ids.append(sample_id)
        site_ids.append(site_id)
        years.append(year)
        canonical_rows.append(canonical)

    if len(set(row_ids)) != len(row_ids):
        raise InputValidationError("duplicate row_id values are not allowed")
    if len(set(sample_ids)) != len(sample_ids):
        raise InputValidationError("duplicate sample_id values are not allowed")
    unique_sites = tuple(sorted(set(site_ids)))
    if len(unique_sites) != len(dataset.rows):
        raise InputValidationError(
            "PCA-MDS v0.1 permits one analysis row per resampling unit; repeated site_id values are blocked"
        )
    if len(unique_sites) < 30:
        raise InputValidationError("PCA-MDS v0.1 requires at least 30 independent resampling units")
    if len(unique_sites) <= len(indicator_ids):
        raise InputValidationError(
            "independent resampling-unit count must be greater than the candidate indicator count"
        )

    standard_deviations = np.std(matrix, axis=0, ddof=1)
    invalid_variance = ~np.isfinite(standard_deviations) | (standard_deviations <= 0.0)
    if np.any(invalid_variance):
        invalid_ids = ", ".join(indicator_ids[index] for index in np.flatnonzero(invalid_variance))
        raise InputValidationError(f"zero variance indicator(s) are blocked: {invalid_ids}")

    dictionary_payload = [indicator.to_dict() for indicator in dataset.indicators]
    computed_dataset_sha256 = _canonical_sha256(
        {
            "dataset_id": dataset.dataset_id,
            "dataset_version": dataset.dataset_version,
            "synthetic": dataset.synthetic,
            "indicator_ids": indicator_ids,
            "rows": canonical_rows,
        }
    )
    computed_dictionary_sha256 = _canonical_sha256(dictionary_payload)
    for name, claimed_digest, computed_digest in (
        ("dataset_sha256", dataset.dataset_sha256, computed_dataset_sha256),
        ("dictionary_sha256", dataset.dictionary_sha256, computed_dictionary_sha256),
    ):
        if claimed_digest is None:
            continue
        if not isinstance(claimed_digest, str) or len(claimed_digest) != 64:
            raise InputValidationError(f"{name} must be a 64-character SHA-256 hex digest")
        try:
            int(claimed_digest, 16)
        except ValueError as error:
            raise InputValidationError(f"{name} must be hexadecimal") from error
        if claimed_digest != computed_digest:
            raise InputValidationError(f"{name} does not match the canonical analysis-input SHA-256 digest")

    return ValidatedInput(
        matrix=matrix,
        indicator_ids=indicator_ids,
        indicators=dataset.indicators,
        site_ids=np.asarray(site_ids, dtype=np.str_),
        years=tuple(sorted(set(years))),
        site_count=len(unique_sites),
        dataset_sha256=computed_dataset_sha256,
        dictionary_sha256=computed_dictionary_sha256,
    )
