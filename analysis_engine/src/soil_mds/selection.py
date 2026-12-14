from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import numpy.typing as npt

from .contracts import (
    CandidateCorrelation,
    IndicatorDecision,
    IndicatorDefinition,
    MDSSettings,
    WarningRecord,
)
from .math import spearman_rho


@dataclass(frozen=True, slots=True)
class RetentionDecision:
    retained_indices: tuple[int, ...]
    fallback_used: bool
    warnings: tuple[WarningRecord, ...]


@dataclass(frozen=True, slots=True)
class SelectionOutcome:
    candidate_ids: tuple[str, ...]
    selected_ids: tuple[str, ...]
    candidate_correlations: tuple[CandidateCorrelation, ...]
    decisions: tuple[IndicatorDecision, ...]
    warnings: tuple[WarningRecord, ...]


def retain_components(
    eigenvalues: npt.ArrayLike,
    cumulative_variance: npt.ArrayLike,
    parallel_thresholds: npt.ArrayLike,
    method: str,
    cumulative_target: float,
) -> RetentionDecision:
    eigen = np.asarray(eigenvalues, dtype=np.float64)
    cumulative = np.asarray(cumulative_variance, dtype=np.float64)
    parallel = np.asarray(parallel_thresholds, dtype=np.float64)
    if eigen.ndim != 1 or not len(eigen) or cumulative.shape != eigen.shape or parallel.shape != eigen.shape:
        raise ValueError("retention inputs must be non-empty, equal-length vectors")
    if not np.all(np.isfinite(eigen)) or not np.all(np.isfinite(cumulative)) or not np.all(np.isfinite(parallel)):
        raise ValueError("retention inputs must be finite")

    fallback = False
    warnings: list[WarningRecord] = []
    if method == "parallel":
        retained_list: list[int] = []
        for index, (actual, threshold) in enumerate(zip(eigen, parallel, strict=True)):
            if actual > threshold:
                retained_list.append(index)
            else:
                break
        retained = tuple(retained_list)
        if not retained:
            warnings.append(
                WarningRecord(
                    code="NO_NONTRIVIAL_COMPONENT",
                    message=(
                        "No observed eigenvalue strictly exceeded the Monte Carlo parallel-analysis "
                        "95th-percentile threshold; no component or MDS indicator was forced."
                    ),
                )
            )
    elif method == "kaiser":
        retained = tuple(int(index) for index in np.flatnonzero(eigen >= 1.0))
        if not retained:
            retained = (0,)
            fallback = True
            warnings.append(
                WarningRecord(
                    code="KAISER_NO_COMPONENT_FALLBACK",
                    message="No eigenvalue met 1.0; PC1 was retained as the required minimum.",
                )
            )
    elif method == "cumulative":
        if not 0.0 < cumulative_target <= 1.0:
            raise ValueError("cumulative target must be in (0, 1]")
        retained_count = int(np.searchsorted(cumulative, cumulative_target, side="left")) + 1
        retained = tuple(range(min(retained_count, len(eigen))))
    else:
        raise ValueError(f"unsupported retention method: {method}")
    return RetentionDecision(retained, fallback, tuple(warnings))


