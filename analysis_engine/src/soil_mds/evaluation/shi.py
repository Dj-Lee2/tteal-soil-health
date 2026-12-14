"""Provisional Soil Health Index (SHI) assembly from transparent primitives.

This module *composes* the already-unit-tested scoring/weighting/integration primitives
into a per-sample soil-health index and a categorical grade. It invents no thresholds:
every scoring bound is supplied by the caller (from literature or a documented cohort
percentile) and every spec records its ``basis`` for provenance. The index it produces is
explicitly provisional — it is only meaningful once an expert confirms directions,
bounds, weighting, and grade cuts.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Literal

from .errors import EvaluationInputError
from .integration import additive_index
from .scoring import linear_less_is_better, linear_more_is_better, linear_optimum_range

Curve = Literal["more", "less", "optimum"]


@dataclass(frozen=True)
class IndicatorScoreSpec:
    """How one indicator's measured value maps to a 0-1 score.

    ``basis`` is provenance only (e.g. ``literature_absolute``, ``literature_hybrid``,
    ``cohort_relative``); it does not affect the arithmetic.
    """

    indicator_id: str
    domain: str
    curve: Curve
    lower: float
    upper: float
    optimum_low: float | None = None
    optimum_high: float | None = None
    basis: str = "cohort_relative"

    def __post_init__(self) -> None:
        if self.curve == "optimum":
            if self.optimum_low is None or self.optimum_high is None:
                raise EvaluationInputError(f"{self.indicator_id}: optimum curve requires optimum_low and optimum_high")
        elif self.optimum_low is not None or self.optimum_high is not None:
            raise EvaluationInputError(f"{self.indicator_id}: non-optimum curve must not set optimum bounds")


def score_value(value: float, spec: IndicatorScoreSpec) -> float:
    """Return the 0-1 score for ``value`` under ``spec``."""

    if spec.curve == "more":
        return linear_more_is_better(value, spec.lower, spec.upper)
    if spec.curve == "less":
        return linear_less_is_better(value, spec.lower, spec.upper)
    if spec.optimum_low is None or spec.optimum_high is None:  # guaranteed by __post_init__
        raise EvaluationInputError(f"{spec.indicator_id}: optimum curve missing bounds")
    return linear_optimum_range(value, spec.lower, spec.optimum_low, spec.optimum_high, spec.upper)


@dataclass(frozen=True)
class SoilHealthScore:
    """Per-sample SHI result: each indicator's 0-1 score and the integrated index."""

    indicator_scores: tuple[tuple[str, float], ...]
    index_0_1: float
    index_0_100: float


def compute_index(
    values: Mapping[str, float],
    specs: Sequence[IndicatorScoreSpec],
    weights: Sequence[float] | None = None,
) -> SoilHealthScore:
    """Score every indicator in ``specs`` and integrate them into one SHI.

    ``weights`` (aligned to ``specs`` order) is passed to :func:`additive_index`; omit it
    for the equal-weight mean. Raises if a spec's indicator is missing from ``values``.
    """

    if not specs:
        raise EvaluationInputError("at least one indicator spec is required")
    if weights is not None and len(weights) != len(specs):
        raise EvaluationInputError("weights must match the number of indicator specs")
    scored: list[tuple[str, float]] = []
    for spec in specs:
        if spec.indicator_id not in values:
            raise EvaluationInputError(f"missing value for indicator '{spec.indicator_id}'")
        scored.append((spec.indicator_id, score_value(values[spec.indicator_id], spec)))
    index = additive_index([score for _, score in scored], weights)
    return SoilHealthScore(tuple(scored), index, index * 100.0)


@dataclass(frozen=True)
class GradeBand:
    """A grade label covering ``[lower_0_100, upper_0_100)`` on the 0-100 SHI scale."""

    label: str
    lower_0_100: float
    upper_0_100: float


def grade_for(index_0_100: float, bands: Sequence[GradeBand]) -> str:
    """Return the grade label whose band contains ``index_0_100``.

    Bands must be contiguous and ascending; the highest band's upper bound is inclusive so
    a perfect 100 grades into the top band.
    """

    if not bands:
        raise EvaluationInputError("at least one grade band is required")
    ordered = sorted(bands, key=lambda band: band.lower_0_100)
    for band in ordered:
        if band.lower_0_100 <= index_0_100 < band.upper_0_100:
            return band.label
    top = ordered[-1]
    if index_0_100 == top.upper_0_100:
        return top.label
    raise EvaluationInputError(f"index {index_0_100} falls outside the grade bands")
