from __future__ import annotations

import pytest

from soil_mds.evaluation import (
    EvaluationInputError,
    GradeBand,
    IndicatorScoreSpec,
    compute_index,
    grade_for,
    score_value,
)


def test_spec_requires_optimum_bounds_only_for_optimum_curve() -> None:
    with pytest.raises(EvaluationInputError):
        IndicatorScoreSpec("ph", "chemical", "optimum", 4.0, 8.0)
    with pytest.raises(EvaluationInputError):
        IndicatorScoreSpec("om", "chemical", "more", 0.0, 30.0, optimum_low=5.0, optimum_high=10.0)
    # valid specs construct cleanly
    IndicatorScoreSpec("ph", "chemical", "optimum", 4.0, 8.0, optimum_low=6.0, optimum_high=7.0)
    IndicatorScoreSpec("om", "chemical", "more", 0.0, 30.0)


def test_score_value_dispatches_by_curve() -> None:
    more = IndicatorScoreSpec("om", "chemical", "more", 0.0, 10.0)
    less = IndicatorScoreSpec("ec", "chemical", "less", 0.0, 2.0)
    opt = IndicatorScoreSpec("ph", "chemical", "optimum", 4.0, 8.0, optimum_low=6.0, optimum_high=7.0)
    assert score_value(10.0, more) == 1.0
    assert score_value(0.0, less) == 1.0
    assert score_value(2.0, less) == 0.0
    assert score_value(6.5, opt) == 1.0
    assert score_value(4.0, opt) == 0.0


def test_compute_index_equal_weight_golden() -> None:
    specs = [
        IndicatorScoreSpec("a", "physical", "more", 0.0, 10.0),
        IndicatorScoreSpec("b", "chemical", "less", 0.0, 10.0),
    ]
    # a=8 -> 0.8, b=2 -> 0.8; equal-weight mean = 0.8
    result = compute_index({"a": 8.0, "b": 2.0}, specs)
    assert result.index_0_1 == pytest.approx(0.8)
    assert result.index_0_100 == pytest.approx(80.0)
    assert dict(result.indicator_scores) == {"a": pytest.approx(0.8), "b": pytest.approx(0.8)}


def test_compute_index_honours_weights_and_missing_value() -> None:
    specs = [
        IndicatorScoreSpec("a", "physical", "more", 0.0, 10.0),
        IndicatorScoreSpec("b", "chemical", "more", 0.0, 10.0),
    ]
    # a=10 -> 1.0, b=0 -> 0.0; weight a 3x b -> 0.75
    weighted = compute_index({"a": 10.0, "b": 0.0}, specs, weights=[3.0, 1.0])
    assert weighted.index_0_1 == pytest.approx(0.75)
    with pytest.raises(EvaluationInputError):
        compute_index({"a": 10.0}, specs)
    with pytest.raises(EvaluationInputError):
        compute_index({"a": 1.0, "b": 1.0}, specs, weights=[1.0])


def test_grade_for_bands_and_top_inclusive() -> None:
    bands = [
        GradeBand("매우 낮음", 0.0, 20.0),
        GradeBand("낮음", 20.0, 40.0),
        GradeBand("보통", 40.0, 60.0),
        GradeBand("높음", 60.0, 80.0),
        GradeBand("매우 높음", 80.0, 100.0),
    ]
    assert grade_for(0.0, bands) == "매우 낮음"
    assert grade_for(40.0, bands) == "보통"
    assert grade_for(79.999, bands) == "높음"
    assert grade_for(100.0, bands) == "매우 높음"  # top bound inclusive
    with pytest.raises(EvaluationInputError):
        grade_for(120.0, bands)
