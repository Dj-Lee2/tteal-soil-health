from __future__ import annotations

import numpy as np

from soil_mds import MDSSettings
from soil_mds.selection import extract_and_resolve_indicators
from tests.helpers import make_indicators


def test_exact_loading_tie_uses_communality_then_stable_id_without_bootstrap_leakage() -> None:
    indicators = make_indicators(("a", "b", "c"))
    matrix = np.column_stack(
        (
            np.arange(10, dtype=float),
            np.arange(10, dtype=float),
            [1, 5, 2, 8, 3, 9, 4, 7, 6, 0],
        )
    )
    loadings = np.asarray([[0.8], [0.8], [0.7]])
    settings = MDSSettings.from_mapping(
        {
            "extraction_method": "threshold",
            "loading_threshold": 0.6,
            "communality_threshold": 0.0,
            "redundancy_threshold": 0.85,
            "parallel_iterations": 20,
            "bootstrap_iterations": 10,
        }
    )

    outcome = extract_and_resolve_indicators(
        matrix,
        indicators,
        loadings,
        np.sum(loadings**2, axis=1),
        settings,
    )
    excluded = next(item for item in outcome.decisions if item.indicator_id == "b")

    assert "a" in outcome.selected_ids
    assert "b" not in outcome.selected_ids
    assert "DETERMINISTIC_PRIORITY_RULE" in excluded.reason_codes
