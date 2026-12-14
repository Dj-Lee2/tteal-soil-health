from __future__ import annotations

import numpy as np

from soil_mds import MDSSettings
from soil_mds.selection import extract_and_resolve_indicators, retain_components
from tests.helpers import make_indicators


def test_parallel_retention_uses_strict_exceedance_without_pc1_fallback() -> None:
    decision = retain_components(
        eigenvalues=np.array([0.9, 0.8, 0.5]),
        cumulative_variance=np.array([0.4, 0.7, 1.0]),
        parallel_thresholds=np.array([1.0, 0.8, 0.6]),
        method="parallel",
        cumulative_target=0.8,
    )

    assert decision.retained_indices == ()
    assert decision.fallback_used is False
    assert {warning.code for warning in decision.warnings} == {"NO_NONTRIVIAL_COMPONENT"}


def test_parallel_retention_stops_at_first_failed_axis() -> None:
    decision = retain_components(
        eigenvalues=np.array([2.0, 0.8, 1.2]),
        cumulative_variance=np.array([0.5, 0.7, 1.0]),
        parallel_thresholds=np.array([1.5, 0.9, 1.0]),
        method="parallel",
        cumulative_target=0.8,
    )

    assert decision.retained_indices == (0,)


def test_retention_rules_kaiser_and_cumulative() -> None:
    eigenvalues = np.array([2.2, 1.0, 0.7, 0.1])
    cumulative = np.array([0.55, 0.80, 0.975, 1.0])
    parallel = np.ones(4)

    kaiser = retain_components(eigenvalues, cumulative, parallel, "kaiser", 0.8)
    cumulative_result = retain_components(eigenvalues, cumulative, parallel, "cumulative", 0.8)

    assert kaiser.retained_indices == (0, 1)
    assert cumulative_result.retained_indices == (0, 1)


def _selection(method: str, *, loading_threshold: float = 0.8):
    indicators = make_indicators(("a", "b", "c", "d"))
    loadings = np.array(
        [
            [0.80, 0.10],
            [0.75, 0.05],
            [0.20, 0.90],
            [0.10, 0.82],
        ]
    )
    matrix = np.array(
        [
            [1.0, 1.0, 4.0, 2.0],
            [2.0, 2.0, 1.0, 4.0],
            [3.0, 3.0, 3.0, 1.0],
            [4.0, 4.0, 2.0, 3.0],
            [5.0, 5.0, 5.0, 6.0],
        ]
    )
    communalities = np.sum(loadings**2, axis=1)
    settings = MDSSettings.from_mapping(
        {
            "extraction_method": method,
            "loading_threshold": loading_threshold,
            "communality_threshold": 0.0,
            "redundancy_threshold": 0.85,
            "parallel_iterations": 20,
            "bootstrap_iterations": 10,
        }
    )
    return extract_and_resolve_indicators(matrix, indicators, loadings, communalities, settings)


def test_candidate_extraction_rules() -> None:
    assert _selection("highest").candidate_ids == ("a", "c")
    assert _selection("within_10_percent").candidate_ids == ("a", "b", "c", "d")
    assert _selection("threshold").candidate_ids == ("a", "c", "d")


def test_communality_filter_excludes_candidate_with_reason() -> None:
    indicators = make_indicators(("a", "b", "c"))
    loadings = np.array([[0.9], [0.8], [0.7]])
    matrix = np.column_stack((np.arange(8), np.arange(8)[::-1], [1, 4, 2, 8, 3, 7, 5, 6]))
    settings = MDSSettings.from_mapping(
        {
            "extraction_method": "threshold",
            "loading_threshold": 0.6,
            "communality_threshold": 0.60,
            "parallel_iterations": 20,
            "bootstrap_iterations": 10,
        }
    )

    outcome = extract_and_resolve_indicators(matrix, indicators, loadings, np.sum(loadings**2, axis=1), settings)
    decision = next(item for item in outcome.decisions if item.indicator_id == "c")

    assert decision.status == "excluded"
    assert "BELOW_COMMUNALITY_THRESHOLD" in decision.reason_codes


def test_spearman_redundancy_keeps_stronger_loading_and_records_pair() -> None:
    outcome = _selection("within_10_percent")

    assert "a" in outcome.selected_ids
    assert "b" not in outcome.selected_ids
    b_decision = next(item for item in outcome.decisions if item.indicator_id == "b")
    pair = next(
        item
        for item in outcome.candidate_correlations
        if {item.left_indicator_id, item.right_indicator_id} == {"a", "b"}
    )
    assert b_decision.redundant_with == "a"
    assert "REDUNDANT_SPEARMAN" in b_decision.reason_codes
    assert pair.absolute_rho == 1.0
    assert pair.redundant is True


def test_missing_domain_is_warned_but_not_forced() -> None:
    indicators = make_indicators(("physical_a", "chemical_b", "biological_c"))
    matrix = np.column_stack((np.arange(8), np.arange(8)[::-1], [1, 4, 2, 8, 3, 7, 5, 6]))
    loadings = np.asarray([[0.9], [0.4], [0.3]])
    settings = MDSSettings.from_mapping(
        {
            "extraction_method": "highest",
            "communality_threshold": 0.0,
            "parallel_iterations": 20,
            "bootstrap_iterations": 10,
        }
    )

    outcome = extract_and_resolve_indicators(matrix, indicators, loadings, np.sum(loadings**2, axis=1), settings)

    assert outcome.selected_ids == ("physical_a",)
    warning = next(item for item in outcome.warnings if item.code == "DOMAIN_NOT_REPRESENTED")
    assert set(warning.details["missing_domains"]) == {"chemical", "biological"}


def test_threshold_with_no_candidate_warns_without_inventing_fallback() -> None:
    indicators = make_indicators(("physical_a", "chemical_b", "biological_c"))
    matrix = np.column_stack((np.arange(8), np.arange(8)[::-1], [1, 4, 2, 8, 3, 7, 5, 6]))
    loadings = np.asarray([[0.5], [0.4], [0.3]])
    settings = MDSSettings.from_mapping(
        {
            "extraction_method": "threshold",
            "loading_threshold": 1.0,
            "communality_threshold": 0.0,
            "parallel_iterations": 20,
            "bootstrap_iterations": 10,
        }
    )

    outcome = extract_and_resolve_indicators(matrix, indicators, loadings, np.sum(loadings**2, axis=1), settings)

    assert outcome.candidate_ids == ()
    assert outcome.selected_ids == ()
    assert {warning.code for warning in outcome.warnings} >= {
        "NO_CANDIDATE_FOR_COMPONENT",
        "NO_INDICATOR_SELECTED",
    }
