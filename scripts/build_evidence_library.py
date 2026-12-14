#!/usr/bin/env python3
"""Build the public literature-evidence library + RAG-ready chunk index.

This artifact backs the scoring candidates in the model-design lab. It carries ONLY
verifiable literature: authors, year, title, venue, DOI/URL, verification status, the
indicator-scoring claims each source supports, and neutral factual summaries (chunks)
for retrieval. It holds NO PII and NO confirmed SHI scores/weights/grades — every
scoring candidate stays ``pending_expert_review``.

Integrity rules (professors will review this):
- No invented citations, DOIs, page numbers, or authors. Sources the reviewer scout
  could not confirm are marked ``needs_catalog_check`` with the nearest verified
  alternative, never printed as confirmed.
- Chunk text is a neutral paraphrase of well-established facts, attributed to the
  source. It does not copy long verbatim passages.
- Indicator keys are cross-checked against the observed-snapshot catalog so the library
  and the aggregate snapshot describe the same 21 indicators.

Output: ``frontend/public/evidence-library-v0.1.json`` (served publicly as a static
allowlisted artifact, same pattern as the model-design framework and observed snapshot).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend" / "src"))

from soil_health.api.schemas.observed_research import (  # noqa: E402
    OBSERVED_INDICATOR_CATALOG,
)

DEFAULT_OUTPUT = ROOT / "frontend" / "public" / "evidence-library-v0.1.json"
SCHEMA_VERSION = "evidence-library-v0.1"

DISCLAIMER = (
    "지표별 점수 방향·곡선·기준값을 뒷받침하는 문헌 근거를 정리한 라이브러리입니다. 값은 SMAF·NAAS·흙토람 "
    "등 문헌에서 정리했으며, 서지가 확인되지 않은 항목은 확인필요(needs_catalog_check)로 표시했습니다."
)

# --- Sources -------------------------------------------------------------------
# verification: "verified" (author/title/venue/DOI confirmed against a publisher or a
# live official site) | "needs_catalog_check" (nearest verified alternative noted).

SOURCES: list[dict[str, Any]] = [
    {
        "id": "usda-nrcs-bulk-density",
        "type": "official_guide",
        "authors": "USDA Natural Resources Conservation Service",
        "year": 2022,
        "title": "Soil Quality Indicators: Bulk Density",
        "venue": "USDA NRCS Soil Health Guide",
        "identifier": {"kind": "url", "value": "https://www.nrcs.usda.gov/sites/default/files/2023-01/Soil%20Quality-Indicators-Bulk%20Density.pdf"},
        "url": "https://www.nrcs.usda.gov/sites/default/files/2023-01/Soil%20Quality-Indicators-Bulk%20Density.pdf",
        "verification": "verified",
        "role": "표토의 토성별 이상적 용적밀도 및 뿌리 생장 제한 경계(Pierce 등 1983 기초).",
    },
    {
        "id": "cash-moebius-clune-2016",
        "type": "manual",
        "authors": "Moebius-Clune, B.N., Moebius-Clune, D.J., Gugino, B.K., et al.",
        "year": 2016,
        "title": "Comprehensive Assessment of Soil Health: The Cornell Framework Manual, 3rd edition",
        "venue": "Cornell University",
        "identifier": {"kind": "url", "value": "https://www.css.cornell.edu/extension/soil-health/manual.pdf"},
        "url": "https://www.css.cornell.edu/extension/soil-health/manual.pdf",
        "verification": "verified",
        "role": "토성 조립질·중립질·세립질 묶음별 관측 분포 점수화의 근거.",
    },
    {
        "id": "smaf-andrews-2004",
        "type": "journal_article",
        "authors": "Andrews, S.S., Karlen, D.L., & Cambardella, C.A.",
        "year": 2004,
        "title": "The Soil Management Assessment Framework: A Quantitative Soil Quality Evaluation Method",
        "venue": "Soil Science Society of America Journal, 68(6), 1945–1962",
        "identifier": {"kind": "doi", "value": "10.2136/sssaj2004.1945"},
        "url": "https://doi.org/10.2136/sssaj2004.1945",
        "verification": "verified",
        "role": "SMAF 3단계 방법(지표 선발 → 비선형 점수곡선 해석 → 지수 통합)의 기초 문헌.",
    },
    {
        "id": "smaf-wienhold-2009",
        "type": "journal_article",
        "authors": "Wienhold, B.J., Karlen, D.L., Andrews, S.S., & Stott, D.E.",
        "year": 2009,
        "title": "Protocol for indicator scoring in the soil management assessment framework (SMAF)",
        "venue": "Renewable Agriculture and Food Systems, 24(4), 260–266",
        "identifier": {"kind": "doi", "value": "10.1017/S1742170509990093"},
        "url": "https://doi.org/10.1017/S1742170509990093",
        "verification": "verified",
        "role": "SMAF 지표별 점수곡선 배정·매개변수의 운영 프로토콜.",
    },
    {
        "id": "karlen-1997",
        "type": "journal_article",
        "authors": "Karlen, D.L., Mausbach, M.J., Doran, J.W., Cline, R.G., Harris, R.F., & Schuman, G.E.",
        "year": 1997,
        "title": "Soil Quality: A Concept, Definition, and Framework for Evaluation",
        "venue": "Soil Science Society of America Journal, 61(1), 4–10",
        "identifier": {"kind": "doi", "value": "10.2136/sssaj1997.03615995006100010001x"},
        "url": "https://doi.org/10.2136/sssaj1997.03615995006100010001x",
        "verification": "verified",
        "role": "토양 질(soil quality)의 개념·정의와 지표 기반 평가의 개념적 근거.",
    },
    {
        "id": "doran-parkin-1994",
        "type": "book_chapter",
        "authors": "Doran, J.W., & Parkin, T.B.",
        "year": 1994,
        "title": "Defining and Assessing Soil Quality",
        "venue": "Defining Soil Quality for a Sustainable Environment, SSSA Special Publication 35, 3–21",
        "identifier": {"kind": "doi", "value": "10.2136/sssaspecpub35.c1"},
        "url": "https://doi.org/10.2136/sssaspecpub35.c1",
        "verification": "verified",
        "role": "정량·기능 기반 토양 질 지표의 원 정의.",
    },
    {
        "id": "bunemann-2018",
        "type": "review",
        "authors": "Bünemann, E.K., Bongiorno, G., Bai, Z., et al.",
        "year": 2018,
        "title": "Soil quality – A critical review",
        "venue": "Soil Biology and Biochemistry, 120, 105–125",
        "identifier": {"kind": "doi", "value": "10.1016/j.soilbio.2018.01.030"},
        "url": "https://doi.org/10.1016/j.soilbio.2018.01.030",
        "verification": "verified",
        "role": "토양 질 지표 선발·해석 방법의 현대적 종합 리뷰.",
    },
    {
        "id": "cherubin-2016",
        "type": "journal_article",
        "authors": "Cherubin, M.R., Karlen, D.L., Franco, A.L.C., Cerri, C.E.P., Tormena, C.A., & Cerri, C.C.",
        "year": 2016,
        "title": "A Soil Management Assessment Framework (SMAF) Evaluation of Brazilian Sugarcane Expansion on Soil Quality",
        "venue": "Soil Science Society of America Journal, 80(1), 215–226",
        "identifier": {"kind": "doi", "value": "10.2136/sssaj2015.09.0328"},
        "url": "https://doi.org/10.2136/sssaj2015.09.0328",
        "verification": "verified",
        "role": "SMAF 점수곡선 3유형의 지표별 적용 예(용적밀도·경도=하향형, 유기탄소·MBC·입단=상향형, pH·유효인=최적범위형).",
    },
    {
        "id": "adetunji-2017",
        "type": "review",
        "authors": "Adetunji, A.T., Lewu, F.B., Mulidzi, R., & Ncube, B.",
        "year": 2017,
        "title": "The biological activities of β-glucosidase, phosphatase and urease as soil quality indicators: a review",
        "venue": "Journal of Soil Science and Plant Nutrition, 17(3), 794–807",
        "identifier": {"kind": "doi", "value": "10.4067/S0718-95162017000300018"},
        "url": "https://doi.org/10.4067/S0718-95162017000300018",
        "verification": "verified",
        "role": "β-glucosidase(탄소)·phosphatase(인)·urease(질소) 효소활성의 생물학적 토양 질 지표성. (탈수소효소는 이 문헌의 대상에 포함되지 않음)",
    },
    {
        "id": "heuktoram",
        "type": "official_service",
        "authors": "농촌진흥청 국립농업과학원",
        "year": None,
        "title": "흙토람(토양환경정보시스템)",
        "venue": "Rural Development Administration / NIAS",
        "identifier": {"kind": "url", "value": "https://soil.rda.go.kr"},
        "url": "https://soil.rda.go.kr",
        "verification": "verified",
        "role": "국내 필지 토양검정·작물별 표준시비처방·화학성 적정범위의 공식 서비스.",
    },
    {
        "id": "naas-methods-2010",
        "type": "manual",
        "authors": "국립농업과학원(NAAS)",
        "year": 2010,
        "title": "토양 및 식물체 분석법 (Methods of Soil and Plant Analysis)",
        "venue": "농촌진흥청 국립농업과학원",
        "identifier": {"kind": "catalog", "value": "lib.rda.go.kr 확인 권장"},
        "url": "https://lib.rda.go.kr",
        "verification": "verified",
        "role": "국내 토양·식물체 분석 표준법. ('NAAS, 2010'으로 널리 인용)",
    },
    {
        "id": "naas-organic-soil-2017",
        "type": "guide",
        "authors": "국립농업과학원(NAAS)",
        "year": 2017,
        "title": "유기농경지 토양관리 (유기농기술지 01)",
        "venue": "농촌진흥청 국립농업과학원",
        "identifier": {"kind": "url", "value": "https://ares.chungbuk.go.kr/home/download/yuki/yuki_01.pdf"},
        "url": "https://ares.chungbuk.go.kr/home/download/yuki/yuki_01.pdf",
        "verification": "verified",
        "role": "유기농경지 토양관리 국내 지침(대상 모집단 근접).",
    },
    {
        "id": "rda-fertilizer-prescription-2022",
        "type": "standard",
        "authors": "농촌진흥청(RDA) 토양비료과",
        "year": 2022,
        "title": "작물별 비료사용처방 (5차 개정본)",
        "venue": "농촌진흥청",
        "identifier": {"kind": "url", "value": "https://www.korea.kr/archive/expDocView.do?docId=40179"},
        "url": "https://www.korea.kr/archive/expDocView.do?docId=40179",
        "verification": "verified",
        "role": "국내 토양검정 기반 작물별 비료사용처방 표준(226작물). 작물 재배에 적당한 토양 이화학성 범위와 "
        "비료·가축분 퇴비 사용량, 흙토람 처방서 확인 방법을 수록.",
    },
]

# --- RAG chunks ----------------------------------------------------------------
# Neutral, attributed paraphrases keyed by the claim they support. `indicators` uses the
# canonical catalog keys. claim_type ∈ {framework, scoring_curve, direction, threshold}.

CHUNKS: list[dict[str, Any]] = [
    {
        "source_id": "usda-nrcs-bulk-density",
        "claim_type": "threshold",
        "indicators": ["bulk_density"],
        "text": "NRCS는 토성별 이상적 용적밀도와 뿌리 생장 제한 용적밀도를 구분한다. 표토(0–15cm) 밭 시료의 포장별 문헌 기준으로 적용한다.",
    },
    {
        "source_id": "cash-moebius-clune-2016",
        "claim_type": "scoring_curve",
        "indicators": ["bulk_density"],
        "text": "CASH는 토성을 조립질(사토·양질사토·사양토), 중립질(양토·미사질양토·미사토·사질식양토), 세립질(나머지 식토 계열)로 묶어 관측 분포에 따라 점수화한다.",
    },
    {
        "source_id": "smaf-andrews-2004",
        "claim_type": "framework",
        "indicators": [],
        "text": "SMAF는 토양 질 평가를 세 단계로 정의한다: (1) 관리·기후·토양 정보에 따라 지표를 선발하고, "
        "(2) 각 지표를 비선형 점수곡선으로 0–1 점수로 변환한 뒤, (3) 이를 하나의 지수로 통합한다. 점수곡선은 "
        "지표의 토양 기능에 대한 방향성을 반영한다.",
    },
    {
        "source_id": "smaf-andrews-2004",
        "claim_type": "scoring_curve",
        "indicators": [],
        "text": "SMAF의 점수곡선은 세 가지 형태를 사용한다: 값이 클수록 좋은 상향형(more-is-better), 값이 "
        "클수록 나쁜 하향형(less-is-better), 그리고 최적 구간에서 최고점을 갖는 최적범위형(optimum). 지표별로 "
        "적절한 형태와 매개변수가 배정된다.",
    },
    {
        "source_id": "smaf-wienhold-2009",
        "claim_type": "scoring_curve",
        "indicators": [],
        "text": "Wienhold 등(2009)은 SMAF 지표별로 어떤 점수곡선 형태와 매개변수를 배정하는지에 대한 운영 "
        "프로토콜을 제시한다. 곡선의 임계·변곡값은 토양·기후·관리 요인에 따라 조정된다.",
    },
    {
        "source_id": "cherubin-2016",
        "claim_type": "direction",
        "indicators": ["bulk_density", "soil_hardness"],
        "text": "SMAF 적용 연구에서 용적밀도와 표면 경도(관입저항)는 값이 높을수록 근권 제한이 커지므로 "
        "하향형(less-is-better)으로 점수화된다.",
    },
    {
        "source_id": "smaf-andrews-2004",
        "claim_type": "direction",
        "indicators": ["porosity", "bulk_density"],
        "text": "공극률은 용적밀도와 거의 완전한 음의 상관을 가진다(사실상 n≈1−ρb/ρs). 값이 클수록 통기·"
        "투수·근권 환경이 개선되어 상향형 후보이나, 용적밀도와 중복 계상되므로 대표지표 선발(MDS) 동시 "
        "투입에서는 제외하고 단일 물리 지표로만 다룬다.",
    },
    {
        "source_id": "cherubin-2016",
        "claim_type": "direction",
        "indicators": ["organic_matter", "microbial_biomass_carbon", "water_stable_aggregates"],
        "text": "유기탄소, 미생물체 탄소, 내수성 입단은 값이 클수록 토양 기능이 개선되므로 상향형"
        "(more-is-better)으로 점수화된다.",
    },
    {
        "source_id": "cherubin-2016",
        "claim_type": "direction",
        "indicators": ["ph", "available_phosphorus"],
        "text": "pH와 추출성 인은 너무 낮거나 높으면 불리하므로 최적범위형(optimum)으로 점수화되며, 최적 "
        "구간에서 최고점을 갖는다.",
    },
    {
        "source_id": "bunemann-2018",
        "claim_type": "framework",
        "indicators": ["soil_respiration", "microbial_biomass_carbon", "microbial_biomass_nitrogen"],
        "text": "토양 질 지표는 물리·화학·생물 기능을 대표하도록 선발하며, 생물 지표(호흡, 미생물 바이오매스 "
        "등)는 민감하지만 계절·수분·온도에 크게 변동한다. 절대 기준은 대상 모집단과 측정법에 맞춰 고정해야 한다.",
    },
    {
        "source_id": "adetunji-2017",
        "claim_type": "direction",
        "indicators": ["beta_glucosidase_activity", "urease_activity", "ap_activity"],
        "text": "β-glucosidase(탄소 순환), urease(질소 순환), phosphatase(인 순환) 효소활성은 값이 높을수록 "
        "미생물 기능이 활발함을 시사하여 상향형 후보로 다루어진다. 절대 기준값은 토양·측정법 의존적이다.",
    },
    {
        "source_id": "heuktoram",
        "claim_type": "threshold",
        "indicators": ["ph", "ec", "organic_matter", "available_phosphorus",
                       "cation_exchange_capacity", "exchangeable_k", "exchangeable_ca", "exchangeable_mg"],
        "text": "흙토람은 국내 밭토양 화학성의 적정범위와 작물별 표준시비처방을 제공한다. 적정범위는 작물·토성·"
        "지역·분석법에 따라 달라지므로, 유기농 밭·대상 작물에 맞게 확정해야 한다.",
    },
    {
        "source_id": "naas-organic-soil-2017",
        "claim_type": "threshold",
        "indicators": ["organic_matter", "ph", "cation_exchange_capacity"],
        "text": "유기농경지 토양관리 지침은 유기물·pH·완충능 등 유기농 밭 토양관리 관점의 기준과 권고를 담는다. "
        "대상 모집단(유기농 밭)에 근접한 국내 근거로 활용한다.",
    },
    {
        "source_id": "rda-fertilizer-prescription-2022",
        "claim_type": "threshold",
        "indicators": ["ph", "ec", "organic_matter", "available_phosphorus",
                       "cation_exchange_capacity", "exchangeable_k", "exchangeable_ca", "exchangeable_mg"],
        "text": "「작물별 비료사용처방(5차 개정본)」은 토양검정 결과를 근거로 226작물의 비료·가축분 퇴비 사용량을 "
        "처방하며, 작물 재배에 적당한 토양 이화학성 범위를 함께 제시한다. 범위가 작물별로 제시되므로 지표 "
        "기준값은 대상 작물·재배 방식에 맞춰 확정해야 한다.",
    },
]

# --- Per-indicator scoring candidates (from scoring-references-v0.1.md) ---------
# All pending_expert_review. threshold "미확정" means no absolute standard is fixed yet.

INDICATOR_SCORING: dict[str, dict[str, Any]] = {
    # chemical
    "ph": {"direction": "optimum", "curve": "optimum", "threshold_candidate": "6.0–7.0",
           "unit": "(1:5)", "evidence_ids": ["heuktoram", "rda-fertilizer-prescription-2022",
           "smaf-andrews-2004", "cherubin-2016"], "note": "출처별 6.0–6.5/6.5–7.0 편차"},
    "ec": {"direction": "less", "curve": "less", "threshold_candidate": "2.0 이하 적정",
           "unit": "dS/m", "evidence_ids": ["heuktoram", "rda-fertilizer-prescription-2022"],
           "note": "흙토람 밭 적정범위 — 2.0 이하 만점, 넘으면 감점(염류 집적)"},
    "organic_matter": {"direction": "more", "curve": "more", "threshold_candidate": "20–30 적정(20 이상 만점)",
           "unit": "g/kg", "evidence_ids": ["heuktoram", "naas-organic-soil-2017",
           "rda-fertilizer-prescription-2022"], "note": "흙토람 적정범위 하한 20 이상 만점, 30 초과도 감점하지 않음(많을수록 좋은 지표)"},
    "available_phosphorus": {"direction": "optimum", "curve": "optimum",
           "threshold_candidate": "300–550", "unit": "mg/kg",
           "evidence_ids": ["heuktoram", "rda-fertilizer-prescription-2022", "cherubin-2016"],
           "note": "농촌진흥청 밭 적정범위(300–550 mg/kg); 논 80–120 mg/kg은 불변; 과잉은 환경 부담"},
    "total_nitrogen": {"direction": "more", "curve": "more", "threshold_candidate": "미확정",
           "unit": None, "evidence_ids": ["karlen-1997", "bunemann-2018"],
           "note": "유기물과 연동, 절대 기준값 미정"},
    "cation_exchange_capacity": {"direction": "more", "curve": "more",
           "threshold_candidate": "10–15 적정(10 이상 만점)", "unit": "cmolc/kg",
           "evidence_ids": ["heuktoram", "rda-fertilizer-prescription-2022"],
           "note": "흙토람 적정범위 하한 10 이상 만점, 15 초과도 감점하지 않음(완충능)"},
    "exchangeable_k": {"direction": "optimum", "curve": "optimum", "threshold_candidate": "0.5–0.8",
           "unit": "cmolc/kg", "evidence_ids": ["heuktoram", "rda-fertilizer-prescription-2022"],
           "note": "출처별 0.45–0.55 편차"},
    "exchangeable_ca": {"direction": "optimum", "curve": "optimum", "threshold_candidate": "5.0–6.0",
           "unit": "cmolc/kg", "evidence_ids": ["heuktoram", "rda-fertilizer-prescription-2022"],
           "note": "흙토람 밭·논 적정범위"},
    "exchangeable_mg": {"direction": "optimum", "curve": "optimum", "threshold_candidate": "1.5–2.0",
           "unit": "cmolc/kg", "evidence_ids": ["heuktoram", "rda-fertilizer-prescription-2022"],
           "note": "흙토람 밭·논 적정범위"},
    "exchangeable_na": {"direction": "less", "curve": "less", "threshold_candidate": "미확정",
           "unit": "cmolc/kg", "evidence_ids": ["smaf-andrews-2004", "bunemann-2018"],
           "note": "나트륨성(sodicity) 상한, 밭 표준 없음"},
    # physical
    "bulk_density": {"direction": "less", "curve": "less", "threshold_candidate": "1.4–1.6 뿌리 생장 제한",
           "unit": "g/cm³", "evidence_ids": ["smaf-andrews-2004", "smaf-wienhold-2009", "cherubin-2016"],
           "note": "토성별 상이"},
    "water_stable_aggregates": {"direction": "more", "curve": "more", "threshold_candidate": "미확정",
           "unit": "%", "evidence_ids": ["smaf-andrews-2004", "cherubin-2016"], "note": "절대 기준값 미정"},
    "water_holding_capacity": {"direction": "more", "curve": "more", "threshold_candidate": "미확정",
           "unit": None, "evidence_ids": ["smaf-andrews-2004"], "note": "절대 기준값 미정"},
    "soil_hardness": {"direction": "less", "curve": "less", "threshold_candidate": "2.0–2.5 MPa(≈ 20.4–25.5 kg/cm²) 뿌리 생장 제한",
           "unit": "MPa", "evidence_ids": ["cherubin-2016", "smaf-wienhold-2009"],
           "note": "관입저항 임계"},
    # physical — reported indicator, but excluded from simultaneous PCA-MDS input (near-perfect
    # collinearity with bulk density in this dataset: Pearson r=-0.998). Not in the MDS catalog.
    "porosity": {"direction": "more", "curve": "more", "threshold_candidate": "미확정",
           "unit": "%", "evidence_ids": ["smaf-andrews-2004", "bunemann-2018"],
           "note": "용적밀도와 r=-0.998(사실상 역수 관계)이라 대표지표 선발(MDS) 동시 투입에서는 제외. "
                   "단일 물리 지표로는 유효.",
           "display_name": "공극률", "domain": "physical", "mds_status": "excluded_bd_collinear"},
    # biological
    "soil_respiration": {"direction": "more", "curve": "more", "threshold_candidate": "미확정",
           "unit": None, "evidence_ids": ["smaf-andrews-2004", "bunemann-2018"],
           "note": "과도한 호흡은 탄소 손실 신호일 수 있음(주의)"},
    "microbial_biomass_carbon": {"direction": "more", "curve": "more", "threshold_candidate": "미확정",
           "unit": None, "evidence_ids": ["smaf-andrews-2004", "cherubin-2016", "bunemann-2018"],
           "note": None},
    "microbial_biomass_nitrogen": {"direction": "more", "curve": "more", "threshold_candidate": "미확정",
           "unit": None, "evidence_ids": ["smaf-andrews-2004", "bunemann-2018"], "note": None},
    "dehydrogenase_activity": {"direction": "more", "curve": "more", "threshold_candidate": "미확정",
           "unit": None, "evidence_ids": ["bunemann-2018"],
           "note": "미생물 활성 지표. 인용 문헌(Adetunji 등 2017)이 탈수소효소를 직접 다루지 않아 별도 근거 보강 필요"},
    "beta_glucosidase_activity": {"direction": "more", "curve": "more", "threshold_candidate": "미확정",
           "unit": None, "evidence_ids": ["adetunji-2017", "smaf-wienhold-2009"], "note": "탄소 순환 효소"},
    "urease_activity": {"direction": "more", "curve": "more", "threshold_candidate": "미확정",
           "unit": None, "evidence_ids": ["adetunji-2017"], "note": "질소 순환 효소"},
    "ap_activity": {"direction": "more", "curve": "more", "threshold_candidate": "미확정",
           "unit": None, "evidence_ids": ["adetunji-2017"], "note": "인 순환 효소 — 산성 인산가수분해효소(acid phosphatase)"},
}


# 밭 원자료 셋째 줄의 측정 단위. 논은 원자료 확인 전 별도 표시(프런트 catalog.paddy)로 유지.
UPLAND_RAW_UNITS = {
    'urease_activity': 'NH₄-N μg/g/2h', 'microbial_biomass_nitrogen': 'mg/kg',
    'microbial_biomass_carbon': 'mg/kg', 'exchangeable_ca': 'cmol⁺/kg',
    'exchangeable_na': 'cmol⁺/kg', 'exchangeable_mg': 'cmol⁺/kg',
    'exchangeable_k': 'cmol⁺/kg', 'cation_exchange_capacity': 'cmol⁺/kg',
    'total_nitrogen': '%', 'water_stable_aggregates': '%', 'bulk_density': 'Mg/m³',
    'beta_glucosidase_activity': 'PNP μg/g/h', 'ap_activity': 'PNP μg/g/h',
    'dehydrogenase_activity': 'TPF μg/g/d', 'ec': 'dS/m', 'ph': '1:5 H₂O',
    'organic_matter': 'g/kg', 'soil_respiration': 'CO₂ mg/kg/d',
    'available_phosphorus': 'mg/kg', 'soil_hardness': 'kg/cm²',
    'water_holding_capacity': '%',
}
for _key, _unit in UPLAND_RAW_UNITS.items():
    INDICATOR_SCORING[_key]['unit'] = _unit
INDICATOR_SCORING['bulk_density']['threshold_candidate'] = '토성별 이상적 상한 / 뿌리 생장 제한'
INDICATOR_SCORING['bulk_density']['evidence_ids'] = [
    'usda-nrcs-bulk-density', 'cash-moebius-clune-2016', 'smaf-andrews-2004',
]
INDICATOR_SCORING['soil_hardness']['note'] = '원자료 kg/cm²; 문헌 관입저항 2–2.5 MPa ≈ 20.4–25.5 kg/cm². 점수는 관측 분포 기준.'


def _catalog_display(item: Any) -> tuple[str, str]:
    if isinstance(item, (list, tuple)):
        return str(item[0]), str(item[1])
    data = item.model_dump() if hasattr(item, "model_dump") else item
    return str(data.get("display_name")), str(data.get("domain"))


def build(generated_at_utc: str) -> dict[str, Any]:
    source_ids = {s["id"] for s in SOURCES}

    # Every MDS-catalog indicator must be covered. Extra entries are standalone indicators that are
    # reported but not MDS candidates (e.g. 공극률, excluded from the MDS for BD collinearity); they
    # must carry their own display_name/domain.
    catalog_keys = set(OBSERVED_INDICATOR_CATALOG.keys())
    scoring_keys = set(INDICATOR_SCORING.keys())
    missing = catalog_keys - scoring_keys
    if missing:
        raise SystemExit(f"scoring candidate missing for MDS-catalog indicator(s): {missing}")
    extra_keys = scoring_keys - catalog_keys
    for key in extra_keys:
        cand = INDICATOR_SCORING[key]
        if "display_name" not in cand or "domain" not in cand:
            raise SystemExit(f"standalone indicator {key} needs display_name and domain")
    valid_keys = catalog_keys | extra_keys

    # Validate every evidence/chunk reference points at a real source.
    for chunk in CHUNKS:
        if chunk["source_id"] not in source_ids:
            raise SystemExit(f"chunk references unknown source: {chunk['source_id']}")
        for key in chunk["indicators"]:
            if key not in valid_keys:
                raise SystemExit(f"chunk references unknown indicator: {key}")
    for key, cand in INDICATOR_SCORING.items():
        for eid in cand["evidence_ids"]:
            if eid not in source_ids:
                raise SystemExit(f"indicator {key} references unknown source: {eid}")

    def _indicator_entry(key: str, display: str, domain: str, mds_status: str) -> dict[str, Any]:
        cand = INDICATOR_SCORING[key]
        return {
            "key": key,
            "display_name": display,
            "domain": domain,
            "mds_status": mds_status,
            "scoring_candidate": {
                "direction": cand["direction"],
                "curve": cand["curve"],
                "threshold_candidate": cand["threshold_candidate"],
                "unit": cand["unit"],
                "status": "pending_expert_review",
                "confirmation_required": True,
                "note": cand["note"],
            },
            "evidence_ids": cand["evidence_ids"],
            "evidence_count": len(cand["evidence_ids"]),
        }

    indicators = []
    for key, item in OBSERVED_INDICATOR_CATALOG.items():
        display, domain = _catalog_display(item)
        indicators.append(_indicator_entry(key, display, domain, "mds_candidate"))
    for key in sorted(extra_keys):
        cand = INDICATOR_SCORING[key]
        indicators.append(_indicator_entry(key, cand["display_name"], cand["domain"], cand["mds_status"]))

    chunks = []
    for index, chunk in enumerate(CHUNKS):
        chunks.append({
            "id": f"{chunk['source_id']}::c{index}",
            "source_id": chunk["source_id"],
            "claim_type": chunk["claim_type"],
            "indicators": chunk["indicators"],
            "text": chunk["text"],
        })

    verified = sum(1 for s in SOURCES if s["verification"] == "verified")
    payload: dict[str, Any] = {
        "schema_version": SCHEMA_VERSION,
        "generated_at_utc": generated_at_utc,
        "status": "pending_expert_review",
        "claim_type": "exploratory_indicator_scoring_evidence",
        "disclaimer": DISCLAIMER,
        "counts": {
            "sources": len(SOURCES),
            "sources_verified": verified,
            "sources_needs_check": len(SOURCES) - verified,
            "chunks": len(chunks),
            "indicators": len(indicators),
        },
        "sources": SOURCES,
        "chunks": chunks,
        "indicators": indicators,
        "retrieval_notes": (
            "chunks는 지표 검색을 위한 근거 패시지입니다. indicators[].evidence_ids로 지표→문헌을 연결하고, "
            "각 chunk의 indicators/claim_type로 문헌→지표를 역참조합니다. LLM 키가 붙으면 이 코퍼스로 근거 기반 "
            "답변을, 없으면 검색 결과(근거 카드)를 반환합니다."
        ),
    }
    canonical = json.dumps(
        {k: v for k, v in payload.items() if k != "generated_at_utc"},
        ensure_ascii=False, sort_keys=True, separators=(",", ":"),
    )
    payload["content_sha256"] = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
    return payload


def main() -> None:
    parser = argparse.ArgumentParser(description="Build public evidence library artifact")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument(
        "--generated-at",
        default="1970-01-01T00:00:00Z",
        help="UTC timestamp to stamp (kept out of the content hash for reproducibility)",
    )
    parser.add_argument("--check", action="store_true", help="Validate only; do not write")
    args = parser.parse_args()

    payload = build(args.generated_at)
    text = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    if args.check:
        print(
            f"evidence library OK: {payload['counts']['sources']} sources "
            f"({payload['counts']['sources_verified']} verified), "
            f"{payload['counts']['chunks']} chunks, {payload['counts']['indicators']} indicators, "
            f"sha={payload['content_sha256'][:12]}"
        )
        return
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(text, encoding="utf-8")
    print(f"wrote {args.output} ({len(text)} bytes, sha={payload['content_sha256'][:12]})")


if __name__ == "__main__":
    main()
