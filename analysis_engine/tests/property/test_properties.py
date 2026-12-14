from __future__ import annotations

import numpy as np
from hypothesis import assume, given, settings
from hypothesis import strategies as st
from hypothesis.extra.numpy import arrays

from soil_mds.math import spearman_rho, svd_pca, varimax, zscore_sample


@settings(max_examples=30, deadline=None)
@given(
    arrays(
        dtype=np.float64,
        shape=(16, 4),
        elements=st.floats(-1000, 1000, allow_nan=False, allow_infinity=False),
    )
)
def test_zscore_properties(matrix: np.ndarray) -> None:
    assume(np.all(np.std(matrix, axis=0, ddof=1) > 1e-9))

    standardized = zscore_sample(matrix).values

    np.testing.assert_allclose(np.mean(standardized, axis=0), 0.0, atol=1e-10)
    np.testing.assert_allclose(np.std(standardized, axis=0, ddof=1), 1.0, atol=1e-10)
    assert np.all(np.isfinite(standardized))


@settings(max_examples=20, deadline=None)
@given(
    arrays(
        dtype=np.float64,
        shape=(20, 5),
        elements=st.floats(-100, 100, allow_nan=False, allow_infinity=False),
    )
)
def test_pca_eigenvalues_sum_to_indicator_count(matrix: np.ndarray) -> None:
    assume(np.all(np.std(matrix, axis=0, ddof=1) > 1e-8))

    fit = svd_pca(zscore_sample(matrix).values)

    np.testing.assert_allclose(np.sum(fit.eigenvalues), matrix.shape[1], atol=1e-9)
    assert np.all(fit.eigenvalues >= -1e-12)


@settings(max_examples=25, deadline=None)
@given(
    arrays(
        dtype=np.float64,
        shape=(8, 3),
        elements=st.floats(-2, 2, allow_nan=False, allow_infinity=False),
    )
)
def test_varimax_preserves_row_communalities(matrix: np.ndarray) -> None:
    rotated = varimax(matrix)

    np.testing.assert_allclose(np.sum(rotated**2, axis=1), np.sum(matrix**2, axis=1), atol=1e-8)


@settings(max_examples=30, deadline=None)
@given(
    values=st.lists(
        st.integers(-1000, 1000),
        min_size=8,
        max_size=30,
        unique=True,
    ),
    scale=st.integers(1, 100),
    offset=st.integers(-1000, 1000),
)
def test_spearman_is_invariant_to_positive_affine_transform(values: list[int], scale: int, offset: int) -> None:
    array = np.asarray(values, dtype=np.float64)
    transformed = array * scale + offset

    assert spearman_rho(array, transformed) > 1.0 - 1e-12
