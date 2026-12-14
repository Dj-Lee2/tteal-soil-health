"""PCA-MDS 계산과 군집 재표집 안정성 — 브라우저가 아니라 서버에서 돈다.

브라우저(`frontend/src/observed/mds-analysis.ts`)와 **같은 절차**를 numpy로 옮긴 것이다.
같은 입력이면 같은 대표지표가 나와야 하며, 그 일치는 `tests/test_mds_compute.py`가 지킨다.

서버로 옮긴 이유는 속도가 아니라 **군집 재표집** 때문이다. 현재 완전사례 814개 포장은 93개 시군에
몰려 있고(최대 82포장), 행을 독립으로 보고 재표집하면 대표지표가 실제보다 안정적으로 보인다.
시군을 통째로 뽑는 재표집은 반복이 많아야 의미가 있어 브라우저에서 돌리기 어렵다.

성분 유지(Kaiser·Kaiser+5%·병렬분석·누적 설명분산·직접), 회전(없음·varimax), 대표 선발
(최대 적재·Andrews·Andrews Σ|r|·Norm 값·적재 임계)은 브라우저와 같은 규칙이다. 병렬분석 임계값은
브라우저가 구해 보낸 값을 그대로 쓰고(없으면 분석 엔진 `horn_parallel_analysis`로 구한다), 재표집
내내 같은 값을 쓴다.

이 모듈은 상태를 갖지 않는다. 호출자가 보낸 행렬만 계산하고 원자료·식별자를 읽지 않는다.
"""

from __future__ import annotations

import math
import time
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Literal

import numpy as np
import numpy.typing as npt
from soil_mds.math import fit_varimax, horn_parallel_analysis

CorrMethod = Literal["pearson", "spearman"]
RetentionRule = Literal["kaiser", "kaiser5", "parallel", "cumulative", "manual"]
SelectionRule = Literal["top", "andrews", "andrews_sum", "norm", "threshold"]
RotationRule = Literal["none", "varimax"]

RETENTION_RULES = frozenset({"kaiser", "kaiser5", "parallel", "cumulative", "manual"})
SELECTION_RULES = frozenset({"top", "andrews", "andrews_sum", "norm", "threshold"})
ROTATION_RULES = frozenset({"none", "varimax"})

MAX_INDICATORS = 64
MAX_ROWS = 20000
MAX_BOOTSTRAP = 2000
MAX_ABS_VALUE = 1e12
PARALLEL_ITERATIONS = 1000
PARALLEL_SEED = 20260817
PARALLEL_PERCENTILE = 0.95
STABILITY_TIME_BUDGET_SECONDS = 20.0
MIN_COMPLETED_STABILITY = 100
_clock = time.monotonic


class MdsComputeError(ValueError):
    """입력이 계약을 벗어났을 때."""


@dataclass(frozen=True)
class SelectedIndicator:
    index: int
    component: int
    loading: float


@dataclass(frozen=True)
class PcaSettings:
    corr_method: CorrMethod = "pearson"
    retention: RetentionRule = "kaiser"
    manual_components: int | None = None
    selection: SelectionRule = "top"
    loading_threshold: float = 0.5
    redundancy_r: float = 0.7
    cumulative_target: float = 0.8
    rotation: RotationRule = "none"


@dataclass(frozen=True)
class PcaOutcome:
    eigenvalues: list[float]
    variance_ratio: list[float]
    cumulative: list[float]
    loadings: list[list[float]]
    retained: int
    retention_reason: str
    selected: list[SelectedIndicator]
    parallel_thresholds: list[float] | None = None
    rotation: str = "none"


@dataclass(frozen=True)
class StabilityOutcome:
    iterations: int
    completed: int
    cluster_count: int
    largest_cluster: int
    selection_frequency: list[float]
    jaccard_median: float
    jaccard_p05: float
    retained_median: float
    warnings: list[str] = field(default_factory=list)


