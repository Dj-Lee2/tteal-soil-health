"""무상태 계산 라우트 — 호출자가 보낸 행렬만 계산한다.

`/api/v1/research/*`(비공개 관측 자료 제공)와 성격이 다르다. 이 라우트는 서버에 있는 어떤
자료도 읽지 않고, 받은 숫자만 계산해 집계를 돌려준다. 그래서 공개 모드에서도 열어 둔다.

여기 있는 이유는 군집 재표집이다. 시군을 통째로 뽑아 1,000회 다시 적합하는 계산은
브라우저에서 감당하기 어렵고, 그렇다고 행 단위로 재표집하면 안정성을 과대평가한다.

공개 엔드포인트라 CPU 소진 통로가 되지 않게 묶는다: 동시에 도는 계산 수 상한(짧게 기다린 뒤 503),
목록 길이·값 크기 상한, 병렬분석 임계값은 호출자가 보낸 값만 쓴다(서버에서 모의를 돌리지 않음).
"""

import threading
from collections.abc import Iterator
from contextlib import contextmanager

import numpy as np
from fastapi import APIRouter
from pydantic import BaseModel, Field

from soil_health.analysis.mds_compute import (
    MAX_INDICATORS,
    MAX_ROWS,
    RETENTION_RULES,
    ROTATION_RULES,
    SELECTION_RULES,
    MdsComputeError,
    run_cluster_stability,
    run_pca,
    wilson_interval,
)
from soil_health.api.errors import ApiError

router = APIRouter(prefix="/api/v1/compute", tags=["stateless compute"])

# uvicorn 작업자 하나에서 동시에 도는 계산 수. 초과 요청은 슬롯을 최대 8초 기다린다.
MAX_CONCURRENT_COMPUTE = 2
COMPUTE_WAIT_SECONDS = 8.0
_compute_slots = threading.BoundedSemaphore(MAX_CONCURRENT_COMPUTE)


@contextmanager
def _compute_slot() -> Iterator[None]:
    if not _compute_slots.acquire(timeout=COMPUTE_WAIT_SECONDS):
        raise ApiError(
            503,
            "compute_busy",
            "다른 계산이 진행 중입니다. 잠시 뒤 다시 시도하세요.",
            headers={"Retry-After": "3"},
        )
    try:
        yield
    finally:
        _compute_slots.release()


class MdsRequest(BaseModel):
    columns: list[list[float]] = Field(
        ..., max_length=MAX_INDICATORS, description="columns[j][i] = 지표 j의 i번째 관측값"
    )
    cluster_index: list[int] | None = Field(
        default=None, max_length=MAX_ROWS, description="행별 군집 번호(익명 정수)"
    )
    corr: str = Field(default="pearson")
    retention: str = Field(default="kaiser")
    manual_components: int | None = Field(default=None, ge=1, le=64, strict=True)
    selection: str = Field(default="top")
    loading_threshold: float = Field(default=0.5, ge=0.0, le=1.0)
    redundancy_r: float = Field(default=0.7, ge=0.0, le=1.0)
    cumulative_target: float = Field(default=0.8, gt=0.0, le=1.0)
    rotation: str = Field(default="none")
    parallel_thresholds: list[float] | None = Field(
        default=None,
        max_length=MAX_INDICATORS,
        description="병렬분석 95백분위(성분 순). retention이 parallel이면 필수.",
    )
    stability: bool = Field(default=False)
    iterations: int = Field(default=1000, ge=10, le=2000)


class SelectedOut(BaseModel):
    index: int
    component: int
    loading: float


class StabilityOut(BaseModel):
    iterations: int
    completed: int
    cluster_count: int
    largest_cluster: int
    selection_frequency: list[float]
    selection_ci_low: list[float]
    selection_ci_high: list[float]
    jaccard_median: float
    jaccard_p05: float
    retained_median: float
    warnings: list[str]


class MdsResponse(BaseModel):
    eigenvalues: list[float]
    variance_ratio: list[float]
    cumulative: list[float]
    loadings: list[list[float]]
    retained: int
    retention_reason: str
    selected: list[SelectedOut]
    rotation: str = "none"
    stability: StabilityOut | None = None


