from __future__ import annotations

import math

import pytest

from soil_mds.evaluation import (
    EvaluationInputError,
    additive_index,
    area_index,
    nemerow_index,
)


def test_additive_index_is_the_order_invariant_baseline() -> None:
    scores = [0.9, 0.8, 0.2, 0.1]
    assert additive_index(scores) == pytest.approx(0.5)
    assert additive_index(list(reversed(scores))) == pytest.approx(0.5)
    # weighted mean
    assert additive_index([1.0, 0.0], [3.0, 1.0]) == pytest.approx(0.75)


def test_nemerow_is_dominated_by_the_worst_indicator() -> None:
    assert nemerow_index([1.0, 1.0, 1.0, 1.0]) == pytest.approx(1.0)
    # one weak indicator drags the index far below the arithmetic mean of 0.8
    dragged = nemerow_index([1.0, 1.0, 1.0, 0.2])
    assert dragged == pytest.approx(math.sqrt((0.8**2 + 0.2**2) / 2))
    assert dragged < 0.8


def test_area_index_depends_on_indicator_order() -> None:
    # Same four scores, different arrangement -> different area (reference review 4.3).
    assert area_index([0.9, 0.8, 0.2, 0.1]) == pytest.approx(0.495)
    assert area_index([0.9, 0.2, 0.8, 0.1]) == pytest.approx(0.255)


def test_area_index_scale_depends_on_indicator_count() -> None:
    # A perfect profile does not reach the same maximum for different n.
    assert area_index([1.0] * 4) == pytest.approx(2.0)
    assert area_index([1.0] * 22) == pytest.approx(3.099, abs=1e-3)


@pytest.mark.parametrize(
    "call",
    [
        lambda: additive_index([]),
        lambda: additive_index([-0.1, 0.2]),
        lambda: additive_index([0.5, 0.5], [1.0]),
        lambda: additive_index([0.5, 0.5], [0.0, 0.0]),
        lambda: nemerow_index([]),
        lambda: nemerow_index([float("nan")]),
        lambda: area_index([0.5, 0.5]),
    ],
)
def test_invalid_integration_inputs_fail_closed(call: object) -> None:
    with pytest.raises(EvaluationInputError):
        call()  # type: ignore[operator]
