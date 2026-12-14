from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pytest

from soil_mds import MDSSettings, run_demo_mds


@pytest.mark.parametrize("retention", ["parallel", "kaiser", "cumulative"])
@pytest.mark.parametrize("rotation", ["none", "varimax"])
@pytest.mark.parametrize("extraction", ["highest", "within_10_percent", "threshold"])
def test_all_supported_method_combinations_return_finite_json(retention: str, rotation: str, extraction: str) -> None:
    result = run_demo_mds(
        MDSSettings.from_mapping(
            {
                "retention_method": retention,
                "rotation_method": rotation,
                "extraction_method": extraction,
                "parallel_iterations": 20,
                "bootstrap_iterations": 10,
                "seed": 3401,
            }
        )
    )

    payload = result.to_dict()
    serialized = json.dumps(payload, allow_nan=False)
    assert serialized
    assert result.synthetic is True
    assert result.validation_level == "exploratory"
    assert result.analysis_claim_type == "exploratory_indicator_selection"
    assert "HIGH_SPEARMAN_CORRELATION" in {warning.code for warning in result.warnings}
    assert result.input_summary.row_count >= 72
    assert len(result.components) == 12
    assert result.selected_indicators
    if rotation == "varimax":
        assert result.rotation.normalized is True
        assert result.rotation.converged is True
        assert all(axis.label.startswith("RC") for axis in result.rotated_components)
    else:
        assert result.rotation.normalized is False
    assert all(decision.reasons for decision in result.indicator_decisions)
    assert result.bootstrap.iterations_completed > 0


def test_bootstrap_full_result_is_deterministic_for_same_seed() -> None:
    settings = MDSSettings.from_mapping({"parallel_iterations": 30, "bootstrap_iterations": 20, "seed": 77})

    first = run_demo_mds(settings)
    second = run_demo_mds(settings)

    assert first.run_id == second.run_id
    assert first.selected_indicators == second.selected_indicators
    assert first.bootstrap.to_dict() == second.bootstrap.to_dict()
    assert [component.eigenvalue for component in first.components] == [
        component.eigenvalue for component in second.components
    ]


def test_every_indicator_has_bootstrap_frequency_interval_and_decision() -> None:
    result = run_demo_mds(MDSSettings.from_mapping({"parallel_iterations": 20, "bootstrap_iterations": 10, "seed": 6}))

    assert len(result.indicator_decisions) == 12
    assert len(result.bootstrap.indicators) == 12
    assert result.bootstrap.success_rate == pytest.approx(1.0)
    assert sum(result.bootstrap.retained_component_count_distribution.values()) == result.bootstrap.iterations_completed
    assert 0.0 <= result.bootstrap.jaccard_q25 <= result.bootstrap.jaccard_median
    assert result.bootstrap.jaccard_median <= result.bootstrap.jaccard_q75 <= 1.0
    assert set(result.bootstrap.domain_inclusion_frequency) == {"physical", "chemical", "biological"}
    for stability in result.bootstrap.indicators:
        assert 0.0 <= stability.selection_frequency <= 1.0
        assert 0.0 <= stability.interval.lower <= stability.selection_frequency
        assert stability.selection_frequency <= stability.interval.upper <= 1.0
        assert stability.interval.confidence_level == 0.95
        assert stability.interval.method == "wilson_score_monte_carlo_interval"
        assert stability.stability_status in {"stable", "unstable", "indeterminate", "insufficient"}


def test_result_contract_does_not_create_scores_shi_grades_or_performance_metrics() -> None:
    payload = run_demo_mds(MDSSettings.from_mapping({"parallel_iterations": 20, "bootstrap_iterations": 10})).to_dict()
    forbidden = {"shi", "grade", "rating", "r2", "rmse", "score", "recommendation"}

    def keys(value: object):
        if isinstance(value, dict):
            for key, nested in value.items():
                yield key.lower()
                yield from keys(nested)
        elif isinstance(value, list):
            for nested in value:
                yield from keys(nested)

    assert forbidden.isdisjoint(set(keys(payload)))


def test_result_provenance_carries_actual_dependency_lock_checksum() -> None:
    result = run_demo_mds(
        MDSSettings.from_mapping({"retention_method": "kaiser", "parallel_iterations": 20, "bootstrap_iterations": 10})
    )
    lock_path = Path(__file__).resolve().parents[2] / "uv.lock"

    assert result.checksums.dependency_lock_sha256 == hashlib.sha256(lock_path.read_bytes()).hexdigest()
    assert result.checksums.package_source_sha256
    assert result.provenance.package_version == "0.1.0"
