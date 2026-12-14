from __future__ import annotations

from collections import Counter
from dataclasses import dataclass

import numpy as np
import numpy.typing as npt

from .contracts import (
    BootstrapFailure,
    BootstrapIndicatorResult,
    BootstrapInterval,
    BootstrapResult,
    IndicatorDefinition,
    MDSSettings,
)
from .core import fit_once
from .errors import AnalysisComputationError, InputValidationError
from .math import wilson_score_interval


@dataclass(frozen=True, slots=True)
class ClusterResample:
    indices: npt.NDArray[np.int64]
    sampled_clusters: tuple[str, ...]


def cluster_bootstrap_indices(site_ids: npt.ArrayLike, rng: np.random.Generator) -> ClusterResample:
    sites = np.asarray(site_ids, dtype=np.str_)
    if sites.ndim != 1 or len(sites) == 0:
        raise ValueError("site IDs must be a non-empty one-dimensional vector")
    unique_sites = np.unique(sites)
    if len(unique_sites) < 2:
        raise ValueError("cluster bootstrap requires at least two unique sites")
    sampled = tuple(str(item) for item in rng.choice(unique_sites, size=len(unique_sites), replace=True))
    groups = [np.flatnonzero(sites == site).astype(np.int64, copy=False) for site in sampled]
    return ClusterResample(np.concatenate(groups), sampled)


def run_cluster_bootstrap(
    matrix: npt.ArrayLike,
    site_ids: npt.ArrayLike,
    indicators: tuple[IndicatorDefinition, ...],
    settings: MDSSettings,
    *,
    seed_sequence: np.random.SeedSequence,
    parallel_thresholds: npt.NDArray[np.float64],
    reference_selected_ids: tuple[str, ...],
) -> BootstrapResult:
    """Site-cluster bootstrap with complete preprocessing and selection refit."""
    values = np.asarray(matrix, dtype=np.float64)
    sites = np.asarray(site_ids, dtype=np.str_)
    children = seed_sequence.spawn(settings.bootstrap_iterations)
    selected_counts: Counter[str] = Counter()
    failures: Counter[str] = Counter()
    retained_component_counts: Counter[int] = Counter()
    domain_counts: Counter[str] = Counter()
    jaccard_values: list[float] = []
    completed = 0
    reference_selected = set(reference_selected_ids)
    domain_by_id = {indicator.indicator_id: indicator.domain for indicator in indicators}

    for iteration in range(settings.bootstrap_iterations):
        sampling_rng = np.random.default_rng(children[iteration])
        try:
            resample = cluster_bootstrap_indices(sites, sampling_rng)
            fit = fit_once(
                values[resample.indices, :],
                indicators,
                settings,
                parallel_seed=settings.seed,
                include_parallel_diagnostic=False,
                precomputed_parallel_thresholds=parallel_thresholds,
            )
        except (
            AnalysisComputationError,
            InputValidationError,
            ValueError,
            np.linalg.LinAlgError,
        ) as error:
            reason = f"{type(error).__name__}: {error}"
            failures[reason] += 1
            continue
        completed += 1
        selected_counts.update(fit.selection.selected_ids)
        retained_component_counts[len(fit.retained_indices)] += 1
        selected = set(fit.selection.selected_ids)
        union = reference_selected | selected
        jaccard_values.append(len(reference_selected & selected) / len(union) if union else 1.0)
        domain_counts.update({domain_by_id[indicator_id] for indicator_id in selected})

    if completed == 0:
        details = "; ".join(f"{reason} ({count})" for reason, count in sorted(failures.items()))
        raise AnalysisComputationError("all site-cluster bootstrap refits failed" + (f": {details}" if details else ""))

    indicator_results: list[BootstrapIndicatorResult] = []
    success_rate = completed / settings.bootstrap_iterations
    for indicator in indicators:
        count = selected_counts[indicator.indicator_id]
        frequency = count / completed
        lower, upper = wilson_score_interval(count, completed, confidence_level=0.95)
        if success_rate < 0.90:
            stability_status = "insufficient"
        elif lower >= 0.60:
            stability_status = "stable"
        elif upper < 0.60:
            stability_status = "unstable"
        else:
            stability_status = "indeterminate"
        indicator_results.append(
            BootstrapIndicatorResult(
                indicator_id=indicator.indicator_id,
                selected_count=count,
                selection_frequency=frequency,
                interval=BootstrapInterval(
                    lower=lower,
                    upper=upper,
                    confidence_level=0.95,
                    method="wilson_score_monte_carlo_interval",
                ),
                stability_status=stability_status,
            )
        )

    jaccard = np.asarray(jaccard_values, dtype=np.float64)

    return BootstrapResult(
        cluster_column="site_id",
        iterations_requested=settings.bootstrap_iterations,
        iterations_completed=completed,
        iterations_failed=settings.bootstrap_iterations - completed,
        success_rate=success_rate,
        confidence_level=0.95,
        indicators=tuple(indicator_results),
        failures=tuple(BootstrapFailure(reason=reason, count=count) for reason, count in sorted(failures.items())),
        retained_component_count_distribution={
            str(key): value for key, value in sorted(retained_component_counts.items())
        },
        jaccard_median=float(np.quantile(jaccard, 0.50, method="linear")),
        jaccard_q25=float(np.quantile(jaccard, 0.25, method="linear")),
        jaccard_q75=float(np.quantile(jaccard, 0.75, method="linear")),
        domain_inclusion_frequency={
            domain: domain_counts[domain] / completed for domain in ("physical", "chemical", "biological")
        },
    )