def _as_matrix(columns: Sequence[Sequence[float]]) -> npt.NDArray[np.float64]:
    """columns[j][i] = 지표 j, 행 i. 내부에서는 (행, 지표) 배열로 뒤집어 쓴다."""
    if not columns:
        raise MdsComputeError("지표가 없습니다.")
    if len(columns) > MAX_INDICATORS:
        raise MdsComputeError(f"지표는 최대 {MAX_INDICATORS}개까지 계산합니다.")
    n_rows = len(columns[0])
    if n_rows < 3:
        raise MdsComputeError("행이 3개 미만이면 상관을 구할 수 없습니다.")
    if n_rows > MAX_ROWS:
        raise MdsComputeError(f"행은 최대 {MAX_ROWS}개까지 계산합니다.")
    if any(len(col) != n_rows for col in columns):
        raise MdsComputeError("지표마다 행 수가 다릅니다.")
    matrix = np.asarray(columns, dtype=np.float64).T
    if not np.all(np.isfinite(matrix)):
        raise MdsComputeError("값에 NaN 또는 무한대가 있습니다.")
    # 제곱합이 넘치지 않게 크기를 묶는다(토양 측정값은 이보다 훨씬 작다).
    if float(np.max(np.abs(matrix))) > MAX_ABS_VALUE:
        raise MdsComputeError("값의 크기가 너무 큽니다.")
    return matrix


def _validate_settings(settings: PcaSettings) -> None:
    if settings.corr_method not in {"pearson", "spearman"}:
        raise MdsComputeError("상관 방식은 pearson 또는 spearman이어야 합니다.")
    if settings.retention not in RETENTION_RULES:
        raise MdsComputeError("성분 수 결정 방식이 올바르지 않습니다.")
    if settings.selection not in SELECTION_RULES:
        raise MdsComputeError("선발 규칙이 올바르지 않습니다.")
    if settings.rotation not in ROTATION_RULES:
        raise MdsComputeError("회전 방식이 올바르지 않습니다.")
    if not 0.0 < settings.cumulative_target <= 1.0:
        raise MdsComputeError("누적 설명분산 목표는 0과 1 사이여야 합니다.")


def _rankdata(values: npt.NDArray[np.float64]) -> npt.NDArray[np.float64]:
    """평균 순위(동점은 평균) — Spearman 용."""
    order = np.argsort(values, kind="mergesort")
    sorted_values = values[order]
    # 같은 값 묶음마다 시작·끝 위치를 구해 평균 순위((시작+끝+1)/2, 1부터)를 한 번에 넣는다.
    boundary = np.concatenate(([True], sorted_values[1:] != sorted_values[:-1]))
    group = np.cumsum(boundary) - 1
    starts = np.flatnonzero(boundary)
    ends = np.append(starts[1:], len(values))
    average = (starts + ends + 1) / 2.0
    ranks = np.empty(len(values), dtype=np.float64)
    ranks[order] = average[group]
    return ranks


def correlation_matrix(
    matrix: npt.NDArray[np.float64], method: CorrMethod
) -> npt.NDArray[np.float64]:
    data = matrix
    if method == "spearman":
        data = np.column_stack([_rankdata(matrix[:, j]) for j in range(matrix.shape[1])])
    centered = data - data.mean(axis=0, keepdims=True)
    sd = np.sqrt((centered**2).sum(axis=0))
    # 브라우저(runPca)와 같이 변이가 없는 지표는 받지 않는다 — 재표집에서 생기면 그 회차를 건너뛴다.
    if np.any(sd == 0):
        raise MdsComputeError("변이가 없는 지표가 있습니다.")
    normed = centered / sd
    corr = normed.T @ normed
    np.fill_diagonal(corr, 1.0)
    clipped: npt.NDArray[np.float64] = np.clip(corr, -1.0, 1.0)
    return clipped


def parallel_thresholds(rows: int, indicators: int) -> list[float]:
    """Horn 병렬분석 95백분위(분석 엔진과 같은 반복 수·seed)."""
    return [
        float(v)
        for v in horn_parallel_analysis(
            rows,
            indicators,
            iterations=PARALLEL_ITERATIONS,
            seed=PARALLEL_SEED,
            percentile=PARALLEL_PERCENTILE,
        )
    ]


