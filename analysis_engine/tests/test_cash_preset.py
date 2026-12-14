"""CASH v2 frozen CND parameters, A&S normal CDF and browser-fixture parity."""

import importlib.util
import json
import math
from itertools import product
from pathlib import Path

import numpy as np
import pytest

from soil_mds.evaluation.cash_preset import (
    CASH_CND_KEYS,
    CASH_PARAMS,
    MIN_GROUP_N,
    cnd_score,
    evaluate_cash,
    texture_group,
)
from soil_mds.evaluation.scoring import normal_cdf

ROOT = Path(__file__).resolve().parents[2]
DATA = json.loads((ROOT / "frontend/public/shi-fields-v0.1.json").read_text())
FIXTURE = json.loads((ROOT / "frontend/src/test/fixtures/cash-engine-v2.json").read_text())


def _builder():
    spec = importlib.util.spec_from_file_location("build_cash_v2_params", ROOT / "scripts/build_cash_v2_params.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_normal_cdf_matches_erf_within_abramowitz_stegun_error() -> None:
    for z in np.linspace(-8, 8, 321):
        exact = 0.5 * (1 + math.erf(z / math.sqrt(2)))
        assert abs(normal_cdf(float(z)) - exact) < 7.5e-8
    assert normal_cdf(0) == pytest.approx(0.5, abs=1e-9)
    assert normal_cdf(-math.inf) == 0
    assert normal_cdf(math.inf) == 1


def _assert_close(actual: object, expected: object, path: str = "params") -> None:
    """Floats may differ in the last bits across numpy builds/CPUs (SIMD summation order)."""
    if isinstance(expected, dict):
        assert isinstance(actual, dict) and actual.keys() == expected.keys(), path
        for key in expected:
            _assert_close(actual[key], expected[key], f"{path}.{key}")
    elif isinstance(expected, list | tuple):
        assert isinstance(actual, list | tuple) and len(actual) == len(expected), path
        for index, (a, e) in enumerate(zip(actual, expected, strict=True)):
            _assert_close(a, e, f"{path}[{index}]")
    elif isinstance(expected, float):
        assert actual == pytest.approx(expected, rel=1e-12, abs=1e-12), path
    else:
        assert actual == expected, path


def test_frozen_params_reproduce_from_artifact() -> None:
    _assert_close(_builder().compute_params(DATA), CASH_PARAMS)
    assert FIXTURE["params"] == json.loads(json.dumps(CASH_PARAMS))


def test_group_statistics_definitions() -> None:
    keys = [indicator["key"] for indicator in DATA["indicators"]]
    column = np.asarray(DATA["raw_values"], dtype=float)[:, keys.index("dehydrogenase_activity")]
    coarse = column[[texture_group(t) == "coarse" for t in DATA["textures"]]]
    record = CASH_PARAMS["dehydrogenase_activity"]["coarse"]
    n = len(coarse)
    g1 = np.mean((coarse - coarse.mean()) ** 3) / np.mean((coarse - coarse.mean()) ** 2) ** 1.5
    assert record["n"] == n == 386
    assert record["sd"] == pytest.approx(np.std(coarse, ddof=1), abs=1e-12)
    assert record["skew"] == pytest.approx(g1 * math.sqrt(n * (n - 1)) / (n - 2), abs=1e-12)
    assert record["logMean"] == pytest.approx(np.mean(np.log(coarse)), abs=1e-12)
    assert record["log"] is True
    assert {
        group: CASH_PARAMS["bulk_density"][group]["log"] for group in ("coarse", "medium", "fine", "global")
    } == dict.fromkeys(("coarse", "medium", "fine", "global"), False)


def test_small_texture_group_falls_back_to_global() -> None:
    small = {**DATA, "textures": [t if texture_group(t) != "fine" else None for t in DATA["textures"]]}
    keep_fine = [i for i, t in enumerate(DATA["textures"]) if texture_group(t) == "fine"][: MIN_GROUP_N - 1]
    textures = list(small["textures"])
    for i in keep_fine:
        textures[i] = DATA["textures"][i]
    params = _builder().compute_params({**DATA, "textures": textures})
    fine = params["organic_matter"]["fine"]
    assert fine["fallback"] is True and fine["n"] == MIN_GROUP_N - 1
    assert {k: v for k, v in fine.items() if k not in ("n", "fallback")} == {
        k: v for k, v in params["organic_matter"]["global"].items() if k not in ("n", "fallback")
    }


def test_log_cnd_handles_zero_and_missing_texture() -> None:
    assert cnd_score("dehydrogenase_activity", 0.0, "coarse") == 0.0
    assert cnd_score("bulk_density", 1.2, None) == cnd_score("bulk_density", 1.2, "medium", texture=False)
    record = CASH_PARAMS["organic_matter"]["global"]
    assert cnd_score("organic_matter", 40.0, None) == normal_cdf((math.log(40) - record["logMean"]) / record["logSd"])
    assert cnd_score("organic_matter", 40.0, None, log=False) == normal_cdf((40 - record["mean"]) / record["sd"])
    assert set(CASH_CND_KEYS) | {"ph", "available_phosphorus", "exchangeable_k", "ec"} == {
        "bulk_density",
        "water_stable_aggregates",
        "organic_matter",
        "cation_exchange_capacity",
        "beta_glucosidase_activity",
        "dehydrogenase_activity",
        "ph",
        "available_phosphorus",
        "exchangeable_k",
        "ec",
    }


@pytest.mark.parametrize(
    ("texture", "log", "weights", "mean", "grades"),
    [
        ("on", "on", "equal", 58.9066, [2, 62, 350, 368, 32]),
        ("on", "on", "fixed", 59.5968, [1, 65, 333, 383, 32]),
        ("on", "off", "equal", 57.6775, [1, 63, 402, 327, 21]),
        ("on", "off", "fixed", 58.2333, [1, 65, 372, 358, 18]),
        ("off", "on", "equal", 58.9952, [3, 73, 341, 359, 38]),
        ("off", "on", "fixed", 59.7244, [1, 68, 312, 388, 45]),
        ("off", "off", "equal", 57.6309, [1, 75, 384, 327, 27]),
        ("off", "off", "fixed", 58.1943, [1, 76, 359, 347, 31]),
    ],
)
def test_cohort_snapshot_and_fixture(texture: str, log: str, weights: str, mean: float, grades: list[int]) -> None:
    output = evaluate_cash(DATA, {"texture": texture, "log": log, "weights": weights})
    assert len(output) == 814
    assert np.allclose(output, FIXTURE["indices"][f"texture={texture},log={log},weights={weights}"], rtol=0, atol=1e-9)
    assert round(float(np.mean(output)), 4) == mean
    assert np.bincount(np.digitize(output, [20, 40, 60, 80]), minlength=5).tolist() == grades


def test_default_and_grade_labels_do_not_change_scores() -> None:
    default = evaluate_cash(DATA)
    assert np.array_equal(default, evaluate_cash(DATA, {"texture": "on", "log": "on", "weights": "equal"}))
    assert np.array_equal(default, evaluate_cash(DATA, {"grades": "site"}))
    assert len(FIXTURE["indices"]) == len(list(product("ab", "cd", "ef")))
    with pytest.raises(ValueError, match="choice"):
        evaluate_cash(DATA, {"log": "maybe"})
    with pytest.raises(ValueError, match="ten upland"):
        evaluate_cash({**DATA, "indicators": [i for i in DATA["indicators"] if i["key"] != "ec"]})


def test_normal_cdf_fixture_parity() -> None:
    for z, phi in FIXTURE["normalCdf"]:
        assert abs(normal_cdf(z) - phi) < 1e-9
