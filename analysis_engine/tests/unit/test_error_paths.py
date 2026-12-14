from __future__ import annotations

from dataclasses import replace

import numpy as np
import pytest

from soil_mds import InputValidationError, SettingsValidationError
from soil_mds.contracts import MDSSettings
from soil_mds.math import (
    horn_parallel_analysis,
    spearman_rho,
    svd_pca,
    varimax,
    varimax_objective,
    wilson_score_interval,
    zscore_sample,
)
from soil_mds.validation import validate_analysis_input
from tests.helpers import make_dataset, make_indicators


def test_svd_pca_matches_direct_correlation_eigendecomposition() -> None:
    rng = np.random.default_rng(2024)
    matrix = rng.normal(size=(40, 6))
    standardized = zscore_sample(matrix).values

    fit = svd_pca(standardized)
    expected = np.linalg.eigvalsh(np.corrcoef(matrix, rowvar=False))[::-1]

    np.testing.assert_allclose(fit.eigenvalues, expected, atol=1e-12)


def test_svd_pca_pads_components_when_indicators_exceed_rows() -> None:
    rng = np.random.default_rng(3)
    matrix = rng.normal(size=(4, 7))

    fit = svd_pca(zscore_sample(matrix).values)

    assert fit.eigenvalues.shape == (7,)
    np.testing.assert_array_equal(fit.eigenvalues[4:], np.zeros(3))
    assert fit.loadings.shape == (7, 7)


@pytest.mark.parametrize(
    "matrix",
    [np.asarray([1.0, 2.0]), np.ones((1, 2)), np.asarray([[1.0], [np.nan]])],
)
def test_zscore_rejects_invalid_shapes_and_values(matrix: np.ndarray) -> None:
    with pytest.raises(InputValidationError):
        zscore_sample(matrix)


def test_zscore_reports_zero_variance_column_index() -> None:
    with pytest.raises(InputValidationError, match="column.*0"):
        zscore_sample(np.ones((4, 2)))


@pytest.mark.parametrize("matrix", [np.asarray([1.0, 2.0]), np.asarray([[1.0], [np.inf]])])
def test_pca_rejects_invalid_input(matrix: np.ndarray) -> None:
    with pytest.raises(InputValidationError):
        svd_pca(matrix)


@pytest.mark.parametrize(
    "kwargs",
    [
        {"row_count": 1, "indicator_count": 3, "iterations": 20, "seed": 1},
        {"row_count": 30, "indicator_count": 3, "iterations": 20, "seed": 1, "percentile": 1.0},
    ],
)
def test_parallel_analysis_rejects_invalid_dimensions_or_percentile(kwargs: dict[str, object]) -> None:
    with pytest.raises(ValueError):
        horn_parallel_analysis(**kwargs)


def test_parallel_analysis_pads_when_indicators_exceed_rows() -> None:
    thresholds = horn_parallel_analysis(4, 6, iterations=20, seed=4)

    assert thresholds.shape == (6,)
    np.testing.assert_array_equal(thresholds[4:], np.zeros(2))


def test_varimax_single_component_aligns_sign_and_empty_matrix_is_allowed() -> None:
    rotated = varimax(np.asarray([[-0.8], [-0.2], [0.1]]))
    empty = varimax(np.empty((0, 2)))

    assert rotated[0, 0] == pytest.approx(0.8)
    assert empty.shape == (0, 2)


@pytest.mark.parametrize("matrix", [np.asarray([1.0, 2.0]), np.asarray([[1.0, np.nan]])])
def test_varimax_rejects_invalid_input(matrix: np.ndarray) -> None:
    with pytest.raises(ValueError):
        varimax(matrix)


def test_varimax_objective_rejects_empty_matrix() -> None:
    with pytest.raises(ValueError):
        varimax_objective(np.empty((0, 2)))


@pytest.mark.parametrize(
    ("left", "right"),
    [
        ([1, 2], [1]),
        ([1], [1]),
        ([1, np.nan], [1, 2]),
        ([1, 1, 1], [1, 2, 3]),
    ],
)
def test_spearman_rejects_misaligned_nonfinite_or_constant_input(left: list[float], right: list[float]) -> None:
    with pytest.raises(ValueError):
        spearman_rho(left, right)


