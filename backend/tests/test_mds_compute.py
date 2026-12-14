"""서버 계산이 브라우저 구현과 같은 답을 내는지 고정한다.

기대값은 `frontend/src/observed/mds-analysis.ts`의 `runPca`를 공개 산출물에 돌려 얻은 값이다.
둘 중 하나만 바뀌면 이 테스트가 깨지므로, 계산을 서버로 옮겼다는 사실이 결과를 바꾸지 않는다.
"""

import json
from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

from soil_health.analysis.mds_compute import (
    MdsComputeError,
    run_cluster_stability,
    run_pca,
    wilson_interval,
)
from soil_health.api.errors import ApiError
from soil_health.api.routes.compute import MdsRequest, compute_mds

ARTIFACT = (
    Path(__file__).resolve().parents[2] / "frontend" / "public" / "distribution-fields-v0.1.json"
)


@pytest.fixture(scope="module")
def artifact() -> dict[str, Any]:
    payload: dict[str, Any] = json.loads(ARTIFACT.read_text(encoding="utf-8"))
    return payload


def mds_candidate_columns(artifact: dict[str, Any]) -> list[list[float]]:
    indices = [
        index
        for index, indicator in enumerate(artifact["indicators"])
        if indicator.get("mds_status") == "mds_candidate"
    ]
    return [artifact["values"][index] for index in indices]


def test_matches_browser_implementation(artifact: dict[str, Any]) -> None:
    columns = mds_candidate_columns(artifact)
    assert len(columns) == 21
    outcome = run_pca(columns)
    assert outcome.retained == 6
    assert outcome.retention_reason == "Kaiser λ>1 (6개)"
    assert [item.index for item in outcome.selected] == [6, 1, 13, 7, 10, 8]
    assert [round(v, 3) for v in outcome.eigenvalues[:5]] == [4.079, 2.45, 2.104, 1.445, 1.319]


def test_kaiser_is_strictly_greater_than_one(artifact: dict[str, Any]) -> None:
    outcome = run_pca(artifact["values"])
    over_one = sum(1 for v in outcome.eigenvalues if v > 1.0)
    assert outcome.retained == max(1, over_one)
    if outcome.retained < len(outcome.eigenvalues):
        assert outcome.eigenvalues[outcome.retained] <= 1.0


def test_manual_component_count_is_explicit_and_stable(artifact: dict[str, Any]) -> None:
    columns = mds_candidate_columns(artifact)
    outcome = run_pca(columns, retention="manual", manual_components=3)
    assert outcome.retained == 3
    assert outcome.retention_reason == "직접 지정 (3개)"
    assert len(outcome.selected) == 3

    stability = run_cluster_stability(
        columns,
        artifact["cluster_index"],
        iterations=10,
        seed=7,
        retention="manual",
        manual_components=3,
    )
    assert stability.completed == 10
    assert stability.retained_median == 3

    with pytest.raises(MdsComputeError, match="1~21"):
        run_pca(columns, retention="manual", manual_components=0)
    with pytest.raises(MdsComputeError, match="1~21"):
        run_pca(columns, retention="manual", manual_components=22)


def test_stateless_api_carries_manual_retention_into_stability(artifact: dict[str, Any]) -> None:
    response = compute_mds(
        MdsRequest(
            columns=mds_candidate_columns(artifact),
            cluster_index=artifact["cluster_index"],
            retention="manual",
            manual_components=3,
            stability=True,
            iterations=10,
        )
    )
    assert response.retained == 3
    assert response.retention_reason == "직접 지정 (3개)"
    assert response.stability is not None
    assert response.stability.retained_median == 3


@pytest.mark.parametrize("invalid", [True, "3"])
def test_stateless_api_rejects_coerced_manual_component_counts(invalid: object) -> None:
    payload = {
        "columns": [[1.0, 2.0, 3.0], [3.0, 2.0, 1.0]],
        "retention": "manual",
        "manual_components": invalid,
    }
    with pytest.raises(ValidationError):
        MdsRequest.model_validate_json(json.dumps(payload))


def test_cluster_index_covers_every_row(artifact: dict[str, Any]) -> None:
    rows = len(artifact["values"][0])
    assert len(artifact["cluster_index"]) == rows
    assert artifact["cluster_count"] == len(set(artifact["cluster_index"]))
    # 지역명이 산출물로 새지 않아야 한다
    assert not any("locality" in key or "region_name" in key for key in artifact)