def _extract_candidate_components(
    loadings: npt.NDArray[np.float64],
    communalities: npt.NDArray[np.float64],
    settings: MDSSettings,
) -> tuple[dict[int, tuple[int, ...]], tuple[WarningRecord, ...]]:
    candidates: dict[int, list[int]] = {}
    warnings: list[WarningRecord] = []
    if loadings.shape[1] == 0:
        return (
            {},
            (
                WarningRecord(
                    code="NO_NONTRIVIAL_COMPONENT",
                    message="No retained component was available for indicator extraction.",
                ),
            ),
        )
    eligible = communalities >= settings.communality_threshold
    axis_prefix = "RC" if settings.rotation_method == "varimax" else "PC"
    for component in range(loadings.shape[1]):
        absolute = np.abs(loadings[:, component])
        if not np.any(eligible):
            nominated = np.asarray([], dtype=np.int64)
            maximum = 0.0
        else:
            maximum = float(np.max(absolute[eligible]))
            if settings.extraction_method == "highest":
                eligible_indices = np.flatnonzero(eligible)
                nominated = np.asarray([eligible_indices[int(np.argmax(absolute[eligible]))]])
            elif settings.extraction_method == "within_10_percent":
                nominated = np.flatnonzero(eligible & (absolute >= maximum * 0.90))
            elif settings.extraction_method == "threshold":
                nominated = np.flatnonzero(eligible & (absolute >= settings.loading_threshold))
            else:  # pragma: no cover - MDSSettings guards this
                raise ValueError(f"unsupported extraction method: {settings.extraction_method}")
        if len(nominated) == 0:
            warnings.append(
                WarningRecord(
                    code="NO_CANDIDATE_FOR_COMPONENT",
                    message=(
                        f"{axis_prefix}{component + 1} had no communality-eligible indicator "
                        "meeting the absolute loading "
                        f"threshold {settings.loading_threshold:.6g}; no fallback candidate was added."
                    ),
                    details={"component": component + 1},
                )
            )
        for indicator_index in nominated:
            candidates.setdefault(int(indicator_index), []).append(component)
    return (
        {index: tuple(components) for index, components in candidates.items()},
        tuple(warnings),
    )