@pytest.mark.parametrize(
    ("successes", "trials", "confidence"),
    [(-1, 10, 0.95), (11, 10, 0.95), (1, 0, 0.95), (True, 10, 0.95), (1, 10, 1.0)],
)
def test_wilson_interval_rejects_invalid_counts(successes: int, trials: int, confidence: float) -> None:
    with pytest.raises(ValueError):
        wilson_score_interval(successes, trials, confidence_level=confidence)


def test_settings_reject_non_mapping_and_boolean_probability() -> None:
    with pytest.raises(SettingsValidationError):
        MDSSettings.from_mapping([("seed", 1)])  # type: ignore[arg-type]
    with pytest.raises(SettingsValidationError):
        MDSSettings(loading_threshold=True)  # type: ignore[arg-type]


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("indicator_id", ""),
        ("domain", "geological"),
        ("data_type", "string"),
        ("aliases", ()),
        ("missing_codes", ()),
        ("synthetic", "yes"),
    ],
)
def test_indicator_definition_validates_machine_contract(field: str, value: object) -> None:
    indicator = make_indicators(("physical_a",))[0]

    with pytest.raises(ValueError):
        replace(indicator, **{field: value})


@pytest.mark.parametrize("field", ["dataset_id", "dataset_version", "name", "source"])
def test_dataset_metadata_must_be_nonempty(field: str) -> None:
    dataset = replace(make_dataset(), **{field: ""})

    with pytest.raises(InputValidationError, match=field):
        validate_analysis_input(dataset)


def test_validation_rejects_non_dataset_and_duplicate_dictionary_ids() -> None:
    with pytest.raises(InputValidationError, match="AnalysisDataset"):
        validate_analysis_input({})  # type: ignore[arg-type]

    dataset = make_dataset()
    duplicate = replace(dataset, indicators=(dataset.indicators[0],) * 3)
    with pytest.raises(InputValidationError, match="duplicate indicator_id"):
        validate_analysis_input(duplicate)


def test_validation_rejects_non_mapping_row_missing_indicator_and_bad_year() -> None:
    dataset = make_dataset()
    rows = list(dataset.rows)
    rows[0] = ["not", "a", "mapping"]  # type: ignore[assignment]
    with pytest.raises(InputValidationError, match="row 1 must be an object"):
        validate_analysis_input(replace(dataset, rows=tuple(rows)))

    rows = [dict(row) for row in dataset.rows]
    rows[0].pop("physical_a")
    with pytest.raises(InputValidationError, match="missing indicator physical_a"):
        validate_analysis_input(dataset.with_rows(rows))

    rows = [dict(row) for row in dataset.rows]
    rows[0]["year"] = "2024"
    with pytest.raises(InputValidationError, match="year must be an integer"):
        validate_analysis_input(dataset.with_rows(rows))


def test_validation_rejects_missing_synthetic_marker_single_site_and_bad_hashes() -> None:
    dataset = make_dataset()
    rows = [dict(row) for row in dataset.rows]
    rows[0]["synthetic"] = False
    with pytest.raises(InputValidationError, match="synthetic marker must match"):
        validate_analysis_input(dataset.with_rows(rows))

    rows = [dict(row) for row in dataset.rows]
    for row in rows:
        row["site_id"] = "only-site"
        row["analysis_unit_id"] = "only-site"
        row["resampling_unit_id"] = "only-site"
    with pytest.raises(InputValidationError, match="one analysis row per resampling unit"):
        validate_analysis_input(dataset.with_rows(rows))

    with pytest.raises(InputValidationError, match="64-character"):
        validate_analysis_input(replace(dataset, dataset_sha256="short"))
    with pytest.raises(InputValidationError, match="hexadecimal"):
        validate_analysis_input(replace(dataset, dataset_sha256="z" * 64))
    with pytest.raises(InputValidationError, match="does not match"):
        validate_analysis_input(replace(dataset, dataset_sha256="0" * 64))
    with pytest.raises(InputValidationError, match="does not match"):
        validate_analysis_input(replace(dataset, dictionary_sha256="f" * 64))


def test_synthetic_dataset_rejects_non_synthetic_indicator_definition() -> None:
    dataset = make_dataset()
    indicators = list(dataset.indicators)
    indicators[0] = replace(indicators[0], synthetic=False)

    with pytest.raises(InputValidationError, match="marked non-synthetic"):
        validate_analysis_input(replace(dataset, indicators=tuple(indicators)))