def _validate_request(payload: MdsRequest) -> None:
    """계산 전에 끝낼 수 있는 검사는 모두 여기서 한다."""
    if payload.corr not in {"pearson", "spearman"}:
        raise ApiError(422, "invalid_corr", "상관 방식은 pearson 또는 spearman이어야 합니다.")
    if payload.retention not in RETENTION_RULES:
        raise ApiError(422, "invalid_retention", "성분 수 결정 방식이 올바르지 않습니다.")
    if payload.retention == "manual" and payload.manual_components is None:
        raise ApiError(422, "manual_components_required", "직접 지정할 주성분 수가 필요합니다.")
    if payload.selection not in SELECTION_RULES:
        raise ApiError(422, "invalid_selection", "선발 규칙이 올바르지 않습니다.")
    if payload.rotation not in ROTATION_RULES:
        raise ApiError(422, "invalid_rotation", "회전 방식이 올바르지 않습니다.")
    if any(len(column) > MAX_ROWS for column in payload.columns):
        raise ApiError(422, "invalid_matrix", f"행은 최대 {MAX_ROWS}개까지 계산합니다.")
    thresholds = payload.parallel_thresholds
    if payload.retention == "parallel" and thresholds is None:
        raise ApiError(422, "parallel_thresholds_required", "병렬분석 임계값을 함께 보내야 합니다.")
    if thresholds is not None and (
        len(thresholds) != len(payload.columns)
        or not all(0.0 < value < 1e6 for value in thresholds)
    ):
        raise ApiError(
            422, "invalid_parallel_thresholds", "병렬분석 임계값이 지표 수와 맞지 않습니다."
        )
    if payload.stability:
        clusters = payload.cluster_index
        if not clusters:
            raise ApiError(
                422, "cluster_index_required", "군집 재표집에는 행별 군집 번호가 필요합니다."
            )
        rows = len(payload.columns[0]) if payload.columns else 0
        if len(clusters) != rows or any(not 0 <= c < MAX_ROWS for c in clusters):
            raise ApiError(
                422, "invalid_cluster_index", "군집 번호는 행마다 0 이상의 정수여야 합니다."
            )


@router.post("/mds", response_model=MdsResponse)
def compute_mds(payload: MdsRequest) -> MdsResponse:
    _validate_request(payload)
    common = {
        "corr_method": payload.corr,
        "retention": payload.retention,
        "manual_components": payload.manual_components,
        "selection": payload.selection,
        "loading_threshold": payload.loading_threshold,
        "redundancy_r": payload.redundancy_r,
        "cumulative_target": payload.cumulative_target,
        "rotation": payload.rotation,
    }
    with _compute_slot():
        try:
            outcome = run_pca(
                payload.columns,
                thresholds=payload.parallel_thresholds,
                **common,  # type: ignore[arg-type]
            )
            stability = None
            if payload.stability and payload.cluster_index:
                raw = run_cluster_stability(
                    payload.columns,
                    payload.cluster_index,
                    iterations=payload.iterations,
                    thresholds=outcome.parallel_thresholds,
                    **common,  # type: ignore[arg-type]
                )
                lows: list[float] = []
                highs: list[float] = []
                for freq in raw.selection_frequency:
                    low, high = wilson_interval(round(freq * raw.completed), raw.completed)
                    lows.append(low)
                    highs.append(high)
                stability = StabilityOut(
                    iterations=raw.iterations,
                    completed=raw.completed,
                    cluster_count=raw.cluster_count,
                    largest_cluster=raw.largest_cluster,
                    selection_frequency=raw.selection_frequency,
                    selection_ci_low=lows,
                    selection_ci_high=highs,
                    jaccard_median=raw.jaccard_median,
                    jaccard_p05=raw.jaccard_p05,
                    retained_median=raw.retained_median,
                    warnings=raw.warnings,
                )
        except MdsComputeError as exc:
            raise ApiError(422, "invalid_matrix", str(exc)) from exc
        except (np.linalg.LinAlgError, FloatingPointError, ValueError, OverflowError) as exc:
            # 수치 계산이 수렴하지 않는 행렬 — 입력 문제로 돌려보낸다(내부 메시지는 싣지 않음).
            raise ApiError(
                422, "invalid_matrix", "이 행렬로는 주성분을 계산할 수 없습니다."
            ) from exc

    return MdsResponse(
        eigenvalues=outcome.eigenvalues,
        variance_ratio=outcome.variance_ratio,
        cumulative=outcome.cumulative,
        loadings=outcome.loadings,
        retained=outcome.retained,
        retention_reason=outcome.retention_reason,
        selected=[
            SelectedOut(index=s.index, component=s.component, loading=s.loading)
            for s in outcome.selected
        ],
        rotation=outcome.rotation,
        stability=stability,
    )
