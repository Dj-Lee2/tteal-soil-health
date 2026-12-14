from __future__ import annotations

import math
from dataclasses import dataclass
from statistics import NormalDist

import numpy as np
import numpy.typing as npt

from .errors import AnalysisComputationError, InputValidationError

FloatArray = npt.NDArray[np.float64]


@dataclass(frozen=True, slots=True)
class StandardizedData:
    values: FloatArray
    means: FloatArray
    standard_deviations: FloatArray


@dataclass(frozen=True, slots=True)
class PCAFit:
    eigenvalues: FloatArray
    explained_variance_ratio: FloatArray
    cumulative_variance_ratio: FloatArray
    eigenvectors: FloatArray
    loadings: FloatArray


@dataclass(frozen=True, slots=True)
class VarimaxFit:
    loadings: FloatArray
    rotation_matrix: FloatArray
    rotated_ss: FloatArray
    converged: bool
    iterations: int
    normalized: bool


def zscore_sample(matrix: npt.ArrayLike) -> StandardizedData:
    """Fit and apply column z-scores using the sample standard deviation (ddof=1)."""
    values = np.asarray(matrix, dtype=np.float64)
    if values.ndim != 2 or values.shape[0] < 2 or values.shape[1] < 1:
        raise InputValidationError("z-score input must be a 2D matrix with at least two rows")
    if not np.all(np.isfinite(values)):
        raise InputValidationError("z-score input must contain only finite values")
    means = np.asarray(np.mean(values, axis=0, dtype=np.float64), dtype=np.float64)
    standard_deviations = np.asarray(np.std(values, axis=0, ddof=1, dtype=np.float64), dtype=np.float64)
    zero_or_invalid = ~np.isfinite(standard_deviations) | (standard_deviations <= 0.0)
    if np.any(zero_or_invalid):
        columns = ", ".join(str(index) for index in np.flatnonzero(zero_or_invalid))
        raise InputValidationError(f"zero variance column(s) in z-score input: {columns}")
    standardized = (values - means) / standard_deviations
    if not np.all(np.isfinite(standardized)):
        raise AnalysisComputationError("z-score calculation produced non-finite values")
    return StandardizedData(standardized, means, standard_deviations)


def _align_component_signs(loadings: FloatArray, vectors: FloatArray | None = None) -> None:
    """Choose a deterministic sign: the first largest-absolute loading is non-negative."""
    for component in range(loadings.shape[1]):
        anchor = int(np.argmax(np.abs(loadings[:, component])))
        if loadings[anchor, component] < 0.0:
            loadings[:, component] *= -1.0
            if vectors is not None:
                vectors[:, component] *= -1.0


def svd_pca(standardized_matrix: npt.ArrayLike) -> PCAFit:
    """Fit correlation PCA by compact SVD of an already standardized matrix."""
    values = np.asarray(standardized_matrix, dtype=np.float64)
    if values.ndim != 2 or values.shape[0] < 2:
        raise InputValidationError("PCA input must be a 2D matrix with at least two rows")
    if not np.all(np.isfinite(values)):
        raise InputValidationError("PCA input must contain only finite values")

    _, singular_values, transposed_vectors = np.linalg.svd(values, full_matrices=False)
    eigenvalues = np.square(singular_values, dtype=np.float64) / (values.shape[0] - 1)
    # SVD may return fewer components than indicators when n < p. Complete the contract with zeros.
    indicator_count = values.shape[1]
    component_count = len(eigenvalues)
    eigenvectors = transposed_vectors.T.copy()
    if component_count < indicator_count:
        eigenvalues = np.pad(eigenvalues, (0, indicator_count - component_count))
        eigenvectors = np.pad(
            eigenvectors,
            ((0, 0), (0, indicator_count - component_count)),
            mode="constant",
        )

    total = float(np.sum(eigenvalues))
    if not math.isfinite(total) or total <= 0.0:
        raise AnalysisComputationError("PCA total variance is not positive and finite")
    explained = eigenvalues / total
    cumulative = np.cumsum(explained, dtype=np.float64)
    cumulative[-1] = 1.0
    loadings = eigenvectors * np.sqrt(np.maximum(eigenvalues, 0.0))[None, :]
    _align_component_signs(loadings, eigenvectors)
    return PCAFit(eigenvalues, explained, cumulative, eigenvectors, loadings)


