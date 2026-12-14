from __future__ import annotations

from collections.abc import Mapping

import numpy as np

from .bootstrap import run_cluster_bootstrap
from .contracts import (
    AnalysisDataset,
    ChecksumRecord,
    CommunalityRecord,
    ComponentResult,
    InputSummary,
    MDSResult,
    MDSSettings,
    RetentionResult,
    RotatedComponentResult,
    RotationResult,
    WarningRecord,
)
from .core import fit_once
from .errors import SettingsValidationError
from .fixtures import load_demo_dataset
from .math import spearman_rho
from .provenance import (
    PROTOCOL_VERSION,
    RESULT_SCHEMA_VERSION,
    canonical_sha256,
    dependency_lock_sha256,
    make_run_id,
    package_source_sha256,
    runtime_provenance,
)
from .validation import validate_analysis_input


def _coerce_settings(settings: MDSSettings | Mapping[str, object] | None) -> MDSSettings:
    if settings is None:
        return MDSSettings()
    if isinstance(settings, MDSSettings):
        return settings
    if isinstance(settings, Mapping):
        return MDSSettings.from_mapping(settings)
    raise SettingsValidationError("settings must be MDSSettings, an allowlisted mapping, or None")


def _seed_from_sequence(sequence: np.random.SeedSequence) -> int:
    return int(sequence.generate_state(1, dtype=np.uint32)[0])