def test_cluster_resampling_is_not_more_optimistic_than_row_resampling(
    artifact: dict[str, Any],
) -> None:
    columns = mds_candidate_columns(artifact)
    clustered = run_cluster_stability(columns, artifact["cluster_index"], iterations=200, seed=7)
    rows = list(range(len(artifact["cluster_index"])))
    per_row = run_cluster_stability(columns, rows, iterations=200, seed=7)
    assert clustered.cluster_count == artifact["cluster_count"] == 93
    assert clustered.largest_cluster > 1
    assert clustered.completed > 0
    # 군집을 무시하면 안정성이 낙관적으로 나온다 — 그 방향이 뒤집히면 재표집이 잘못 걸린 것이다.
    assert clustered.jaccard_median <= per_row.jaccard_median + 0.05


def test_rejects_ragged_matrix() -> None:
    with pytest.raises(MdsComputeError):
        run_pca([[1.0, 2.0, 3.0], [1.0, 2.0]])


# 아래 기대값은 브라우저 `runPca`(frontend/src/observed/mds-analysis.ts)를
# 같은 산출물에 돌린 결과다.
# 병렬분석은 브라우저와 서버의 난수 생성기가 달라 임계값이 몬테카를로 오차만큼 다르므로, 브라우저가
# 보내는 것과 같은 방식(임계값을 직접 넘김)과 서버 자체 계산 두 경로를 모두 본다.
BROWSER_CASES: list[tuple[str, dict[str, Any], int, list[tuple[int, int]]]] = [
    ("kaiser5", {"retention": "kaiser5"}, 6, [(6, 0), (1, 1), (13, 2), (7, 3), (10, 4), (8, 5)]),
    ("parallel", {"retention": "parallel"}, 5, [(6, 0), (1, 1), (13, 2), (7, 3), (10, 4)]),
    (
        "cumulative80",
        {"retention": "cumulative", "cumulative_target": 0.8},
        11,
        [
            (6, 0),
            (1, 1),
            (13, 2),
            (7, 3),
            (10, 4),
            (8, 5),
            (14, 6),
            (2, 7),
            (4, 8),
            (9, 9),
            (3, 10),
        ],
    ),
    (
        "varimax6",
        {"retention": "manual", "manual_components": 6, "rotation": "varimax"},
        6,
        [(13, 0), (17, 1), (16, 2), (9, 3), (8, 4), (10, 5)],
    ),
    (
        "norm",
        {"selection": "norm"},
        6,
        [(6, 0), (16, 0), (17, 1), (1, 1), (13, 2), (7, 3), (10, 4), (8, 5)],
    ),
    (
        "andrews_sum",
        {"selection": "andrews_sum"},
        6,
        [(6, 0), (1, 1), (17, 1), (13, 2), (7, 3), (10, 4), (8, 5)],
    ),
    (
        "varimax_norm",
        {"rotation": "varimax", "selection": "norm"},
        6,
        [
            (13, 0),
            (17, 1),
            (15, 1),
            (16, 2),
            (1, 2),
            (7, 3),
            (9, 3),
            (3, 3),
            (12, 4),
            (8, 4),
            (10, 5),
        ],
    ),
]


@pytest.mark.parametrize(("name", "options", "retained", "expected"), BROWSER_CASES)
def test_new_rules_match_browser(
    artifact: dict[str, Any],
    name: str,
    options: dict[str, Any],
    retained: int,
    expected: list[tuple[int, int]],
) -> None:
    outcome = run_pca(mds_candidate_columns(artifact), **options)
    assert outcome.retained == retained, name
    assert [(item.index, item.component) for item in outcome.selected] == expected, name


def test_parallel_thresholds_from_browser_are_used_as_is(artifact: dict[str, Any]) -> None:
    columns = mds_candidate_columns(artifact)
    # 모든 임계값을 아주 크게 주면 넘는 성분이 없다 — 서버가 자기 값으로 바꾸지 않는다는 뜻
    outcome = run_pca(columns, retention="parallel", thresholds=[100.0] * 21)
    assert outcome.retained == 1
    assert "넘는 성분 없음" in outcome.retention_reason
    response = compute_mds(
        MdsRequest(
            columns=columns,
            cluster_index=artifact["cluster_index"],
            retention="parallel",
            parallel_thresholds=[1.343, 1.28, 1.236, 1.201, 1.17, 1.139, *([1.1] * 15)],
            stability=True,
            iterations=10,
        )
    )
    assert response.retained == 5
    assert response.stability is not None
    assert response.stability.completed == 10


