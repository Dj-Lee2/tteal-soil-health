"""Phase-1 evaluation-design primitives.

Transparent, unit-tested building blocks for the observed-upland model-design lab. These
are mathematical primitives with documented properties; they do not select indicators,
approve directions, or produce a soil-health index on their own.
"""

from .errors import EvaluationInputError
from .integration import additive_index, area_index, nemerow_index
from .scoring import linear_less_is_better, linear_more_is_better, linear_optimum_range
from .shi import (
    GradeBand,
    IndicatorScoreSpec,
    SoilHealthScore,
    compute_index,
    grade_for,
    score_value,
)
from .weighting import effective_indicator_weights, equal_weights, normalize_weights

__all__ = [
    "EvaluationInputError",
    "GradeBand",
    "IndicatorScoreSpec",
    "SoilHealthScore",
    "additive_index",
    "area_index",
    "compute_index",
    "effective_indicator_weights",
    "equal_weights",
    "grade_for",
    "linear_less_is_better",
    "linear_more_is_better",
    "linear_optimum_range",
    "nemerow_index",
    "normalize_weights",
    "score_value",
]