def _decide_retention(
    eigenvalues: npt.NDArray[np.float64],
    variance_ratio: npt.NDArray[np.float64],
    cumulative: npt.NDArray[np.float64],
    settings: PcaSettings,
    thresholds: Sequence[float] | None,
) -> tuple[int, str]:
    """명시적 시나리오를 우선하고, 기본은 Kaiser λ>1을 사용한다."""
    p = len(eigenvalues)
    if settings.retention == "manual":
        manual = settings.manual_components
        if manual is None or isinstance(manual, bool) or not 1 <= manual <= p:
            raise MdsComputeError(f"직접 지정 성분 수는 1~{p} 사이의 정수여야 합니다.")
        return manual, f"직접 지정 ({manual}개)"
    if settings.retention == "cumulative":
        target = settings.cumulative_target
        hits = np.flatnonzero(cumulative >= target - 1e-12)
        count = int(hits[0]) + 1 if hits.size else p
        return count, f"누적 설명분산 {round(target * 100)}% ({count}개)"
    if settings.retention == "parallel":
        if thresholds is None or len(thresholds) != p:
            raise MdsComputeError("병렬분석 임계값이 지표 수와 맞지 않습니다.")
        count = 0
        while count < p and eigenvalues[count] > thresholds[count]:
            count += 1
        if count == 0:
            return 1, "병렬분석 95% (넘는 성분 없음 — PC1만 표시)"
        return count, f"병렬분석 95% ({count}개)"
    if settings.retention == "kaiser5":
        count = 0
        while count < p and eigenvalues[count] > 1.0 and variance_ratio[count] >= 0.05:
            count += 1
        count = max(1, count)
        return count, f"Kaiser λ>1·설명 5% 이상 ({count}개)"
    count = int(max(1, int(np.count_nonzero(eigenvalues > 1.0))))
    return count, f"Kaiser λ>1 ({count}개)"


def _select_for_component(
    k: int,
    loadings: npt.NDArray[np.float64],
    corr: npt.NDArray[np.float64],
    taken: set[int],
    settings: PcaSettings,
) -> list[SelectedIndicator]:
    abs_load = np.abs(loadings[:, k])
    out: list[SelectedIndicator] = []
    rule = settings.selection

    if rule == "threshold":
        for j in range(loadings.shape[0]):
            if j not in taken and abs_load[j] >= settings.loading_threshold:
                out.append(SelectedIndicator(j, k, float(loadings[j, k])))
        return out

    peak = float(abs_load.max()) if abs_load.size else 0.0
    if peak == 0.0:
        return out

    if rule == "top":
        best = -1
        for j in range(loadings.shape[0]):
            if j in taken:
                continue
            if best < 0 or abs_load[j] > abs_load[best]:
                best = j
        if best >= 0:
            out.append(SelectedIndicator(best, k, float(loadings[best, k])))
        return out

    # Andrews(SMAF): 이 성분에서 최대 적재의 90% 안에 드는 지표를 '높게 실린' 것으로 보고,
    # 그중 이미 남긴 것과 상관이 낮은 지표만 추가로 남긴다.
    # 'andrews_sum'은 후보를 상관합 순으로 본다.
    pool = [j for j in range(loadings.shape[0]) if abs_load[j] >= 0.9 * peak and j not in taken]
    if rule == "andrews_sum":
        sum_r = {j: sum(abs(float(corr[j, m])) for m in pool if m != j) for j in pool}
        pool.sort(key=lambda j: (-sum_r[j], -float(abs_load[j]), j))
    else:
        pool.sort(key=lambda j: (-float(abs_load[j]), j))
    kept: list[int] = []
    for j in pool:
        if any(abs(float(corr[j, m])) >= settings.redundancy_r for m in kept):
            continue
        kept.append(j)
    for j in kept:
        out.append(SelectedIndicator(j, k, float(loadings[j, k])))
    return out


def _select_by_norm(
    loadings: npt.NDArray[np.float64],
    corr: npt.NDArray[np.float64],
    norms: npt.NDArray[np.float64],
    settings: PcaSettings,
) -> list[SelectedIndicator]:
    """Norm 값 선발(Yemefack et al. 2006) — 브라우저 `selectByNorm`과 같은 규칙."""
    retained = loadings.shape[1]
    groups: list[list[int]] = [[] for _ in range(retained)]
    for j in range(loadings.shape[0]):
        row = np.abs(loadings[j, :])
        best = int(np.argmax(row))
        if row[best] > 0.0 and row[best] >= settings.loading_threshold:
            groups[best].append(j)
    out: list[SelectedIndicator] = []
    for k, group in enumerate(groups):
        if not group:
            continue
        max_norm = max(float(norms[j]) for j in group)
        candidates = sorted(
            (j for j in group if norms[j] >= 0.9 * max_norm), key=lambda j: (-float(norms[j]), j)
        )
        kept: list[int] = []
        for j in candidates:
            if any(abs(float(corr[j, m])) >= settings.redundancy_r for m in kept):
                continue
            kept.append(j)
        out.extend(SelectedIndicator(j, k, float(loadings[j, k])) for j in kept)
    return out


