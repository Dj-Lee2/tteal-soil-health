from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import numpy.typing as npt

from .contracts import IndicatorDefinition, MDSSettings
from .errors import AnalysisComputationError
from .math import PCAFit, StandardizedData, fit_varimax, horn_parallel_analysis, svd_pca, zscore_sample
from .selection import (
    RetentionDecision,
    SelectionOutcome,
    extract_and_resolve_indicators,
    retain_components,
)


@dataclass(frozen=True, slots=True)
class FitArtifacts:
    standardized: StandardizedData
    pca: PCAFit
    parallel_thresholds: npt.NDArray[np.float64]
    retention: RetentionDecision
    retained_indices: tuple[int, ...]
    rotated_loadings: npt.NDArray[np.float64]
    rotation_matrix: npt.NDArray[np.float64]
    rotated_ss: npt.NDArray[np.float64]
    rotation_iterations: int
    communalities: npt.NDArray[np.float64]
    selection: SelectionOutcome


def fit_once(
    matrix: npt.ArrayLike,
    indicators: tuple[IndicatorDefinition, ...],
    settings: MDSSettings,
    *,
    parallel_seed: int,
    include_parallel_diagnostic: bool,
    precomputed_parallel_thresholds: npt.NDArray[np.float64] | None = None,
) -> FitArtifacts:
    """Refit the complete v0.1 scaling→PCA→selection pipeline once."""
    values = np.asarray(matrix, dtype=np.float64)
    standardized = zscore_sample(values)
    pca = svd_pca(standardized.values)
    if precomputed_parallel_thresholds is not None:
        parallel_thresholds = np.asarray(precomputed_parallel_thresholds, dtype=np.float64)
        if parallel_thresholds.shape != (values.shape[1],):
            raise ValueError("precomputed parallel thresholds must have one value per indicator")
    elif include_parallel_diagnostic or settings.retention_method == "parallel":
        parallel_thresholds = horn_parallel_analysis(
            values.shape[0],
            values.shape[1],
            iterations=settings.parallel_iterations,
            seed=parallel_seed,
            percentile=0.95,
        )
    else:
        # The vector is unused by Kaiser/cumulative retention in bootstrap refits.
        parallel_thresholds = np.zeros(values.shape[1], dtype=np.float64)
    retention = retain_components(
        pca.eigenvalues,
        pca.cumulative_variance_ratio,
        parallel_thresholds,
        settings.retention_method,
        settings.cumulative_variance_threshold,
    )
    retained_indices = retention.retained_indices
    retained_loadings = pca.loadings[:, list(retained_indices)]
    if settings.rotation_method == "none":
        rotated = retained_loadings.copy()
        rotation_matrix = np.eye(len(retained_indices), dtype=np.float64)
        rotated_ss = np.asarray(np.sum(rotated**2, axis=0, dtype=np.float64), dtype=np.float64)
        rotation_iterations = 0
    else:
        rotation = fit_varimax(
            retained_loadings,
            normalize=settings.varimax_normalize,
            max_iterations=settings.varimax_max_iterations,
            tolerance=settings.varimax_tolerance,
        )
        if not rotation.converged:
            raise AnalysisComputationError(
                f"Kaiser-normalized varimax did not converge within {settings.varimax_max_iterations} iterations"
            )
        rotated = rotation.loadings
        rotation_matrix = rotation.rotation_matrix
        rotated_ss = rotation.rotated_ss
        rotation_iterations = rotation.iterations
    communalities = np.asarray(np.sum(rotated**2, axis=1, dtype=np.float64), dtype=np.float64)
    selection = extract_and_resolve_indicators(
        values,
        indicators,
        rotated,
        communalities,
        settings,
    )
    return FitArtifacts(
        standardized=standardized,
        pca=pca,
        parallel_thresholds=parallel_thresholds,
        retention=retention,
        retained_indices=retained_indices,
        rotated_loadings=rotated,
        rotation_matrix=rotation_matrix,
        rotated_ss=rotated_ss,
        rotation_iterations=rotation_iterations,
        communalities=communalities,
        selection=selection,
    )
