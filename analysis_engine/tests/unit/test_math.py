from __future__ import annotations

import numpy as np
import pytest

from soil_mds.math import (
    horn_parallel_analysis,
    spearman_rho,
    svd_pca,
    varimax,
    varimax_objective,
    wilson_score_interval,
    zscore_sample,
)


def test_zscore_uses_sample_standard_deviation() -> None:
    matrix = np.array([[1.0, 2.0], [2.0, 4.0], [3.0, 6.0]])

    scaled = zscore_sample(matrix)

    np.testing.assert_allclose(scaled.means, [2.0, 4.0])
    np.testing.assert_allclose(scaled.standard_deviations, [1.0, 2.0])
    np.testing.assert_allclose(scaled.values.mean(axis=0), [0.0, 0.0], atol=1e-15)
    np.testing.assert_allclose(scaled.values.std(axis=0, ddof=1), [1.0, 1.0])


def test_svd_pca_known_perfect_correlation_case() -> None:
    matrix = np.array([[-1.0, -2.0], [0.0, 0.0], [1.0, 2.0]])
    scaled = zscore_sample(matrix)

    fit = svd_pca(scaled.values)

    np.testing.assert_allclose(fit.eigenvalues, [2.0, 0.0], atol=1e-12)
    np.testing.assert_allclose(fit.explained_variance_ratio, [1.0, 0.0], atol=1e-12)
    np.testing.assert_allclose(np.abs(fit.loadings[:, 0]), [1.0, 1.0], atol=1e-12)
    assert fit.loadings[np.argmax(np.abs(fit.loadings[:, 0])), 0] >= 0.0


def test_pca_eigenvalues_are_row_order_invariant() -> None:
    rng = np.random.default_rng(8)
    matrix = rng.normal(size=(80, 5))

    first = svd_pca(zscore_sample(matrix).values)
    second = svd_pca(zscore_sample(matrix[::-1]).values)

    np.testing.assert_allclose(first.eigenvalues, second.eigenvalues, atol=1e-12)
    np.testing.assert_allclose(first.explained_variance_ratio, second.explained_variance_ratio)


def test_varimax_preserves_communalities_and_does_not_reduce_objective() -> None:
    loadings = np.array(
        [
            [0.72, 0.32],
            [0.68, 0.28],
            [0.25, 0.76],
            [0.31, 0.71],
        ]
    )

    rotated = varimax(loadings)

    np.testing.assert_allclose(np.sum(rotated**2, axis=1), np.sum(loadings**2, axis=1), atol=1e-10)
    assert varimax_objective(rotated, normalize=True) >= varimax_objective(loadings, normalize=True) - 1e-12


def test_parallel_analysis_is_seed_deterministic_and_well_formed() -> None:
    first = horn_parallel_analysis(50, 4, iterations=40, seed=123)
    second = horn_parallel_analysis(50, 4, iterations=40, seed=123)

    np.testing.assert_array_equal(first, second)
    assert first.shape == (4,)
    assert np.all(first > 0.0)
    assert np.all(first[:-1] >= first[1:])


@pytest.mark.parametrize(
    ("left", "right", "expected"),
    [
        ([1, 2, 2, 4], [10, 20, 20, 40], 1.0),
        ([1, 2, 2, 4], [40, 20, 20, 10], -1.0),
    ],
)
def test_spearman_handles_average_ties(left: list[int], right: list[int], expected: float) -> None:
    assert spearman_rho(np.asarray(left), np.asarray(right)) == pytest.approx(expected)


def test_wilson_interval_has_valid_bounds_for_edge_counts() -> None:
    zero = wilson_score_interval(0, 100)
    all_selected = wilson_score_interval(100, 100)

    assert zero[0] == pytest.approx(0.0)
    assert 0.0 < zero[1] < 1.0
    assert 0.0 < all_selected[0] < 1.0
    assert all_selected[1] == pytest.approx(1.0)