def run_pca(
    columns: Sequence[Sequence[float]],
    *,
    corr_method: CorrMethod = "pearson",
    retention: RetentionRule = "kaiser",
    manual_components: int | None = None,
    selection: SelectionRule = "top",
    loading_threshold: float = 0.5,
    redundancy_r: float = 0.7,
    cumulative_target: float = 0.8,
    rotation: RotationRule = "none",
    thresholds: Sequence[float] | None = None,
) -> PcaOutcome:
    matrix = _as_matrix(columns)
    settings = PcaSettings(
        corr_method=corr_method,
        retention=retention,
        manual_components=manual_components,
        selection=selection,
        loading_threshold=loading_threshold,
        redundancy_r=redundancy_r,
        cumulative_target=cumulative_target,
        rotation=rotation,
    )
    _validate_settings(settings)
    if settings.retention == "parallel" and thresholds is None:
        thresholds = parallel_thresholds(matrix.shape[0], matrix.shape[1])
    return _run_pca_matrix(matrix, settings, thresholds)


def _run_pca_matrix(
    matrix: npt.NDArray[np.float64],
    settings: PcaSettings,
    thresholds: Sequence[float] | None,
) -> PcaOutcome:
    corr = correlation_matrix(matrix, settings.corr_method)
    raw_values, raw_vectors = np.linalg.eigh(corr)
    order = np.argsort(raw_values)[::-1]  # eigh 는 오름차순 — 큰 성분부터로 뒤집는다
    values = raw_values[order]
    vectors = raw_vectors[:, order]

    positive = np.clip(values, 0.0, None)
    total = float(positive.sum()) or float(corr.shape[0])
    variance_ratio = positive / total
    cumulative = np.cumsum(variance_ratio)
    loadings = vectors * np.sqrt(positive)[np.newaxis, :]

    retained, reason = _decide_retention(values, variance_ratio, cumulative, settings, thresholds)
    unrotated = loadings[:, :retained]
    rotate = settings.rotation == "varimax" and retained >= 2
    component_loadings = fit_varimax(unrotated).loadings if rotate else unrotated
    norms = np.sqrt(np.sum(unrotated**2, axis=1))

    if settings.selection == "norm":
        selected = _select_by_norm(component_loadings, corr, norms, settings)
    else:
        taken: set[int] = set()
        selected = []
        for k in range(retained):
            for item in _select_for_component(k, component_loadings, corr, taken, settings):
                taken.add(item.index)
                selected.append(item)

    return PcaOutcome(
        eigenvalues=[float(v) for v in values],
        variance_ratio=[float(v) for v in variance_ratio],
        cumulative=[float(v) for v in cumulative],
        loadings=[[float(v) for v in row] for row in loadings],
        retained=retained,
        retention_reason=reason,
        selected=selected,
        parallel_thresholds=[float(v) for v in thresholds]
        if settings.retention == "parallel" and thresholds
        else None,
        rotation="varimax" if rotate else "none",
    )


