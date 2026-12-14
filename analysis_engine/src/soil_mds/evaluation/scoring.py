"""Transparent, unit-tested indicator score shapes.

These are the *only* score primitives approved for a Phase-1 baseline: the three
piecewise-linear direction shapes whose parameters are supplied entirely by the caller.
They embed no thresholds, reference distributions, or fitted parameters, so they cannot
manufacture a soil-health judgement on their own. The many non-linear reference
candidates (Yuan, CND, logistic, Gompertz, ...) stay unimplemented and remain
``insufficient_evidence`` in the design registry until an indicator-specific
specification is approved. Output is on an explicit ``[0, scale]`` range and clipped
outside the caller's declared domain.
"""

import math

from .errors import EvaluationInputError


def _finite(value: float, name: str) -> float:
    numeric = float(value)
    if not math.isfinite(numeric):
        raise EvaluationInputError(f"{name} must be a finite number")
    return numeric


def _validate_scale(scale: float) -> float:
    numeric = _finite(scale, "scale")
    if numeric <= 0:
        raise EvaluationInputError("scale must be positive")
    return numeric


def _clip(value: float, scale: float) -> float:
    if value <= 0.0:
        return 0.0
    if value >= scale:
        return scale
    return value


def normal_cdf(z: float) -> float:
    """Standard normal CDF, Abramowitz-Stegun 26.2.17 (|error| < 7.5e-8).

    Operation-for-operation mirror of ``normalCdf`` in the frontend ``shi-recompute.ts`` so
    browser and engine CND scores agree to 1e-9, not merely to the approximation error.
    """
    t = 1 / (1 + 0.2316419 * abs(z))
    d = 0.3989422804014327 * math.exp(-0.5 * z * z)
    p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))))
    return 1 - p if z >= 0 else p


def step_score(
    value: float,
    direction: str,
    steps: list[float] | tuple[float, ...] | None = None,
    *,
    ranges: dict[int, list[tuple[float, float]]] | None = None,
    scale: float = 1.0,
) -> float:
    """Inclusive five-band thresholds; shared optimum endpoints take the higher score."""
    numeric = _finite(value, "value")
    span = _validate_scale(scale)
    if direction == "optimum":
        if not ranges:
            raise EvaluationInputError("optimum step scoring requires ranges")
        if set(ranges) - {20, 40, 60, 80, 100}:
            raise EvaluationInputError("invalid step range score")
        return (
            max(
                (points for points, intervals in ranges.items() for low, high in intervals if low <= numeric <= high),
                default=0,
            )
            / 100
            * span
        )
    if direction not in ("more", "less") or steps is None or len(steps) != 5:
        raise EvaluationInputError("step scoring requires five thresholds and a direction")
    if any(not math.isfinite(bound) for bound in steps):
        raise EvaluationInputError("step threshold must be finite")
    score = 0
    for index, bound in enumerate(steps):
        if numeric >= bound if direction == "more" else numeric <= bound:
            score = (index + 1) * 20
    return score / 100 * span


def linear_more_is_better(value: float, lower: float, upper: float, *, scale: float = 1.0) -> float:
    """Score that rises linearly from 0 at ``lower`` to ``scale`` at ``upper``."""

    numeric = _finite(value, "value")
    low = _finite(lower, "lower")
    high = _finite(upper, "upper")
    span = _validate_scale(scale)
    if low >= high:
        raise EvaluationInputError("lower must be strictly less than upper")
    return _clip((numeric - low) / (high - low) * span, span)


def linear_less_is_better(value: float, lower: float, upper: float, *, scale: float = 1.0) -> float:
    """Score that falls linearly from ``scale`` at ``lower`` to 0 at ``upper``."""

    numeric = _finite(value, "value")
    low = _finite(lower, "lower")
    high = _finite(upper, "upper")
    span = _validate_scale(scale)
    if low >= high:
        raise EvaluationInputError("lower must be strictly less than upper")
    return _clip((high - numeric) / (high - low) * span, span)


def linear_optimum_range(
    value: float,
    lower: float,
    optimum_low: float,
    optimum_high: float,
    upper: float,
    *,
    scale: float = 1.0,
) -> float:
    """Trapezoidal score: 0 below ``lower`` and above ``upper``, ``scale`` on the plateau.

    The score ramps up over ``[lower, optimum_low]``, holds ``scale`` across the optimum
    plateau ``[optimum_low, optimum_high]``, then ramps down over ``[optimum_high, upper]``.
    """

    numeric = _finite(value, "value")
    low = _finite(lower, "lower")
    opt_low = _finite(optimum_low, "optimum_low")
    opt_high = _finite(optimum_high, "optimum_high")
    high = _finite(upper, "upper")
    span = _validate_scale(scale)
    if not low <= opt_low <= opt_high <= high:
        raise EvaluationInputError("optimum-range bounds must satisfy lower <= optimum_low <= optimum_high <= upper")
    if low >= high:
        raise EvaluationInputError("lower must be strictly less than upper")
    if numeric <= low or numeric >= high:
        return 0.0
    if opt_low <= numeric <= opt_high:
        return span
    if numeric < opt_low:
        if opt_low <= low:
            return span
        return _clip((numeric - low) / (opt_low - low) * span, span)
    if opt_high >= high:
        return span
    return _clip((high - numeric) / (high - opt_high) * span, span)
