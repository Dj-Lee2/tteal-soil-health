from __future__ import annotations

import math

import pytest

from soil_mds.evaluation import (
    EvaluationInputError,
    effective_indicator_weights,
    equal_weights,
    normalize_weights,
)


def test_equal_weights_sum_to_one() -> None:
    weights = equal_weights(4)
    assert weights == [0.25, 0.25, 0.25, 0.25]
    assert math.fsum(weights) == pytest.approx(1.0)


def test_normalize_weights() -> None:
    assert normalize_weights([1.0, 1.0, 2.0]) == [0.25, 0.25, 0.5]
    assert math.fsum(normalize_weights([3.0, 7.0])) == pytest.approx(1.0)


def test_effective_weights_expose_domain_balancing() -> None:
    domains = ["physical", "chemical", "chemical"]
    # Equal *indicator* weighting lets the two-indicator chemical domain take 2/3.
    indicator_equal = normalize_weights([1.0, 1.0, 1.0])
    assert indicator_equal[1] + indicator_equal[2] == pytest.approx(2.0 / 3.0)

    # Domain-equal weighting rebalances so each domain contributes 0.5 regardless of size.
    effective = effective_indicator_weights(
        domains,
        {"physical": 0.5, "chemical": 0.5},
        [1.0, 1.0, 1.0],
    )
    assert effective == pytest.approx([0.5, 0.25, 0.25])
    assert math.fsum(effective) == pytest.approx(1.0)
    assert effective[1] + effective[2] == pytest.approx(0.5)


@pytest.mark.parametrize(
    "call",
    [
        lambda: equal_weights(0),
        lambda: normalize_weights([]),
        lambda: normalize_weights([0.0, 0.0]),
        lambda: normalize_weights([-1.0, 2.0]),
        lambda: normalize_weights([float("inf"), 1.0]),
        lambda: effective_indicator_weights(["physical"], {"physical": 1.0}, [1.0, 2.0]),
        lambda: effective_indicator_weights(["physical"], {"chemical": 1.0}, [1.0]),
        lambda: effective_indicator_weights(["physical"], {"physical": -1.0}, [1.0]),
    ],
)
def test_invalid_weight_inputs_fail_closed(call: object) -> None:
    with pytest.raises(EvaluationInputError):
        call()  # type: ignore[operator]
