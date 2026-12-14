from __future__ import annotations

import math

from hypothesis import assume, given, settings
from hypothesis import strategies as st

from soil_mds.evaluation import (
    additive_index,
    linear_less_is_better,
    linear_more_is_better,
    nemerow_index,
)

_scores = st.lists(st.floats(0.0, 1.0, allow_nan=False, allow_infinity=False), min_size=2, max_size=12)


@settings(max_examples=100, deadline=None)
@given(_scores)
def test_additive_index_is_order_invariant_and_bounded(scores: list[float]) -> None:
    baseline = additive_index(scores)
    assert additive_index(sorted(scores)) == baseline
    assert additive_index(list(reversed(scores))) == baseline
    assert min(scores) - 1e-12 <= baseline <= max(scores) + 1e-12


@settings(max_examples=100, deadline=None)
@given(_scores)
def test_nemerow_sits_between_min_and_mean(scores: list[float]) -> None:
    index = nemerow_index(scores)
    mean = math.fsum(scores) / len(scores)
    assert min(scores) - 1e-12 <= index <= mean + 1e-12


@settings(max_examples=200, deadline=None)
@given(
    st.floats(-100.0, 100.0),
    st.floats(0.1, 200.0),
    st.floats(0.1, 100.0),
    st.floats(-200.0, 300.0),
    st.floats(-200.0, 300.0),
)
def test_more_is_better_is_monotone_and_bounded(
    lower: float,
    width: float,
    scale: float,
    value_a: float,
    value_b: float,
) -> None:
    upper = lower + width
    low, high = sorted((value_a, value_b))
    score_low = linear_more_is_better(low, lower, upper, scale=scale)
    score_high = linear_more_is_better(high, lower, upper, scale=scale)
    assert score_low <= score_high + 1e-9
    assert 0.0 <= score_low <= scale
    assert 0.0 <= score_high <= scale


@settings(max_examples=200, deadline=None)
@given(
    st.floats(-100.0, 100.0),
    st.floats(0.1, 200.0),
    st.floats(0.1, 100.0),
    st.floats(-200.0, 300.0),
    st.floats(-200.0, 300.0),
)
def test_less_is_better_is_monotone_and_bounded(
    lower: float,
    width: float,
    scale: float,
    value_a: float,
    value_b: float,
) -> None:
    assume(value_a != value_b)
    upper = lower + width
    low, high = sorted((value_a, value_b))
    score_low = linear_less_is_better(low, lower, upper, scale=scale)
    score_high = linear_less_is_better(high, lower, upper, scale=scale)
    assert score_high <= score_low + 1e-9
    assert 0.0 <= score_low <= scale
    assert 0.0 <= score_high <= scale


@settings(max_examples=100, deadline=None)
@given(
    st.floats(1.0, 50.0, allow_nan=False),
    st.floats(0.0, 100.0, allow_nan=False),
    st.floats(0.0, 100.0, allow_nan=False),
)
def test_shi_is_bounded_and_monotone_in_a_more_is_better_indicator(
    value_b: float,
    value_a_low: float,
    value_a_high: float,
) -> None:
    from soil_mds.evaluation import IndicatorScoreSpec, compute_index

    specs = [
        IndicatorScoreSpec("a", "physical", "more", 0.0, 100.0),
        IndicatorScoreSpec("b", "chemical", "less", 0.0, 100.0),
    ]
    low, high = sorted((value_a_low, value_a_high))
    index_low = compute_index({"a": low, "b": value_b}, specs).index_0_100
    index_high = compute_index({"a": high, "b": value_b}, specs).index_0_100
    # raising a more-is-better input never lowers the index; index stays within [0, 100]
    assert index_high >= index_low - 1e-9
    for index in (index_low, index_high):
        assert 0.0 <= index <= 100.0