def run_cluster_stability(
    columns: Sequence[Sequence[float]],
    cluster_index: Sequence[int],
    *,
    iterations: int = 1000,
    seed: int = 20260817,
    corr_method: CorrMethod = "pearson",
    retention: RetentionRule = "kaiser",
    manual_components: int | None = None,
    selection: SelectionRule = "top",
    loading_threshold: float = 0.5,
    redundancy_r: float = 0.7,
    cumulative_target: float = 0.8,
    rotation: RotationRule = "none",
    thresholds: Sequence[float] | None = None,
) -> StabilityOutcome:
    """시군(군집)을 통째로 복원추출해 전 과정을 다시 돌린다.

    행 단위 재표집은 같은 시군 포장들을 서로 독립인 양 다루어 선발이 실제보다 안정적으로
    보이게 한다. 여기서는 군집을 뽑고 그 안의 행을 전부 가져온다. 병렬분석 임계값은 전체 자료로
    정한 값을 재표집 내내 다시 쓴다(행 수가 반복마다 조금씩 달라도 같은 기준으로 비교).
    """
    deadline = _clock() + STABILITY_TIME_BUDGET_SECONDS
    matrix = _as_matrix(columns)
    clusters = np.asarray(cluster_index, dtype=np.int64)
    if clusters.shape[0] != matrix.shape[0]:
        raise MdsComputeError("군집 인덱스 길이가 행 수와 다릅니다.")
    if not 10 <= iterations <= MAX_BOOTSTRAP:
        raise MdsComputeError(f"반복은 10~{MAX_BOOTSTRAP}회 사이여야 합니다.")
    settings = PcaSettings(
        corr_method=corr_method,
        retention=retention,
        manual_components=manual_components,
        selection=selection,
        loading_threshold=loading_threshold,
        redundancy_r=redundancy_r,
        cumulative_target=cumulative_target,
        rotation=rotation,
    )
    _validate_settings(settings)
    if settings.retention == "parallel" and thresholds is None:
        thresholds = parallel_thresholds(matrix.shape[0], matrix.shape[1])

    unique = np.unique(clusters)
    members = [np.flatnonzero(clusters == c) for c in unique]
    n_indicators = matrix.shape[1]

    reference = _run_pca_matrix(matrix, settings, thresholds)
    reference_ids = {item.index for item in reference.selected}

    rng = np.random.default_rng(seed)
    hits = np.zeros(n_indicators, dtype=np.int64)
    jaccards: list[float] = []
    retained_counts: list[int] = []
    completed = 0
    warnings: list[str] = []
    exhausted = False

    for _ in range(iterations):
        if _clock() >= deadline:
            exhausted = True
            break
        picked = rng.integers(0, len(members), size=len(members))
        rows = np.concatenate([members[p] for p in picked])
        sample = matrix[rows, :]
        try:
            outcome = _run_pca_matrix(sample, settings, thresholds)
        except (MdsComputeError, np.linalg.LinAlgError, FloatingPointError, ValueError):
            continue
        completed += 1
        ids = {item.index for item in outcome.selected}
        for j in ids:
            hits[j] += 1
        retained_counts.append(outcome.retained)
        union = len(reference_ids | ids)
        jaccards.append(len(reference_ids & ids) / union if union else 0.0)

    if exhausted and completed < MIN_COMPLETED_STABILITY:
        raise MdsComputeError("자료가 커서 시간 안에 계산하지 못했습니다.")
    if completed == 0:
        raise MdsComputeError("재표집이 한 번도 성공하지 못했습니다.")
    if exhausted:
        warnings.append(
            f"계산 시간 한도에 도달해 재표집 {completed}/{iterations}회만 완료했습니다."
        )
    elif completed < iterations:
        warnings.append(f"재표집 {iterations - completed}회는 계산에 실패해 제외했습니다.")

    jaccard_array = np.asarray(jaccards, dtype=np.float64)
    sizes = [len(m) for m in members]
    return StabilityOutcome(
        iterations=iterations,
        completed=completed,
        cluster_count=len(unique),
        largest_cluster=max(sizes) if sizes else 0,
        selection_frequency=[float(h) / completed for h in hits],
        jaccard_median=float(np.median(jaccard_array)),
        jaccard_p05=float(np.percentile(jaccard_array, 5)),
        retained_median=float(np.median(np.asarray(retained_counts, dtype=np.float64))),
        warnings=warnings,
    )


def wilson_interval(successes: int, trials: int, z: float = 1.96) -> tuple[float, float]:
    """선택 빈도의 구간 — 0/1 근처에서도 무너지지 않는 Wilson 구간을 쓴다."""
    if trials <= 0:
        return (0.0, 0.0)
    phat = successes / trials
    denom = 1.0 + z * z / trials
    center = (phat + z * z / (2 * trials)) / denom
    margin = z * math.sqrt(phat * (1 - phat) / trials + z * z / (4 * trials * trials)) / denom
    return (max(0.0, center - margin), min(1.0, center + margin))
