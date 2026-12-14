"""Index-integration primitives and their documented mathematical behaviour.

``additive_index`` (a weighted mean) is the transparent, order-invariant baseline. The
other two are implemented only so their pathologies can be measured and surfaced, never
as a primary index:

* ``nemerow_index`` is dominated by the single worst indicator, so measurement error on
  one indicator drives the result.
* ``area_index`` (radar-polygon area) depends on the *arrangement* of indicators around
  the polygon and on the indicator count, so the same score multiset yields different
  values under a different order. It is a visualisation aid, not an evaluation index.
"""

import math
from collections.abc import Sequence

from .errors import EvaluationInputError


def _validate_scores(scores: Sequence[float]) -> list[float]:
    values = [float(score) for score in scores]
    if not values:
        raise EvaluationInputError("scores must not be empty")
    for score in values:
        if not math.isfinite(score):
            raise EvaluationInputError("scores must be finite")
        if score < 0:
            raise EvaluationInputError("scores must be non-negative")
    return values


def additive_index(scores: Sequence[float], weights: Sequence[float] | None = None) -> float:
    """Weighted mean of scores; the equal-weight mean when ``weights`` is omitted.

    Order-invariant, monotone in every score, and bounded by the input score range.
    """

    values = _validate_scores(scores)
    if weights is None:
        return math.fsum(values) / len(values)
    weight_values = [float(weight) for weight in weights]
    if len(weight_values) != len(values):
        raise EvaluationInputError("weights must match the number of scores")
    for weight in weight_values:
        if not math.isfinite(weight) or weight < 0:
            raise EvaluationInputError("weights must be finite and non-negative")
    total = math.fsum(weight_values)
    if total <= 0:
        raise EvaluationInputError("weights must have a positive sum")
    return math.fsum(value * weight for value, weight in zip(values, weight_values, strict=True)) / total


def nemerow_index(scores: Sequence[float]) -> float:
    """Root-mean-square of the mean score and the minimum (worst) score.

    This standard soil form ``sqrt((mean^2 + min^2) / 2)`` is dominated by the weakest
    indicator; it is provided as a limiting-factor sensitivity view, not a primary index.
    """

    values = _validate_scores(scores)
    mean = math.fsum(values) / len(values)
    worst = min(values)
    return math.sqrt((mean * mean + worst * worst) / 2.0)


def area_index(scores: Sequence[float]) -> float:
    """Area of the radar polygon formed by ``scores`` in the given cyclic order.

    ``0.5 * sin(2*pi/n) * sum(s_i * s_{i+1})`` over the cycle. The value depends on the
    order of ``scores`` and on ``n``; it must not be used as an order-independent index.
    """

    values = _validate_scores(scores)
    count = len(values)
    if count < 3:
        raise EvaluationInputError("area index requires at least three indicators")
    wedge = 0.5 * math.sin(2.0 * math.pi / count)
    cyclic = math.fsum(values[index] * values[(index + 1) % count] for index in range(count))
    return wedge * cyclic
