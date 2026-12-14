from __future__ import annotations

from types import SimpleNamespace

import numpy as np
import pytest

import soil_mds.bootstrap as bootstrap_module
from soil_mds import MDSSettings
from soil_mds.bootstrap import cluster_bootstrap_indices, run_cluster_bootstrap
from soil_mds.errors import AnalysisComputationError
from tests.helpers import make_indicators


def test_cluster_bootstrap_rejects_empty_or_single_site_input() -> None:
    rng = np.random.default_rng(1)
    with pytest.raises(ValueError, match="non-empty"):
        cluster_bootstrap_indices(np.empty((0, 2)), rng)
    with pytest.raises(ValueError, match="at least two"):
        cluster_bootstrap_indices(np.asarray(["only", "only"]), rng)


def test_bootstrap_reports_failed_refits_and_uses_completed_denominator(monkeypatch) -> None:
    calls = 0

    def sometimes_fails(*args, **kwargs):
        nonlocal calls
        calls += 1
        if calls <= 2:
            raise ValueError("synthetic test failure")
        return SimpleNamespace(
            selection=SimpleNamespace(selected_ids=("physical_a",)),
            retained_indices=(0,),
        )

    monkeypatch.setattr(bootstrap_module, "fit_once", sometimes_fails)
    indicators = make_indicators()
    result = run_cluster_bootstrap(
        np.arange(108, dtype=float).reshape(36, 3),
        np.asarray([f"site-{index % 9}" for index in range(36)]),
        indicators,
        MDSSettings.from_mapping(
            {
                "retention_method": "kaiser",
                "parallel_iterations": 20,
                "bootstrap_iterations": 10,
            }
        ),
        seed_sequence=np.random.SeedSequence(2),
        parallel_thresholds=np.zeros(3),
        reference_selected_ids=("physical_a",),
    )

    first = result.indicators[0]
    assert result.iterations_completed == 8
    assert result.iterations_failed == 2
    assert result.failures[0].count == 2
    assert first.selected_count == 8
    assert first.selection_frequency == 1.0


def test_bootstrap_blocks_when_every_refit_fails(monkeypatch) -> None:
    def always_fails(*args, **kwargs):
        raise ValueError("synthetic test failure")

    monkeypatch.setattr(bootstrap_module, "fit_once", always_fails)
    with pytest.raises(AnalysisComputationError, match="all site-cluster bootstrap refits failed"):
        run_cluster_bootstrap(
            np.arange(108, dtype=float).reshape(36, 3),
            np.asarray([f"site-{index % 9}" for index in range(36)]),
            make_indicators(),
            MDSSettings.from_mapping(
                {
                    "retention_method": "kaiser",
                    "parallel_iterations": 20,
                    "bootstrap_iterations": 10,
                }
            ),
            seed_sequence=np.random.SeedSequence(2),
            parallel_thresholds=np.zeros(3),
            reference_selected_ids=("physical_a",),
        )