def horn_parallel_analysis(
    row_count: int,
    indicator_count: int,
    *,
    iterations: int,
    seed: int,
    percentile: float = 0.95,
) -> FloatArray:
    """Horn normal-data parallel analysis thresholds for correlation PCA."""
    if row_count < 2 or indicator_count < 1 or iterations < 1:
        raise ValueError("parallel analysis dimensions and iterations must be positive")
    if not 0.0 < percentile < 1.0:
        raise ValueError("parallel analysis percentile must be between 0 and 1")
    rng = np.random.default_rng(seed)
    simulated = np.empty((iterations, indicator_count), dtype=np.float64)
    for iteration in range(iterations):
        random_matrix = rng.standard_normal((row_count, indicator_count))
        standardized = zscore_sample(random_matrix).values
        singular_values = np.linalg.svd(standardized, full_matrices=False, compute_uv=False)
        eigenvalues = np.square(singular_values, dtype=np.float64) / (row_count - 1)
        simulated[iteration, : len(eigenvalues)] = eigenvalues
        if len(eigenvalues) < indicator_count:
            simulated[iteration, len(eigenvalues) :] = 0.0
    thresholds = np.quantile(simulated, percentile, axis=0, method="linear")
    # Sampling noise can very rarely invert adjacent percentiles; the ordered-eigenvalue
    # definition requires a non-increasing threshold sequence.
    return np.minimum.accumulate(np.asarray(thresholds, dtype=np.float64))


def fit_varimax(
    loadings: npt.ArrayLike,
    *,
    gamma: float = 1.0,
    max_iterations: int = 5000,
    tolerance: float = 1e-8,
    normalize: bool = True,
) -> VarimaxFit:
    """Kaiser-normalized orthogonal varimax with deterministic axis order/signs."""
    matrix = np.asarray(loadings, dtype=np.float64)
    if matrix.ndim != 2:
        raise ValueError("varimax loadings must be a 2D matrix")
    if not np.all(np.isfinite(matrix)):
        raise ValueError("varimax loadings must be finite")
    row_count, component_count = matrix.shape
    if component_count <= 1 or row_count == 0:
        result = matrix.copy()
        rotation = np.eye(component_count, dtype=np.float64)
        if component_count == 1:
            _align_component_signs(result, rotation)
        return VarimaxFit(
            loadings=result,
            rotation_matrix=rotation,
            rotated_ss=np.sum(result**2, axis=0),
            converged=True,
            iterations=0,
            normalized=normalize,
        )

    if max_iterations < 1 or not math.isfinite(tolerance) or tolerance <= 0.0:
        raise ValueError("varimax max_iterations and tolerance must be positive")

    working = matrix
    if normalize:
        row_norms = np.sqrt(np.sum(matrix**2, axis=1, dtype=np.float64))
        safe_norms = np.where(row_norms > 0.0, row_norms, 1.0)
        working = matrix / safe_norms[:, None]

    rotation = np.eye(component_count, dtype=np.float64)
    previous_objective: float | None = None
    best_objective = -math.inf
    best_rotation = rotation.copy()
    converged = False
    iterations = 0
    for iteration in range(1, max_iterations + 1):
        rotated = working @ rotation
        column_energy = np.sum(rotated**2, axis=0)
        target = rotated**3 - (gamma / row_count) * rotated @ np.diag(column_energy)
        left, singular_values, right = np.linalg.svd(working.T @ target, full_matrices=False)
        rotation = left @ right
        objective = float(np.sum(singular_values))
        iterations = iteration
        if objective > best_objective:
            best_objective = objective
            best_rotation = rotation.copy()
        if previous_objective is not None and objective - previous_objective <= tolerance * max(
            1.0, abs(previous_objective)
        ):
            rotation = best_rotation
            converged = True
            break
        previous_objective = objective
    if not converged:
        rotation = best_rotation

    result = matrix @ rotation
    rotated_ss = np.asarray(np.sum(result**2, axis=0, dtype=np.float64), dtype=np.float64)
    order = np.argsort(-rotated_ss, kind="stable")
    result = result[:, order]
    rotation = rotation[:, order]
    rotated_ss = rotated_ss[order]
    _align_component_signs(result, rotation)
    return VarimaxFit(
        loadings=result,
        rotation_matrix=rotation,
        rotated_ss=rotated_ss,
        converged=True,
        iterations=iterations,
        normalized=normalize,
    )


