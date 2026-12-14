from __future__ import annotations

import copy
import math
from dataclasses import replace

import pytest

from soil_mds import InputValidationError
from soil_mds.validation import validate_analysis_input
from tests.helpers import make_dataset


def test_valid_input_returns_matrix_and_design_summary() -> None:
    validated = validate_analysis_input(make_dataset())

    assert validated.matrix.shape == (36, 3)
    assert validated.indicator_ids == ("physical_a", "chemical_b", "biological_c")
    assert len(validated.site_ids) == 36
    assert validated.site_count == 36


def test_rejects_fewer_than_30_rows() -> None:
    with pytest.raises(InputValidationError, match="at least 30"):
        validate_analysis_input(make_dataset(n_rows=29))


def test_rejects_fewer_than_three_indicators() -> None:
    with pytest.raises(InputValidationError, match="at least 3"):
        validate_analysis_input(make_dataset(indicator_ids=("physical_a", "chemical_b")))


def test_rejects_when_independent_unit_count_is_not_greater_than_indicator_count() -> None:
    indicator_ids = tuple(f"indicator_{index:02d}" for index in range(30))
    with pytest.raises(InputValidationError, match="greater than the candidate indicator count"):
        validate_analysis_input(make_dataset(n_rows=30, indicator_ids=indicator_ids))


@pytest.mark.parametrize(
    "field",
    ["row_id", "sample_id", "site_id", "analysis_unit_id", "resampling_unit_id", "year"],
)
def test_rejects_missing_required_design_field(field: str) -> None:
    dataset = make_dataset()
    rows = [dict(row) for row in dataset.rows]
    rows[0].pop(field)

    with pytest.raises(InputValidationError, match=field):
        validate_analysis_input(dataset.with_rows(rows))


@pytest.mark.parametrize("field", ["row_id", "sample_id"])
def test_rejects_duplicate_stable_ids(field: str) -> None:
    dataset = make_dataset()
    rows = [dict(row) for row in dataset.rows]
    rows[1][field] = rows[0][field]

    with pytest.raises(InputValidationError, match="duplicate"):
        validate_analysis_input(dataset.with_rows(rows))


@pytest.mark.parametrize("bad_value", [None, "NA", True, math.inf, -math.inf, math.nan])
def test_rejects_missing_non_numeric_boolean_and_non_finite_values(bad_value: object) -> None:
    dataset = make_dataset()
    rows = copy.deepcopy(list(dataset.rows))
    rows[0]["physical_a"] = bad_value

    with pytest.raises(InputValidationError, match="physical_a"):
        validate_analysis_input(dataset.with_rows(rows))


def test_rejects_zero_variance_indicator() -> None:
    dataset = make_dataset()
    rows = [dict(row) for row in dataset.rows]
    for row in rows:
        row["chemical_b"] = 4.0

    with pytest.raises(InputValidationError, match="zero variance.*chemical_b"):
        validate_analysis_input(dataset.with_rows(rows))


def test_rejects_missing_or_false_synthetic_marker() -> None:
    dataset = make_dataset()
    rows = [dict(row) for row in dataset.rows]
    rows[0]["synthetic"] = False
    with pytest.raises(InputValidationError, match="synthetic marker must match"):
        validate_analysis_input(dataset.with_rows(rows))

    with pytest.raises(InputValidationError, match="synthetic marker must match"):
        validate_analysis_input(replace(dataset, synthetic=False))


def test_rejects_dataset_not_explicitly_marked_synthetic_or_non_synthetic() -> None:
    dataset = make_dataset()
    object.__setattr__(dataset, "synthetic", "yes")

    with pytest.raises(InputValidationError, match="synthetic must be a boolean"):
        validate_analysis_input(dataset)
