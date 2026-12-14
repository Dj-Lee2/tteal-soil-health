from __future__ import annotations

import json
from pathlib import Path

from soil_mds import MDSSettings, run_demo_mds


def _compact_result() -> dict[str, object]:
    result = run_demo_mds(
        MDSSettings.from_mapping({"parallel_iterations": 40, "bootstrap_iterations": 30, "seed": 20260724})
    )
    return {
        "canonical_dataset_sha256": result.checksums.dataset_sha256,
        "dictionary_sha256": result.checksums.dictionary_sha256,
        "run_id": result.run_id,
        "retained_components": list(result.retention.retained_components),
        "selected_indicators": list(result.selected_indicators),
        "eigenvalues": [round(component.eigenvalue, 8) for component in result.components],
        "explained_variance_ratio": [round(component.explained_variance_ratio, 8) for component in result.components],
        "parallel_threshold_95": [round(component.parallel_threshold_95, 8) for component in result.components],
        "rotated_loadings": {
            component.label: {indicator_id: round(loading, 8) for indicator_id, loading in component.loadings.items()}
            for component in result.rotated_components
        },
        "communalities": {item.indicator_id: round(item.communality, 8) for item in result.communalities},
        "selection_frequency": {
            item.indicator_id: round(item.selection_frequency, 8) for item in result.bootstrap.indicators
        },
        "jaccard_median": round(result.bootstrap.jaccard_median, 8),
    }


def test_demo_result_matches_frozen_golden_calculation() -> None:
    golden_path = Path(__file__).with_name("demo_expected_v0_1.json")
    expected = json.loads(golden_path.read_text(encoding="utf-8"))

    assert _compact_result() == expected