def extract_and_resolve_indicators(
    matrix: npt.ArrayLike,
    indicators: tuple[IndicatorDefinition, ...],
    rotated_loadings: npt.ArrayLike,
    communalities: npt.ArrayLike,
    settings: MDSSettings,
) -> SelectionOutcome:
    values = np.asarray(matrix, dtype=np.float64)
    loadings = np.asarray(rotated_loadings, dtype=np.float64)
    communality = np.asarray(communalities, dtype=np.float64)
    indicator_count = len(indicators)
    if values.ndim != 2 or values.shape[1] != indicator_count:
        raise ValueError("selection matrix must align with indicator definitions")
    if loadings.ndim != 2 or loadings.shape[0] != indicator_count:
        raise ValueError("selection loadings must have one row per indicator")
    if communality.shape != (indicator_count,):
        raise ValueError("communalities must have one value per indicator")
    if not np.all(np.isfinite(values)) or not np.all(np.isfinite(loadings)) or not np.all(np.isfinite(communality)):
        raise ValueError("selection inputs must be finite")

    candidate_components, extraction_warnings = _extract_candidate_components(loadings, communality, settings)
    candidate_indices = tuple(index for index in range(indicator_count) if index in candidate_components)
    candidate_ids = tuple(indicators[index].indicator_id for index in candidate_indices)

    correlations_by_pair: dict[tuple[int, int], float] = {}
    correlation_records: list[CandidateCorrelation] = []
    for left_position, left_index in enumerate(candidate_indices):
        for right_index in candidate_indices[left_position + 1 :]:
            rho = spearman_rho(values[:, left_index], values[:, right_index])
            correlations_by_pair[(left_index, right_index)] = rho
            correlation_records.append(
                CandidateCorrelation(
                    left_indicator_id=indicators[left_index].indicator_id,
                    right_indicator_id=indicators[right_index].indicator_id,
                    rho=rho,
                    absolute_rho=abs(rho),
                    redundant=abs(rho) >= settings.redundancy_threshold,
                )
            )

    eligible_mask = communality >= settings.communality_threshold
    component_maxima = (
        np.max(np.abs(loadings[eligible_mask, :]), axis=0)
        if loadings.shape[1] and np.any(eligible_mask)
        else np.ones(loadings.shape[1], dtype=np.float64)
    )
    strengths = {
        index: max(
            (
                float(abs(loadings[index, component]) / component_maxima[component])
                for component in candidate_components[index]
                if component_maxima[component] > 0.0
            ),
            default=0.0,
        )
        for index in candidate_indices
    }
    eligible = [index for index in candidate_indices if communality[index] >= settings.communality_threshold]
    eligible.sort(
        key=lambda index: (
            -strengths[index],
            -communality[index],
            indicators[index].indicator_id,
        )
    )

    selected: list[int] = []
    redundant_with: dict[int, tuple[int, float]] = {}
    for index in eligible:
        conflicts: list[tuple[float, int, float]] = []
        for kept in selected:
            pair = (kept, index) if kept < index else (index, kept)
            rho = correlations_by_pair[pair]
            if abs(rho) >= settings.redundancy_threshold:
                conflicts.append((abs(rho), kept, rho))
        if conflicts:
            _, kept, rho = max(
                conflicts,
                key=lambda item: (item[0], strengths[item[1]], indicators[item[1]].indicator_id),
            )
            redundant_with[index] = (kept, rho)
        else:
            selected.append(index)

    selected_set = set(selected)
    decisions: list[IndicatorDecision] = []
    for index, indicator in enumerate(indicators):
        nominated = candidate_components.get(index, ())
        candidate = bool(nominated)
        max_abs_loading = float(np.max(np.abs(loadings[index, :]))) if loadings.shape[1] else 0.0
        redundant_indicator: str | None = None
        redundancy_rho: float | None = None
        reason_codes: tuple[str, ...]
        reasons: tuple[str, ...]
        if communality[index] < settings.communality_threshold:
            status = "excluded"
            reason_codes = ("BELOW_COMMUNALITY_THRESHOLD",)
            reasons = (
                f"Communality {communality[index]:.6g} was below the configured floor "
                f"{settings.communality_threshold:.6g}; the indicator was ineligible before "
                "axis-wise loading nomination.",
            )
        elif not candidate:
            status = "excluded"
            reason_codes = ("NOT_NOMINATED_BY_EXTRACTION_RULE",)
            reasons = (f"Not nominated by extraction rule '{settings.extraction_method}' on any retained component.",)
        elif index in redundant_with:
            kept, redundancy_rho = redundant_with[index]
            redundant_indicator = indicators[kept].indicator_id
            status = "excluded"
            reason_codes = (
                "REDUNDANT_SPEARMAN",
                "DETERMINISTIC_PRIORITY_RULE",
            )
            reasons = (
                f"Excluded as Spearman-redundant with {redundant_indicator}: "
                f"|rho|={abs(redundancy_rho):.6g} met {settings.redundancy_threshold:.6g}.",
                "The retained indicator ranked first by relative axis loading, communality, "
                "and stable indicator ID; bootstrap results are not used inside a refit.",
            )
        elif index in selected_set:
            status = "selected"
            reason_codes = ("SELECTED_COMPONENT_REPRESENTATIVE",)
            reasons = (
                "Passed extraction, communality, and Spearman redundancy rules; selection is "
                "descriptive and does not imply causal or agronomic importance.",
            )
        else:  # pragma: no cover - exhaustive state guard
            raise RuntimeError("candidate selection reached an unclassified state")
        decisions.append(
            IndicatorDecision(
                indicator_id=indicator.indicator_id,
                display_name=indicator.display_name,
                domain=indicator.domain,
                status=status,
                candidate=candidate,
                nominated_components=tuple(component + 1 for component in nominated),
                max_abs_loading=max_abs_loading,
                communality=float(communality[index]),
                reason_codes=reason_codes,
                reasons=reasons,
                redundant_with=redundant_indicator,
                redundancy_rho=redundancy_rho,
            )
        )

    selected_ids = tuple(indicators[index].indicator_id for index in range(indicator_count) if index in selected_set)
    warnings = list(extraction_warnings)
    required_domains = {"physical", "chemical", "biological"}
    represented_domains = {indicators[index].domain for index in selected_set}
    missing_domains = tuple(sorted(required_domains - represented_domains))
    if missing_domains:
        warnings.append(
            WarningRecord(
                code="DOMAIN_NOT_REPRESENTED",
                message=(
                    "The selection did not represent domain(s): "
                    f"{', '.join(missing_domains)}. v0.1 warns but does not force domain coverage."
                ),
                details={"missing_domains": missing_domains},
            )
        )
    if not selected_ids:
        warnings.append(
            WarningRecord(
                code="NO_INDICATOR_SELECTED",
                message=(
                    "No indicator passed all extraction, communality, and redundancy rules; "
                    "settings require scientific review rather than an automatic fallback."
                ),
            )
        )
    return SelectionOutcome(
        candidate_ids=candidate_ids,
        selected_ids=selected_ids,
        candidate_correlations=tuple(correlation_records),
        decisions=tuple(decisions),
        warnings=tuple(warnings),
    )
