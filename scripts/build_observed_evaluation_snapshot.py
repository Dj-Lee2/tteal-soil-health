#!/usr/bin/env python3
"""Build the strict aggregate-only evaluation-design framework.

The evaluation framework is a *design registry*: it records the reference PDF's
candidate methods, their scientific standing, the 22->21 indicator lineage, the
development gates, and literature-sourced scoring candidates (all pending expert
review). It carries no computed indicator scores, weights, grades, or SHI values.
It is cross-linked to the already-built observed snapshot (same source workbook
hash, same 21-indicator dictionary) and written only into the git-ignored private
tree.

The public artifact ``frontend/public/model-design-framework-v0.1.json`` is a
verbatim copy of this output; only ``generated_at_utc`` and
``base_snapshot.source_sha256`` derive from the private snapshot. Editing the
static tables below without syncing the public copy (or vice versa) fails
``backend/tests/unit/test_framework_artifact_parity.py``. Procedure:
``docs/specs/observed-evaluation-framework-v0.1.md`` §3-1.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend" / "src"))

from soil_health.api.schemas.observed_evaluation import (  # noqa: E402
    ObservedEvaluationFramework,
    indicator_dictionary_sha256,
)
from soil_health.api.schemas.observed_research import (  # noqa: E402
    OBSERVED_INDICATOR_CATALOG,
)
from scripts.build_evidence_library import UPLAND_RAW_UNITS  # noqa: E402

PRIVATE_ROOT = Path(
    os.environ.get("SOIL_HEALTH_PRIVATE_ROOT", ROOT / "storage" / "research-data")
).resolve()
DEFAULT_ANALYSIS = PRIVATE_ROOT / "analysis-v0.1"
DEFAULT_SNAPSHOT = DEFAULT_ANALYSIS / "site_snapshot_v0_1.json"
DEFAULT_OUTPUT = DEFAULT_ANALYSIS / "evaluation_framework_v0_1.json"

REDUNDANCY_LABEL = "공극률"
CONTEXT_LABEL = "토성"

METHODS: list[dict[str, Any]] = [
    {
        "method_id": "pca_mds",
        "name": "PCA-MDS",
        "family": "mds_selection",
        "status": "exploratory_only",
        "summary": "전체 지표 상관행렬 PCA로 대표지표 후보를 탐색합니다.",
        "formula_reference": "기본 병렬분석 95% 성분 유지·성분마다 최대 |적재량| 지표 1개(설정으로 Kaiser·Andrews 등 비교)",
        "provenance": "참고 PDF 단계2 · 현재 파일럿 구현",
        "caveats": [
            "적재량·공통성은 토양 기능상 중요도가 아니라 표본 공분산 구조입니다.",
            "변환·극단값·지역 구성에 민감하므로 안정성 민감도가 필요합니다.",
        ],
    },
    {
        "method_id": "eo_mds",
        "name": "EO-MDS (전문가·문헌)",
        "family": "mds_selection",
        "status": "insufficient_evidence",
        "summary": "문헌·전문가 판단으로 대표지표를 선정합니다.",
        "formula_reference": None,
        "provenance": "참고 PDF 단계2",
        "caveats": ["전문가 목록을 절대 기준으로 취급하지 않고 이해상충과 합의 과정을 기록해야 합니다."],
    },
    {
        "method_id": "rmds_pca",
        "name": "RMDS-PCA (영역별)",
        "family": "mds_selection",
        "status": "insufficient_evidence",
        "summary": "물리·화학·생물 영역별 층화 PCA로 선발합니다.",
        "formula_reference": None,
        "provenance": "참고 PDF 단계2",
        "caveats": ["영역 간 중복이 이중으로 가중될 위험을 사전에 통제해야 합니다."],
    },
    {
        "method_id": "network_mds",
        "name": "네트워크 중심성",
        "family": "mds_selection",
        "status": "insufficient_evidence",
        "summary": "지표 간 상관 네트워크에서 중심성이 높은 지표를 선발합니다.",
        "formula_reference": None,
        "provenance": "참고 PDF 단계2",
        "caveats": ["중심성이 높다는 것은 다른 지표와의 상관 연결이 많다는 뜻이며, 기능적 중요도를 뜻하지 않습니다."],
    },
    {
        "method_id": "texture_bulk_density",
        "name": "토성별 용적밀도 기준",
        "family": "scoring",
        "status": "available",
        "summary": "밭 표토(0–15cm)는 토성별 USDA NRCS 이상적 상한 이하 만점·뿌리 생장 제한값 이상 선형 0점, 관측 기준은 CASH 조·중·세립질 묶음별 분포. 논 표토는 CASH 토성 묶음별 관측 분포가 기본이며, NRCS는 밭작물 기준이므로 선택 시 논 적용에 주의합니다.",
        "formula_reference": "선형: T에서 1, Z에서 0; 비선형·CND·AICc 문헌: T 이하 1, 초과 exp[−½((x−T)/(|T−Z|/2))²]",
        "provenance": "USDA NRCS Soil Quality Indicators: Bulk Density (2022); Moebius-Clune et al. CASH 3판 (2016)",
        "caveats": ["토성이 없거나 식토 점토 45% 구분 불가 시 전체 관측 분포 대체.", "묶음 n<30이면 전체 분포 대체. 논 NRCS는 일반 작물 뿌리 생장 기준이며 논 표토용 문헌 기준이 아닙니다."],
    },
    {
        "method_id": "linear_score",
        "name": "선형 점수식",
        "family": "scoring",
        "status": "available",
        "summary": "상향·하향·최적범위형 선형 점수식이며, 단위와 경계값을 지표별로 명시해야 합니다.",
        "formula_reference": "상향 S=(x-a)/(b-a)·척도, 범위 밖 절단",
        "provenance": "통계 검토 · analysis_engine.evaluation.scoring",
        "caveats": ["출력 척도(0~1 또는 0~100)와 범위 밖 값의 절단 규칙을 명세해야 합니다."],
    },
    {
        "method_id": "cnd_score",
        "name": "CND (누적정규분포)",
        "family": "scoring",
        "status": "insufficient_evidence",
        "summary": "관측 분포 기준의 평균 μ·표본표준편차 σ로 누적정규분포를 계산해 상대점수를 만듭니다.",
        "formula_reference": "상향 Φ((x−μ)/σ), 하향 1−Φ((x−μ)/σ)",
        "provenance": "참고 PDF 단계3",
        "caveats": [
            "현재 표본에서 추정하면 상대 순위일 뿐 절대 건강기준이 아닙니다.",
            "독립 기준분포 고정과 버전 관리 전에는 시기·지역 비교에 쓰지 않습니다.",
            "문헌 기준 상향·하향 지표는 함수와 무관하게 만점 기준 이상(하향은 이하) 만점이며, 부족한 쪽만 가우시안 감쇠합니다.",
        ],
    },
    {
        "method_id": "nonlinear_curve_family",
        "name": "비선형 점수함수군",
        "family": "scoring",
        "status": "insufficient_evidence",
        "summary": "비선형 시그모이드(관측 분포 기준 x₀=기준 자료 중앙값)와 지표별 AICc 자동선발을 비교합니다.",
        "formula_reference": "상향 s=1/(1+(x/x₀)^−2.5), 하향은 지수 +2.5",
        "provenance": "참고 PDF 단계3",
        "caveats": [
            "반응변수·우도·독립 표본 수를 정의하기 전 AICc 비교는 정당화되지 않습니다.",
            "같은 자료에서 15종을 고르면 선택편향·과적합 위험이 큽니다.",
            "문헌 기준 상향·하향 지표는 만점 기준 이상(하향은 이하) 만점, 부족한 쪽만 가우시안 감쇠하며 AICc 적합은 점수에 쓰지 않습니다.",
        ],
    },
    {
        "method_id": "equal_weight",
        "name": "등가 가중",
        "family": "weighting",
        "status": "available",
        "summary": "모든 지표에 동일 가중을 주는 투명한 기본 방법입니다.",
        "formula_reference": "w_i = 1/n",
        "provenance": "통계 검토 · analysis_engine.evaluation.weighting",
        "caveats": ["반드시 비교해야 하는 기준 가중입니다."],
    },
    {
        "method_id": "domain_equal_weight",
        "name": "영역 등가 가중",
        "family": "weighting",
        "status": "available",
        "summary": "영역별 동일 가중 후 영역 내 분배로 이중 가중을 보정합니다.",
        "formula_reference": "effective_i = w_domain · (within_i / Σ within)",
        "provenance": "통계 검토 · analysis_engine.evaluation.weighting",
        "caveats": ["영역별 지표 수 차이로 생기는 이중 가중을 드러냅니다."],
    },
    {
        "method_id": "commonality_weight",
        "name": "PCA 공통성 가중",
        "family": "weighting",
        "status": "exploratory_only",
        "summary": "PCA 공통성 비율로 가중합니다.",
        "formula_reference": None,
        "provenance": "참고 PDF 단계4",
        "caveats": ["표본 공분산 구조이며 토양 기능상 중요도가 아니므로 민감도 분석 옵션으로만 씁니다."],
    },
    {
        "method_id": "variance_explained_weight",
        "name": "설명분산 가중",
        "family": "weighting",
        "status": "exploratory_only",
        "summary": "주성분 설명분산 비율로 가중합니다.",
        "formula_reference": None,
        "provenance": "참고 PDF 단계4",
        "caveats": ["MDS에 PCA를 쓰고 다시 PCA 가중을 주면 표본구조를 이중 사용합니다."],
    },
    {
        "method_id": "repca_weight",
        "name": "PCA 가중",
        "family": "weighting",
        "status": "exploratory_only",
        "summary": "선발된 지표만 재PCA(Pearson 상관·고유값>1·무회전)해 최대 |적재량| 성분에 배정하고 설명분산으로 가중합니다.",
        "formula_reference": "w_i = λ_c(i) / Σ_j λ_c(j)",
        "provenance": "Andrews et al. (2002) · docs/domain/scoring-references-v0.1.md ⑦",
        "caveats": ["선발 PCA의 분산비율 가중과 다른 계산이며, 토양 기능상 중요도를 뜻하지 않습니다."],
    },
    {
        "method_id": "entropy_weight",
        "name": "엔트로피 가중",
        "family": "weighting",
        "status": "exploratory_only",
        "summary": "지표 점수의 포장 간 정보량(1 - 정규화 Shannon 엔트로피)에 비례해 가중합니다.",
        "formula_reference": "p_ij = s_ij/Σ_i s_ij, e_j = -Σ_i p_ij ln p_ij / ln n, w_j ∝ 1 - e_j",
        "provenance": "Shannon 엔트로피 가중 · 토양질 지수 문헌의 객관 가중",
        "caveats": [
            "같은 자료의 점수 분포에서 도출되는 가중치이므로 토양 기능상 중요도를 뜻하지 않습니다.",
            "점수 기준·곡선을 바꾸면 가중도 함께 바뀝니다.",
        ],
    },
    {
        "method_id": "critic_weight",
        "name": "CRITIC 가중",
        "family": "weighting",
        "status": "exploratory_only",
        "summary": (
            "점수 표준편차와 다른 지표와의 상관 대비(Σ(1 - r))를 곱한 "
            "정보량에 비례해 가중합니다."
        ),
        "formula_reference": "C_j = sd_j · Σ_k (1 - r_jk), w_j = C_j / Σ C",
        "provenance": "Diakoulaki, Mavrotas & Papayannakis (1995) Comput. Oper. Res. 22:763",
        "caveats": [
            "같은 자료의 표본 구조에서 도출되는 가중치이므로 토양 기능상 중요도를 뜻하지 않습니다.",
            "MDS로 이미 중복을 줄였다면 상관 대비 항의 차이가 작아집니다.",
        ],
    },
    {
        "method_id": "additive_index",
        "name": "단순가법",
        "family": "integration",
        "status": "available",
        "summary": "가중 평균으로 통합하는 해석 가능한 기본 방법입니다.",
        "formula_reference": "SHI = Σ w_i·s_i / Σ w_i",
        "provenance": "통계 검토 · analysis_engine.evaluation.integration",
        "caveats": ["지표 순서에 불변이며 경계가 명확합니다. 지표 구성·개수가 다르면 값이 달라지므로 구성이 다른 체계의 점수를 직접 비교하지 않습니다."],
    },
    {
        "method_id": "nemerow_index",
        "name": "Nemerow",
        "family": "integration",
        "status": "insufficient_evidence",
        "summary": "평균과 최저점수를 결합해 제한요인을 강조합니다.",
        "formula_reference": "√((s̄²+s_min²)/2)×(n−1)/n×100 (n=1이면 계수 1)",
        "provenance": "참고 PDF 단계4",
        "caveats": [
            "최저점수 하나와 측정오차에 민감합니다. 0점 지표가 있어도 평균 항이 남아 통합 점수가 곧바로 0점이 되지는 않습니다.",
            "(n−1)/n 항 때문에 지표 수에 따라 만점 척도가 달라집니다.",
        ],
    },
    {
        "method_id": "area_index",
        "name": "면적법(SHI-Area)",
        "family": "integration",
        "status": "exploratory_only",
        "summary": "모든 지표 배열의 평균 면적을 만점 면적으로 나눠 통합합니다(지표 순서와 무관).",
        "formula_reference": "((ΣS)²−ΣS²)/(n(n−1))×100 (n=1이면 S₁²×100)",
        "provenance": "참고 PDF 단계4 · 2026-11-13 순서 불변 평균 면적",
        "caveats": [
            "쌍별 점수의 곱을 평균하므로 낮은 점수와 지표 수의 영향을 받습니다.",
            "타당화 전에는 민감도 비교용으로만 씁니다.",
        ],
    },
    {
        "method_id": "sensitivity_index_si",
        "name": "권역 SI (max/min)",
        "family": "comparison_diagnostic",
        "status": "exploratory_only",
        "summary": "권역 간 최대/최소 SHI 평균의 비를 진단값으로 봅니다.",
        "formula_reference": "SI = max_region / min_region",
        "provenance": "참고 PDF 단계5",
        "caveats": [
            "최솟값이 0에 가까우면 비가 정의되지 않거나 발산합니다.",
            "큰 값이 토성·기후·실험실·표본설계에 의한 교란일 수 있어 최적 방법 선정 기준에서 제외합니다.",
        ],
    },
    {
        "method_id": "mds_vs_tds_r2",
        "name": "MDS-vs-TDS R²",
        "family": "comparison_diagnostic",
        "status": "exploratory_only",
        "summary": "MDS 지수를 전체지표 지수에 회귀한 설명력입니다.",
        "formula_reference": None,
        "provenance": "참고 PDF 단계5",
        "caveats": ["MDS가 TDS에서 파생되면 내부 축약 충실도이지 외부 타당도가 아닙니다."],
    },
    {
        "method_id": "grouped_nested_cv",
        "name": "그룹 중첩 교차검증(grouped nested CV)",
        "family": "validation",
        "status": "insufficient_evidence",
        "summary": "농가·포장·지역을 보존한 중첩 교차검증입니다.",
        "formula_reference": None,
        "provenance": "게이트 문서 Gate 10",
        "caveats": ["방법 선택은 내부 폴드에서만, 성능은 외부 폴드에서만 추정합니다."],
    },
    {
        "method_id": "cluster_bootstrap",
        "name": "군집 부트스트랩",
        "family": "validation",
        "status": "insufficient_evidence",
        "summary": "최상위 독립 단위에서 재표집해 불확실성을 전파합니다.",
        "formula_reference": None,
        "provenance": "게이트 문서 Gate 11",
        "caveats": ["제공 자료는 시군 단위 군집 부트스트랩 1,000회로 선발 안정성을 탐색하지만, 독립 타당도 검증과는 구분합니다."],
    },
    {
        "method_id": "external_validation",
        "name": "독립 외부검증",
        "family": "validation",
        "status": "blocked",
        "summary": "독립 시기·지역·실험실·조사사업 자료로 검증합니다.",
        "formula_reference": None,
        "provenance": "게이트 문서 Gate 11~12",
        "caveats": ["독립 준거가 없으면 '외부 검증 완료' 표시와 확정 점수 공개를 하지 않습니다."],
    },
]

STAGE_GATES: list[dict[str, Any]] = [
    {
        "stage_id": "candidate_indicators",
        "order": 1,
        "label": "후보 지표 계보",
        "status": "CONDITIONAL",
        "summary": "22개 후보의 데이터 사전·QC와 22→21 계보 문서화는 진행 가능합니다.",
        "unlock_requirements": [
            "22개 지표의 정의·단위·분석법·검출한계 사전 확정",
            "용적밀도-공극률 등 파생·근접중복 검토 기록",
            "토성을 점수 후보에서 제외하되 층화·해석 맥락으로 보존",
        ],
    },
    {
        "stage_id": "representative_selection",
        "order": 2,
        "label": "대표지표 선발",
        "status": "CONDITIONAL",
        "summary": "PCA-MDS·EO-MDS·영역별 선발·상관 네트워크·네트워크 중심성을 탐색하고 안정성과 지역 민감도를 검토합니다. 확정 선발법은 아닙니다.",
        "unlock_requirements": [
            "변환·성분 유지·회전·중복 제거 규칙 사전 고정",
            "제공 자료 시군 단위 군집 부트스트랩 1,000회 선발 빈도·Jaccard·영역 안정성 보고(내 자료는 포장 단위)",
            "EO·RMDS·네트워크의 별도 절차서(protocol)·안정성 결과 확보 후 확정 평가법 여부 검토",
        ],
    },
    {
        "stage_id": "indicator_scoring",
        "order": 3,
        "label": "지표 점수화",
        "status": "BLOCKED",
        "summary": "지표별 방향·기준값·점수식이 승인되기 전에는 확정 점수를 산출하지 않으며, 도구의 점수는 비교용 탐색값입니다.",
        "unlock_requirements": [
            "지표별 상향·하향·최적범위형 방향과 농학적 근거 승인",
            "기준 출처·측정법 호환성·적용 모집단 확정",
            "함수별 단조성·범위·경계의 기준값 대조·성질 기반 시험 통과",
        ],
    },
    {
        "stage_id": "weighting_integration",
        "order": 4,
        "label": "가중치·지수 통합",
        "status": "BLOCKED",
        "summary": "등가 가중·단순가법을 기본 방법으로 두고 다른 방법을 비교하며, 확정 지수는 산출하지 않습니다.",
        "unlock_requirements": [
            "지표·영역 가중 분리와 최종 유효가중치 재현",
            "Nemerow의 n·최저점수 민감도, 면적법의 지표 수·낮은 점수 민감도 검증",
            "부분 결측 재정규화의 최소 완전성 규칙 고정",
        ],
    },
    {
        "stage_id": "model_validation",
        "order": 5,
        "label": "모형 비교·검증",
        "status": "BLOCKED",
        "summary": "그룹 중첩 교차검증과 독립 외부 검증 전에는 검증 완료를 표시하지 않습니다.",
        "unlock_requirements": [
            "그룹 중첩 교차검증의 내부 폴드에서 방법 선택, 외부 폴드에서 성능 추정",
            "독립 외부 준거로 보정(calibration)·전이성·불확실성 평가",
            "SI·TDS R²는 진단값으로만 표시",
        ],
    },
]

SCIENTIFIC_BOUNDARIES = [
    "참고 PDF를 확정 평가모형이 아니라 후보 설계안으로 취급합니다.",
    "선형 점수식의 0~1/0~100 출력 척도와 범위 밖 값의 절단 규칙을 명세합니다.",
    "CND가 표본분포 기반이면 상대 순위이며 절대 건강기준이 아닙니다.",
    "다수 함수를 같은 자료에서 AICc로 고르면 선택편향·과적합 위험이 큽니다.",
    "공통성·설명분산 가중은 표본 공분산 구조이며 토양 기능상 중요도가 아닙니다.",
    "Nemerow는 최저점수·측정오차에 민감해 단독 주지수로 쓰지 않습니다.",
    "면적법은 모든 배열의 평균 면적을 쓰므로 지표 순서와 무관하지만 주 통합법이 아닌 탐색용 비교값입니다.",
    "권역 SI가 크다는 사실은 판별력일 수도, 토양통·기후·실험실 교란일 수도 있습니다.",
    "MDS가 TDS에서 파생되면 그 R²는 내부 요약 충실도이지 외부 타당도가 아닙니다.",
    "동일 자료로 후보를 고르고 같은 자료로 최종 우수성을 평가하지 않습니다.",
    "외부 준거·독립 검증 전에는 점수·등급·관리 권고를 공개하지 않습니다.",
    "관측자료의 지역·관리체계 연관을 인과효과로 표현하지 않습니다.",
]

UNSUPPORTED_USES = [
    "개별 관리행위의 인과효과 판정",
    "미관측 지역의 자동 처방",
    "다른 분석법·단위로 측정한 값의 직접 비교",
    "외부검증 전 전국·모든 토양·모든 작물로의 일반화",
]


# indicator_id: (direction, curve, low, high, unit, basis, citation, note)
# 전부 pending_expert_review. 값은 문헌 후보이며 확정 아님. docs/domain/scoring-references-v0.1.md 참조.
_NAAS = "RDA(2022) 작물별 비료사용처방(5차 개정본)"
_RDA = "흙토람(RDA 토양환경정보시스템)"
_SMAF = "SMAF(Andrews et al. 2004, SSSAJ 68:1945)"
SCORING_CANDIDATES: dict[str, tuple[Any, ...]] = {
    "ph": ("optimum_range", "optimum", 6.0, 7.0, "(1:5)", "rda_naas_standard", f"{_NAAS} · {_SMAF}", "출처별 6.0–6.5/6.5–7.0 편차"),
    "ec": ("less_is_better", "less", None, 2.0, "dS/m", "rda_naas_standard", _RDA, "흙토람 적정 2.0 이하 — 이하 만점, 넘으면 감점"),
    "organic_matter": ("more_is_better", "more", 20.0, 30.0, "g/kg", "rda_naas_standard", _RDA, "흙토람 적정범위 — 하한 20 이상 만점, 30 초과 감점 없음"),
    "available_phosphorus": ("optimum_range", "optimum", 300.0, 550.0, "mg/kg", "rda_naas_standard", "농촌진흥청 밭 적정범위(300–550 mg/kg)", "과잉은 환경 부담"),
    "total_nitrogen": ("more_is_better", "more", None, None, None, "literature", f"{_SMAF}·문헌", "유기물과 연동, 절대 기준값 미정"),
    "cation_exchange_capacity": ("more_is_better", "more", 10.0, 15.0, "cmolc/kg", "rda_naas_standard", _RDA, "흙토람 적정범위 하한 10 이상 만점, 15 초과 감점 없음(완충능)"),
    "exchangeable_k": ("optimum_range", "optimum", 0.5, 0.8, "cmolc/kg", "rda_naas_standard", _NAAS, "출처별 0.45–0.55 편차"),
    "exchangeable_ca": ("optimum_range", "optimum", 5.0, 6.0, "cmolc/kg", "rda_naas_standard", _RDA, "흙토람 밭 적정범위"),
    "exchangeable_mg": ("optimum_range", "optimum", 1.5, 2.0, "cmolc/kg", "rda_naas_standard", _RDA, "흙토람 밭 적정범위"),
    "exchangeable_na": ("less_is_better", "less", None, None, None, "smaf", f"{_SMAF}·문헌", "나트륨성 상한, 밭 표준 없음"),
    "bulk_density": ("less_is_better", "less", None, None, "Mg/m³", "literature", "USDA NRCS (2022); CASH (Moebius-Clune et al., 2016)", "토성별 T/Z는 ⑫ 표 참조; 단일 공통 임계 없음"),
    "water_stable_aggregates": ("more_is_better", "more", None, None, None, "smaf", _SMAF, "절대 기준값 미정"),
    "water_holding_capacity": ("more_is_better", "more", None, None, None, "smaf", _SMAF, "절대 기준값 미정"),
    "soil_hardness": ("less_is_better", "less", 20.4, 25.5, "kg/cm²", "literature", "문헌(관입저항 임계)", "문헌 2–2.5 MPa ≈ 20.4–25.5 kg/cm²; 점수는 관측 분포 기준"),
    "soil_respiration": ("more_is_better", "more", None, None, None, "smaf", _SMAF, "과도한 호흡은 탄소 손실 신호일 수 있음"),
    "microbial_biomass_carbon": ("more_is_better", "more", None, None, None, "smaf", _SMAF, "절대 기준값 미정"),
    "microbial_biomass_nitrogen": ("more_is_better", "more", None, None, None, "smaf", _SMAF, "절대 기준값 미정"),
    "dehydrogenase_activity": ("more_is_better", "more", None, None, None, "literature", "문헌", "미생물 활성 지표"),
    "beta_glucosidase_activity": ("more_is_better", "more", None, None, None, "smaf", _SMAF, "탄소 순환 효소"),
    "urease_activity": ("more_is_better", "more", None, None, None, "literature", "문헌", "질소 순환 효소"),
    "ap_activity": ("more_is_better", "more", None, None, None, "literature", "문헌", "인 순환 효소"),
}
SCORING_CANDIDATES = {
    key: (direction, curve, low, high, UPLAND_RAW_UNITS.get(key), basis, citation, note)
    for key, (direction, curve, low, high, _unit, basis, citation, note) in SCORING_CANDIDATES.items()
}


def build_scoring_candidates() -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for indicator_id, (display_name, domain) in OBSERVED_INDICATOR_CATALOG.items():
        if indicator_id not in SCORING_CANDIDATES:
            raise EvaluationBuildError(f"scoring candidate missing for {indicator_id}")
        direction, curve, low, high, unit, basis, citation, note = SCORING_CANDIDATES[indicator_id]
        rows.append(
            {
                "indicator_id": indicator_id,
                "display_name": display_name,
                "domain": domain,
                "direction_candidate": direction,
                "curve_shape": curve,
                "reference_basis": basis,
                "reference_low": low,
                "reference_high": high,
                "unit": unit,
                "source_citation": citation,
                "status": "pending_expert_review",
                "confirmation_required": True,
                "note": note,
            }
        )
    return rows


class EvaluationBuildError(RuntimeError):
    pass


def load_snapshot(path: Path) -> dict[str, Any]:
    if not path.is_file():
        raise EvaluationBuildError(f"observed snapshot is missing: {path}")
    value = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(value, dict):
        raise EvaluationBuildError(f"observed snapshot must be a JSON object: {path}")
    if value.get("schema_version") != "observed-upland-site-snapshot-v0.1":
        raise EvaluationBuildError("observed snapshot schema version is unexpected")
    return value


def build_indicator_lineage() -> dict[str, Any]:
    analysis = [
        {
            "reference_label": display_name,
            "domain": domain,
            "disposition": "analysis_candidate",
            "analysis_indicator_id": indicator_id,
            "rationale": "측정 타당성·반복성·영역 대표성을 검토한 분석 후보입니다.",
        }
        for indicator_id, (display_name, domain) in OBSERVED_INDICATOR_CATALOG.items()
    ]
    indicators = [
        *analysis,
        {
            "reference_label": REDUNDANCY_LABEL,
            "domain": "physical",
            "disposition": "excluded_redundancy",
            "analysis_indicator_id": None,
            "rationale": "용적밀도와 상관이 매우 높아 PCA 동시 투입에서 제외했습니다.",
        },
        {
            "reference_label": CONTEXT_LABEL,
            "domain": "texture",
            "disposition": "context_only",
            "analysis_indicator_id": None,
            "rationale": "점수 후보가 아니라 층화·보정·외삽 경고용 맥락 변수로 유지합니다.",
        },
    ]
    analysis_count = len(OBSERVED_INDICATOR_CATALOG)
    reference_count = 22
    return {
        "reference_candidate_count": reference_count,
        "analysis_candidate_count": analysis_count,
        "steps": [
            {
                "step_order": 1,
                "label": "원 후보군 확정",
                "detail": "물리 5·화학 10·생물 7의 22개 분석 후보. 토성은 별도 맥락 변수.",
                "input_count": reference_count,
                "output_count": reference_count,
            },
            {
                "step_order": 2,
                "label": "용적밀도·공극률 중복 검토",
                "detail": "높은 중복 근거를 확인하고 공극률을 PCA-MDS 입력에서 제외.",
                "input_count": reference_count,
                "output_count": analysis_count,
            },
            {
                "step_order": 3,
                "label": "분석 후보 21개 고정",
                "detail": "승인된 관측 지표 목록 21개로 고정.",
                "input_count": analysis_count,
                "output_count": analysis_count,
            },
        ],
        "indicators": indicators,
    }


def build_framework(snapshot: dict[str, Any]) -> ObservedEvaluationFramework:
    source = snapshot.get("source", {})
    source_sha256 = source.get("source_sha256")
    if not isinstance(source_sha256, str):
        raise EvaluationBuildError("observed snapshot source hash is missing")
    candidate_indicators = snapshot.get("cohort", {}).get("candidate_indicators")
    if candidate_indicators != len(OBSERVED_INDICATOR_CATALOG):
        raise EvaluationBuildError("observed snapshot candidate indicator count is unexpected")

    payload: dict[str, Any] = {
        "schema_version": "observed-upland-evaluation-framework-v0.1",
        "generated_at_utc": snapshot["generated_at_utc"],
        "confidentiality": "private_local_aggregate",
        "claim_type": "exploratory_model_design",
        "validation_level": "exploratory",
        "reference_source": {
            "kind": "reference_design_pdf",
            "title": "유기농경지 밭 토양 건전성 평가체계 구축 및 증진기술 개발",
            "sha256": "570825084df5a7c1df0629fb04efacb6af71fbfd36f4ca66e5d76399137ee6ae",
            "author_metadata": "농촌진흥청 기획재정담당관실",
            "pages": 1,
            "interpretation_status": "candidate_design_not_approved_evaluation_method",
            "notes": "원문에 문헌목록·승인상태·외부검증 결과가 없어 후보 설계안으로 취급합니다.",
        },
        "base_snapshot": {
            "snapshot_schema_version": "observed-upland-site-snapshot-v0.1",
            "source_sha256": source_sha256,
            "claim_type": "exploratory_indicator_selection",
            "candidate_indicator_count": len(OBSERVED_INDICATOR_CATALOG),
            "indicator_dictionary_sha256": indicator_dictionary_sha256(),
        },
        "indicator_candidates": build_indicator_lineage(),
        "methods": METHODS,
        "stage_gates": STAGE_GATES,
        "publication_gate": {
            "status": "locked",
            "summary": "운영 점수·등급·관리 권고 공개는 별도 승인 전까지 잠급니다.",
            "unlock_requirements": [
                "5단계 개발 게이트 통과와 독립 외부검증",
                "재식별 위험·개인정보 검토",
                "model card·lineage·rollback 절차 확정",
            ],
        },
        "indicator_scoring_candidates": build_scoring_candidates(),
        "scientific_boundaries": SCIENTIFIC_BOUNDARIES,
        "unsupported_uses": UNSUPPORTED_USES,
    }
    serialized = json.dumps(payload, ensure_ascii=False, allow_nan=False).encode("utf-8")
    return ObservedEvaluationFramework.model_validate_json(serialized, strict=True)


def private_output_path(path: Path) -> Path:
    output = path.expanduser().resolve()
    if output != PRIVATE_ROOT and PRIVATE_ROOT not in output.parents:
        raise EvaluationBuildError(f"refusing to write outside private storage: {output}")
    return output


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--snapshot", type=Path, default=DEFAULT_SNAPSHOT)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    output = private_output_path(args.output)
    snapshot = load_snapshot(args.snapshot.expanduser().resolve())
    framework = build_framework(snapshot)
    content = (
        json.dumps(framework.model_dump(mode="json"), ensure_ascii=False, indent=2, sort_keys=True)
        + "\n"
    ).encode("utf-8")
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_suffix(output.suffix + ".tmp")
    temporary.write_bytes(content)
    os.chmod(temporary, 0o600)
    os.replace(temporary, output)
    result = {
        "status": "written",
        "path": str(output),
        "sha256": hashlib.sha256(content).hexdigest(),
        "size_bytes": len(content),
        "method_count": len(framework.methods),
        "stage_gate_count": len(framework.stage_gates),
        "analysis_candidate_count": framework.indicator_candidates.analysis_candidate_count,
        "contains_scores": False,
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
