from __future__ import annotations

import pytest

from soil_mds.evaluation import (
    EvaluationInputError,
    linear_less_is_better,
    linear_more_is_better,
    linear_optimum_range,
)


def test_more_is_better_golden_and_boundaries() -> None:
    assert linear_more_is_better(0.0, 0.0, 10.0) == 0.0
    assert linear_more_is_better(10.0, 0.0, 10.0) == 1.0
    assert linear_more_is_better(5.0, 0.0, 10.0) == pytest.approx(0.5)
    # clipped outside the declared domain
    assert linear_more_is_better(-3.0, 0.0, 10.0) == 0.0
    assert linear_more_is_better(99.0, 0.0, 10.0) == 1.0
    # explicit 0-100 scale removes the reference PDF's 0-1 vs 0-100 ambiguity
    assert linear_more_is_better(5.0, 0.0, 10.0, scale=100.0) == pytest.approx(50.0)


def test_less_is_better_golden_and_boundaries() -> None:
    assert linear_less_is_better(0.0, 0.0, 10.0) == 1.0
    assert linear_less_is_better(10.0, 0.0, 10.0) == 0.0
    assert linear_less_is_better(2.5, 0.0, 10.0) == pytest.approx(0.75)
    assert linear_less_is_better(-5.0, 0.0, 10.0) == 1.0
    assert linear_less_is_better(50.0, 0.0, 10.0) == 0.0


def test_optimum_range_trapezoid() -> None:
    def score(value: float) -> float:
        return linear_optimum_range(value, 0.0, 4.0, 6.0, 10.0)

    assert score(5.0) == 1.0  # plateau
    assert score(4.0) == 1.0
    assert score(6.0) == 1.0
    assert score(2.0) == pytest.approx(0.5)  # rising leg
    assert score(8.0) == pytest.approx(0.5)  # falling leg
    assert score(0.0) == 0.0
    assert score(10.0) == 0.0
    assert score(-1.0) == 0.0
    assert score(11.0) == 0.0


def test_optimum_range_monotone_on_each_leg() -> None:
    rising = [linear_optimum_range(value, 0.0, 4.0, 6.0, 10.0) for value in (0.5, 1.5, 2.5, 3.5)]
    falling = [linear_optimum_range(value, 0.0, 4.0, 6.0, 10.0) for value in (6.5, 7.5, 8.5, 9.5)]
    assert rising == sorted(rising)
    assert falling == sorted(falling, reverse=True)


@pytest.mark.parametrize(
    "call",
    [
        lambda: linear_more_is_better(1.0, 5.0, 5.0),
        lambda: linear_more_is_better(1.0, 9.0, 2.0),
        lambda: linear_less_is_better(1.0, 5.0, 5.0),
        lambda: linear_more_is_better(float("nan"), 0.0, 10.0),
        lambda: linear_more_is_better(1.0, 0.0, 10.0, scale=0.0),
        lambda: linear_more_is_better(1.0, 0.0, 10.0, scale=-1.0),
        lambda: linear_optimum_range(1.0, 0.0, 6.0, 4.0, 10.0),
        lambda: linear_optimum_range(1.0, 0.0, 4.0, 6.0, 3.0),
    ],
)
def test_invalid_parameters_fail_closed(call: object) -> None:
    with pytest.raises(EvaluationInputError):
        call()  # type: ignore[operator]
