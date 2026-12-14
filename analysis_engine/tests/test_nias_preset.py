"""NIAS v1 step-score parity against the frozen upland cohort."""

import json
from pathlib import Path

import numpy as np

from soil_mds.evaluation.scoring import step_score

DATA = json.loads((Path(__file__).resolve().parents[2] / "frontend/public/shi-fields-v0.1.json").read_text())


def test_step_boundaries_and_outside() -> None:
    assert step_score(3, "more", [1, 2, 3, 4, 5]) == 0.6
    assert step_score(3, "less", [5, 4, 3, 2, 1]) == 0.6
    bands = {20: [(4.8, 5.1)], 40: [(5.1, 5.8)], 100: [(5.8, 7)]}
    assert step_score(5.1, "optimum", ranges=bands) == 0.4
    assert step_score(5.8, "optimum", ranges=bands) == 1
    assert step_score(8, "optimum", ranges=bands) == 0


def test_frozen_cohort() -> None:
    from soil_mds.evaluation.nias_preset import evaluate_nias

    output = evaluate_nias(DATA)
    assert len(output) == 814
    frontend_fixture = json.loads(
        (Path(__file__).resolve().parents[2] / "frontend/src/test/fixtures/nias-engine-indices.json").read_text()
    )
    assert np.allclose(output, frontend_fixture, rtol=0, atol=1e-9)
    assert round(float(np.mean(output)), 1) == 47.0
    assert round(float(np.median(output)), 1) == 48.0
    region = np.asarray(DATA["regions"])
    expected_regions = {
        "경남": 56.2,
        "전북": 49.4,
        "전남": 47.2,
        "충북": 46.9,
        "경북": 44.3,
        "강원": 44.2,
        "충남": 43.9,
        "경기": 43.1,
    }
    assert {name: round(float(np.mean(output[region == name])), 1) for name in expected_regions} == expected_regions
    grades = np.digitize(output + 1e-9, [20, 40, 60, 80])
    assert np.bincount(grades, minlength=5).tolist() == [14, 203, 485, 112, 0]