def test_varimax_rotation_is_reported_and_validated(artifact: dict[str, Any]) -> None:
    response = compute_mds(
        MdsRequest(
            columns=mds_candidate_columns(artifact),
            retention="manual",
            manual_components=3,
            rotation="varimax",
        )
    )
    assert response.rotation == "varimax"
    with pytest.raises(ApiError):
        compute_mds(MdsRequest(columns=mds_candidate_columns(artifact), rotation="promax"))
    with pytest.raises(ApiError):
        compute_mds(
            MdsRequest(
                columns=mds_candidate_columns(artifact),
                retention="parallel",
                parallel_thresholds=[1.0],
            )
        )


def _api_error_code(payload: dict[str, Any]) -> tuple[int, str]:
    with pytest.raises(ApiError) as caught:
        compute_mds(MdsRequest.model_validate(payload))
    return caught.value.status_code, caught.value.code


SMALL = [[1.0, 2.0, 3.0, 4.0, 5.0], [2.0, 1.0, 4.0, 3.0, 6.0], [5.0, 3.0, 4.0, 1.0, 2.0]]


def test_public_route_refuses_server_side_parallel_simulation() -> None:
    # 병렬분석 1,000회 모의를 서버에서 돌리면 작은 요청 하나가 수십 초 CPU를 쓴다.
    assert _api_error_code({"columns": SMALL, "retention": "parallel"}) == (
        422,
        "parallel_thresholds_required",
    )


@pytest.mark.parametrize(
    ("cluster_index", "code"),
    [
        ([2**62, 0, 0, 1, 1], "invalid_cluster_index"),
        ([-1, 0, 0, 1, 1], "invalid_cluster_index"),
        ([0, 0, 1], "invalid_cluster_index"),
    ],
)
def test_cluster_index_is_checked_before_any_computation(
    cluster_index: list[int], code: str
) -> None:
    payload = {"columns": SMALL, "cluster_index": cluster_index, "stability": True}
    assert _api_error_code(payload) == (422, code)


def test_extreme_or_constant_values_are_input_errors_not_500() -> None:
    huge = [[1.7e308, -1.7e308, 1.7e308, 1.0], [1.0, 2.0, 3.0, 5.0], [2.0, 1.0, 0.0, 4.0]]
    assert _api_error_code({"columns": huge}) == (422, "invalid_matrix")
    constant = [*SMALL[:2], [7.0, 7.0, 7.0, 7.0, 7.0]]
    # 브라우저 runPca와 같이 변이 없는 지표는 받지 않는다.
    assert _api_error_code({"columns": constant}) == (422, "invalid_matrix")


def test_concurrent_compute_is_capped() -> None:
    from soil_health.api.routes import compute as route

    taken = [
        route._compute_slots.acquire(blocking=False) for _ in range(route.MAX_CONCURRENT_COMPUTE)
    ]
    try:
        assert all(taken)
        assert _api_error_code({"columns": SMALL}) == (503, "compute_busy")
    finally:
        for _ in taken:
            route._compute_slots.release()
    assert compute_mds(MdsRequest(columns=SMALL)).retained >= 1


def test_vectorised_rank_matches_average_ranks() -> None:
    import numpy as np

    from soil_health.analysis.mds_compute import _rankdata

    values = np.array([3.0, 1.0, 4.0, 1.0, 5.0, 9.0, 2.0, 6.0, 5.0, 3.0, 5.0])
    expected = [4.5, 1.5, 6.0, 1.5, 8.0, 11.0, 3.0, 10.0, 8.0, 4.5, 8.0]
    assert _rankdata(values).tolist() == expected


def test_wilson_interval_brackets_the_point_estimate() -> None:
    low, high = wilson_interval(500, 1000)
    assert low < 0.5 < high
    assert wilson_interval(0, 0) == (0.0, 0.0)
    zero_low, zero_high = wilson_interval(0, 100)
    assert zero_low == 0.0
    assert 0.0 < zero_high < 0.1