def varimax(
    loadings: npt.ArrayLike,
    *,
    gamma: float = 1.0,
    max_iterations: int = 5000,
    tolerance: float = 1e-8,
    normalize: bool = True,
) -> FloatArray:
    """Return only the rotated loadings for callers that do not need provenance."""
    return fit_varimax(
        loadings,
        gamma=gamma,
        max_iterations=max_iterations,
        tolerance=tolerance,
        normalize=normalize,
    ).loadings


def varimax_objective(loadings: npt.ArrayLike, *, gamma: float = 1.0, normalize: bool = False) -> float:
    matrix = np.asarray(loadings, dtype=np.float64)
    if matrix.ndim != 2 or matrix.shape[0] == 0:
        raise ValueError("varimax objective requires a non-empty 2D matrix")
    if normalize:
        row_norms = np.sqrt(np.sum(matrix**2, axis=1, dtype=np.float64))
        safe_norms = np.where(row_norms > 0.0, row_norms, 1.0)
        matrix = matrix / safe_norms[:, None]
    squared = matrix**2
    return float(np.sum(np.sum(squared**2, axis=0) - gamma * np.sum(squared, axis=0) ** 2 / matrix.shape[0]))


def _average_ranks(values: FloatArray) -> FloatArray:
    order = np.argsort(values, kind="mergesort")
    sorted_values = values[order]
    ranks = np.empty(len(values), dtype=np.float64)
    start = 0
    while start < len(values):
        stop = start + 1
        while stop < len(values) and sorted_values[stop] == sorted_values[start]:
            stop += 1
        average_rank = (start + stop - 1) / 2.0 + 1.0
        ranks[order[start:stop]] = average_rank
        start = stop
    return ranks


def spearman_rho(left: npt.ArrayLike, right: npt.ArrayLike) -> float:
    left_values = np.asarray(left, dtype=np.float64)
    right_values = np.asarray(right, dtype=np.float64)
    if left_values.ndim != 1 or right_values.ndim != 1 or len(left_values) != len(right_values):
        raise ValueError("Spearman inputs must be equal-length one-dimensional arrays")
    if len(left_values) < 2 or not np.all(np.isfinite(left_values)) or not np.all(np.isfinite(right_values)):
        raise ValueError("Spearman inputs must contain at least two finite pairs")
    left_ranks = _average_ranks(left_values)
    right_ranks = _average_ranks(right_values)
    left_centered = left_ranks - np.mean(left_ranks)
    right_centered = right_ranks - np.mean(right_ranks)
    denominator = float(np.sqrt(np.sum(left_centered**2) * np.sum(right_centered**2)))
    if denominator == 0.0:
        raise ValueError("Spearman correlation is undefined for a constant input")
    rho = float(np.dot(left_centered, right_centered) / denominator)
    return max(-1.0, min(1.0, rho))


def wilson_score_interval(successes: int, trials: int, *, confidence_level: float = 0.95) -> tuple[float, float]:
    if type(successes) is not int or type(trials) is not int or trials <= 0:
        raise ValueError("Wilson interval counts must be integers with trials > 0")
    if not 0 <= successes <= trials:
        raise ValueError("Wilson interval successes must be between 0 and trials")
    if not 0.0 < confidence_level < 1.0:
        raise ValueError("confidence level must be between 0 and 1")
    z = NormalDist().inv_cdf(0.5 + confidence_level / 2.0)
    proportion = successes / trials
    z_squared = z**2
    denominator = 1.0 + z_squared / trials
    center = (proportion + z_squared / (2.0 * trials)) / denominator
    margin = z * math.sqrt(proportion * (1.0 - proportion) / trials + z_squared / (4.0 * trials**2)) / denominator
    lower = max(0.0, center - margin)
    upper = min(1.0, center + margin)
    if successes == 0:
        lower = 0.0
    if successes == trials:
        upper = 1.0
    return lower, upper
