"""Regression checks for the provisional v1 + absolute EC/BD candidate."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from soil_mds.evaluation.absolute_preset import evaluate_absolute


@pytest.fixture(scope="module")
def public_fields() -> dict[str, Any]:
    path = Path(__file__).resolve().parents[2] / "frontend" / "public" / "shi-fields-v0.1.json"
    return json.loads(path.read_text(encoding="utf-8"))


def test_public_814_fields_are_frozen(public_fields: dict[str, Any]) -> None:
    result = evaluate_absolute(public_fields)
    assert len(result) == 814
    assert float(result.mean()) == pytest.approx(59.288050342319764, abs=1e-9)
    assert [
        int(np.count_nonzero((result >= lo) & (result < hi)))
        for lo, hi in [(0, 20), (20, 40), (40, 60), (60, 80), (80, 101)]
    ] == [0, 61, 339, 384, 30]


def test_missing_texture_is_finite_step_fallback(public_fields: dict[str, Any]) -> None:
    sample = {**public_fields, "raw_values": public_fields["raw_values"][:1], "textures": [None]}
    assert np.isfinite(evaluate_absolute(sample)[0])


def test_ec_threshold_cannot_drift(public_fields: dict[str, Any]) -> None:
    indicators = [dict(ind) for ind in public_fields["indicators"]]
    ec = next(ind for ind in indicators if ind["key"] == "ec")
    ec["literature_spec"] = {**ec["literature_spec"], "lower": 1.9}
    with pytest.raises(ValueError, match="2.0"):
        evaluate_absolute({**public_fields, "indicators": indicators})