def run_pca_mds(
    dataset: AnalysisDataset,
    settings: MDSSettings | Mapping[str, object] | None = None,
) -> MDSResult:
    """Run the framework-independent exploratory PCA minimum-data-set procedure."""
    resolved_settings = _coerce_settings(settings)
    validated = validate_analysis_input(dataset)
    main_parallel_sequence, bootstrap_sequence = np.random.SeedSequence(resolved_settings.seed).spawn(2)
    fit = fit_once(
        validated.matrix,
        validated.indicators,
        resolved_settings,
        parallel_seed=_seed_from_sequence(main_parallel_sequence),
        include_parallel_diagnostic=True,
    )
    bootstrap = run_cluster_bootstrap(
        validated.matrix,
        validated.site_ids,
        validated.indicators,
        resolved_settings,
        seed_sequence=bootstrap_sequence,
        parallel_thresholds=fit.parallel_thresholds,
        reference_selected_ids=fit.selection.selected_ids,
    )
    selection = fit.selection

    settings_sha256 = canonical_sha256(resolved_settings.to_dict())
    source_sha256 = package_source_sha256()
    lock_sha256 = dependency_lock_sha256()
    run_id = make_run_id(
        dataset_sha256=validated.dataset_sha256,
        dictionary_sha256=validated.dictionary_sha256,
        settings_sha256=settings_sha256,
        dependency_lock_sha256=lock_sha256,
        package_sha256=source_sha256,
    )

    retained_set = set(fit.retained_indices)
    components: list[ComponentResult] = []
    for component_index in range(len(fit.pca.eigenvalues)):
        raw = {
            indicator_id: float(fit.pca.loadings[indicator_index, component_index])
            for indicator_index, indicator_id in enumerate(validated.indicator_ids)
        }
        components.append(
            ComponentResult(
                component=component_index + 1,
                label=f"PC{component_index + 1}",
                eigenvalue=float(fit.pca.eigenvalues[component_index]),
                explained_variance_ratio=float(fit.pca.explained_variance_ratio[component_index]),
                cumulative_variance_ratio=float(fit.pca.cumulative_variance_ratio[component_index]),
                parallel_threshold_95=float(fit.parallel_thresholds[component_index]),
                retained=component_index in retained_set,
                raw_loadings=raw,
                rotated_loadings={},
            )
        )

    total_variance = float(np.sum(fit.pca.eigenvalues))
    rotated_components = tuple(
        RotatedComponentResult(
            axis=position + 1,
            label=(
                f"RC{position + 1}"
                if resolved_settings.rotation_method == "varimax"
                else f"PC{fit.retained_indices[position] + 1}"
            ),
            rotated_ss=float(fit.rotated_ss[position]),
            rotated_variance_share=float(fit.rotated_ss[position] / total_variance),
            loadings={
                indicator_id: float(fit.rotated_loadings[indicator_index, position])
                for indicator_index, indicator_id in enumerate(validated.indicator_ids)
            },
        )
        for position in range(len(fit.retained_indices))
    )

    warnings: list[WarningRecord] = [
        WarningRecord(
            code="SYNTHETIC_EXPLORATORY_ONLY" if dataset.synthetic else "EXPLORATORY_ONLY",
            message=(
                "This run uses an explicitly synthetic software-test fixture and is exploratory; "
                "it is not an agronomic reference, validated index, score, grade, or recommendation."
                if dataset.synthetic
                else "This PCA-MDS run is exploratory and is not a validated index, score, grade, or recommendation."
            ),
        )
    ]
    high_correlation_threshold = 0.95
    high_correlation_pairs: list[dict[str, object]] = []
    for left_index, left_id in enumerate(validated.indicator_ids):
        for right_index in range(left_index + 1, len(validated.indicator_ids)):
            rho = spearman_rho(validated.matrix[:, left_index], validated.matrix[:, right_index])
            if abs(rho) >= high_correlation_threshold:
                high_correlation_pairs.append(
                    {
                        "indicator_a": left_id,
                        "indicator_b": validated.indicator_ids[right_index],
                        "spearman_rho": rho,
                    }
                )
    if high_correlation_pairs:
        warnings.append(
            WarningRecord(
                code="HIGH_SPEARMAN_CORRELATION",
                message=(
                    f"{len(high_correlation_pairs)} candidate-indicator pair(s) had "
                    f"|Spearman rho| >= {high_correlation_threshold:.2f}; pairs are retained "
                    "for audited redundancy handling rather than automatically deleted."
                ),
                details={
                    "threshold": high_correlation_threshold,
                    "pairs": high_correlation_pairs,
                },
            )
        )
    warnings.extend(fit.retention.warnings)
    warnings.extend(selection.warnings)

    if validated.site_count < 5 * len(validated.indicator_ids):
        warnings.append(
            WarningRecord(
                code="SMALL_G_RELATIVE_TO_P",
                message=(
                    f"Independent-unit count ({validated.site_count}) is below the v0.1 product "
                    f"heuristic 5 x p ({5 * len(validated.indicator_ids)}). This is not a universal "
                    "scientific sample-size law; interpret stability cautiously."
                ),
                details={
                    "independent_site_count": validated.site_count,
                    "indicator_count": len(validated.indicator_ids),
                },
            )
        )

    if bootstrap.iterations_failed:
        warnings.append(
            WarningRecord(
                code="BOOTSTRAP_REFIT_FAILURES",
                message=(
                    f"{bootstrap.iterations_failed} of {bootstrap.iterations_requested} whole-site "
                    "bootstrap refits failed; frequencies use completed refits only and failure "
                    "reasons are retained in the bootstrap contract."
                ),
                details={
                    "iterations_completed": bootstrap.iterations_completed,
                    "iterations_failed": bootstrap.iterations_failed,
                },
            )
        )

    stability_result_by_id = {item.indicator_id: item for item in bootstrap.indicators}
    for indicator_id in selection.selected_ids:
        stability = stability_result_by_id[indicator_id]
        if stability.stability_status != "stable":
            warnings.append(
                WarningRecord(
                    code="SELECTION_STABILITY_NOT_ESTABLISHED",
                    message=(
                        f"Selected indicator {indicator_id} had resampling selection frequency "
                        f"{stability.selection_frequency:.6g} with Monte Carlo status "
                        f"{stability.stability_status}; stability is not established."
                    ),
                    details={
                        "indicator_id": indicator_id,
                        "selection_frequency": stability.selection_frequency,
                        "stability_status": stability.stability_status,
                        "warning_threshold": 0.60,
                    },
                )
            )

    domain_order = tuple(dict.fromkeys(indicator.domain for indicator in validated.indicators))
    result = MDSResult(
        schema_version=RESULT_SCHEMA_VERSION,
        protocol_version=PROTOCOL_VERSION,
        run_id=run_id,
        synthetic=dataset.synthetic,
        validation_level="exploratory",
        analysis_claim_type="exploratory_indicator_selection",
        settings=resolved_settings,
        input_summary=InputSummary(
            dataset_id=dataset.dataset_id,
            dataset_version=dataset.dataset_version,
            row_count=validated.matrix.shape[0],
            indicator_count=validated.matrix.shape[1],
            independent_site_count=validated.site_count,
            years=validated.years,
            domains=domain_order,
        ),
        checksums=ChecksumRecord(
            algorithm="SHA-256",
            dataset_sha256=validated.dataset_sha256,
            dictionary_sha256=validated.dictionary_sha256,
            settings_sha256=settings_sha256,
            dependency_lock_sha256=lock_sha256,
            package_source_sha256=source_sha256,
        ),
        components=tuple(components),
        rotated_components=rotated_components,
        rotation=RotationResult(
            method=resolved_settings.rotation_method,
            normalized=(
                resolved_settings.varimax_normalize if resolved_settings.rotation_method == "varimax" else False
            ),
            converged=True,
            iterations=fit.rotation_iterations,
            max_iterations=resolved_settings.varimax_max_iterations,
            tolerance=resolved_settings.varimax_tolerance,
            rotation_matrix=tuple(tuple(float(value) for value in row) for row in fit.rotation_matrix),
        ),
        retention=RetentionResult(
            method=resolved_settings.retention_method,
            retained_components=tuple(index + 1 for index in fit.retained_indices),
            fallback_used=fit.retention.fallback_used,
            selection_status=(
                "no_nontrivial_component"
                if not fit.retained_indices
                else ("selected" if selection.selected_ids else "no_indicator_selected")
            ),
        ),
        communalities=tuple(
            CommunalityRecord(
                indicator_id=indicator_id,
                communality=float(fit.communalities[index]),
                passes_threshold=bool(fit.communalities[index] >= resolved_settings.communality_threshold),
            )
            for index, indicator_id in enumerate(validated.indicator_ids)
        ),
        candidate_indicators=selection.candidate_ids,
        selected_indicators=selection.selected_ids,
        candidate_correlations=selection.candidate_correlations,
        indicator_decisions=selection.decisions,
        bootstrap=bootstrap,
        warnings=tuple(warnings),
        assumptions=(
            "Each row is one independent analysis unit; repeated resampling units are blocked in v0.1.",
            "analysis_unit_id=resampling_unit_id=site_id and G is the independent-unit count.",
            "Correlation PCA uses sample z-scores (ddof=1) and compact SVD.",
            (
                "Monte Carlo parallel-analysis thresholds are linear 95th percentiles from "
                "standard-normal random matrices with refitted sample z-scores."
            ),
            (
                "Varimax, when selected, is Kaiser-normalized orthogonal gamma=1 rotation "
                f"(max_iter={resolved_settings.varimax_max_iterations}, "
                f"tol={resolved_settings.varimax_tolerance:g}); rotated axes are labelled RC."
            ),
            (
                "Communality is the sum of squared loadings over retained components and does not "
                "measure causal importance."
            ),
            (
                "Selection-frequency Wilson intervals quantify Monte Carlo error across completed "
                "resampling refits; they are not scientific-importance confidence intervals."
            ),
            "Indicator direction candidates are not used by PCA-MDS v0.1.",
        ),
        applicability_scope=(
            "Exploratory PCA minimum-data-set candidate reduction only.",
            (
                "The bundled fixture is deterministic synthetic software-test data, not an observed population."
                if dataset.synthetic
                else "The caller-provided dataset is treated as non-synthetic but remains exploratory and unvalidated."
            ),
            (
                "No SHI, score, weight, grade, outcome performance, causal effect, or management "
                "recommendation is produced."
            ),
            "External validity, agronomic thresholds, and use on unreviewed populations are not established.",
        ),
        provenance=runtime_provenance(resolved_settings),
    )
    # Enforce strict JSON finiteness at the public boundary.
    result.to_json()
    return result


def run_demo_mds(
    settings: MDSSettings | Mapping[str, object] | None = None,
) -> MDSResult:
    """Run PCA-MDS only on the bundled, checksum-verified synthetic fixture."""
    return run_pca_mds(load_demo_dataset(), _coerce_settings(settings))
