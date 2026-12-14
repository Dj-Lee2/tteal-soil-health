#!/usr/bin/env python3
"""Build the PADDY (논) public artifacts for the interactive design tool.

Produces, from the private paddy analysis-ready CSV (never committed):

  - ``frontend/public/distribution-fields-paddy-v0.1.json``
  - ``frontend/public/shi-fields-paddy-v0.1.json``

Same de-identification contract as the upland artifacts: region(도) + measurement values
only — no identifiers, no locality, no dates, no coordinates.

Paddy candidate set (21) = upland 21 − EC + 유효규산(available_silicate):
  - EC is measured on only 500/800 rows (complete-case would collapse 799→499), so it is
    excluded by data contract and kept as a private context column only.
  - 유효규산 is paddy-relevant and fully measured.
  - 공극률 stays a context/duplicate indicator (bulk-density derived; this cohort r=-0.997).

Scoring basis: chemical indicators with a published Korean paddy optimum use the
Heuktoram (RDA soil information system) absolute ranges as the default literature basis;
everything else stays on the observed cohort distribution (5–95th percentile ramps;
optimum curves use the IQR as the plateau).
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT / "analysis_engine" / "src"))

from soil_mds.evaluation import (
    additive_index,
    effective_indicator_weights,
    equal_weights,
    grade_for,
)
from soil_mds.evaluation.shi import (
    GradeBand,
    IndicatorScoreSpec,
    score_value,
)

# 등급 5구간(20점 간격) — build_shi_provisional.GRADE_BANDS와 동일(그 모듈은 backend 의존이라 직수입 회피).
GRADE_BANDS = [
    GradeBand("매우 낮음", 0.0, 20.0),
    GradeBand("낮음", 20.0, 40.0),
    GradeBand("보통", 40.0, 60.0),
    GradeBand("높음", 60.0, 80.0),
    GradeBand("매우 높음", 80.0, 100.0),
]


def _pct(sorted_vals: list[float], p: float) -> float:
    if not sorted_vals:
        raise SystemExit("empty column")
    idx = (len(sorted_vals) - 1) * p
    lo = int(idx)
    hi = min(lo + 1, len(sorted_vals) - 1)
    return sorted_vals[lo] + (sorted_vals[hi] - sorted_vals[lo]) * (idx - lo)


PRIVATE_ROOT = ROOT / "storage" / "research-data"
DEFAULT_CSV = (
    PRIVATE_ROOT
    / "analysis-paddy-v0.1"
    / "analysis_ready_pca_raw_complete_case_paddy_v0_1.csv"
)
DIST_OUTPUT = ROOT / "frontend" / "public" / "distribution-fields-paddy-v0.1.json"
SHI_OUTPUT = ROOT / "frontend" / "public" / "shi-fields-paddy-v0.1.json"
EVIDENCE_LIBRARY = ROOT / "frontend" / "public" / "evidence-library-v0.1.json"

METHOD_NOTE = (
    "점수 기준은 화학성 7종(pH·유기물·유효인산·유효규산·치환성 K·Ca·Mg)=흙토람 논토양 적정범위(문헌 절대기준), "
    "나머지=관측 분포 기준(상향·하향형=5~95백분위 선형, 최적범위형=IQR 고원)입니다. "
    "지표 방향은 문헌(SMAF·NAAS 등) 근거이며, 가중치 균등·단순가법 통합·등급 20점 5구간이 기본입니다. "
    "EC는 800포장 중 500포장만 측정되어 후보에서 제외했습니다."
)

# (key, display_name, domain, unit) — order defines the raw_values column order.
INDICATORS: tuple[tuple[str, str, str, str], ...] = (
    ("bulk_density", "용적밀도", "physical", "Mg/m³"),
    ("water_stable_aggregates", "내수성입단율", "physical", "%"),
    ("water_holding_capacity", "수분보유력", "physical", "%"),
    ("soil_hardness", "경도", "physical", "kg/cm²"),
    ("ph", "pH", "chemical", "1:5 H₂O"),
    ("organic_matter", "유기물", "chemical", "g/kg"),
    ("available_phosphorus", "유효인산", "chemical", "mg/kg"),
    ("available_silicate", "유효규산", "chemical", "mg/kg"),
    ("total_nitrogen", "총질소", "chemical", "%"),
    ("cation_exchange_capacity", "양이온교환용량", "chemical", "cmol⁺/kg"),
    ("exchangeable_ca", "치환성 칼슘", "chemical", "cmol⁺/kg"),
    ("exchangeable_k", "치환성 칼륨", "chemical", "cmol⁺/kg"),
    ("exchangeable_mg", "치환성 마그네슘", "chemical", "cmol⁺/kg"),
    ("exchangeable_na", "치환성 나트륨", "chemical", "cmol⁺/kg"),
    ("soil_respiration", "토양호흡", "biological", "CO₂ mg/kg/d"),
    ("microbial_biomass_carbon", "미생물체 탄소", "biological", "mg/kg"),
    ("microbial_biomass_nitrogen", "미생물체 질소", "biological", "mg/kg"),
    ("dehydrogenase_activity", "DHA", "biological", "TPF μg/g/d"),
    ("beta_glucosidase_activity", "β-Glu", "biological", "PNP μg/g/h"),
    ("urease_activity", "URE", "biological", "NH₄-N μg/g/2h"),
    ("ap_activity", "AP", "biological", "PNP μg/g/h"),
)

# Direction per indicator — indicator-level property (SMAF·NAAS 문헌 근거), shared with upland.
DIRECTION: dict[str, str] = {
    "ph": "optimum",
    "available_phosphorus": "optimum",
    "exchangeable_k": "optimum",
    "exchangeable_ca": "optimum",
    "exchangeable_mg": "optimum",
    "bulk_density": "less",
    "soil_hardness": "less",
    "exchangeable_na": "less",
    "organic_matter": "more",
    "cation_exchange_capacity": "more",
    "total_nitrogen": "more",
    "water_stable_aggregates": "more",
    "water_holding_capacity": "more",
    "available_silicate": "more",
    "soil_respiration": "more",
    "microbial_biomass_carbon": "more",
    "microbial_biomass_nitrogen": "more",
    "dehydrogenase_activity": "more",
    "beta_glucosidase_activity": "more",
    "urease_activity": "more",
    "ap_activity": "more",
}

# 흙토람(농촌진흥청 토양환경정보시스템) 논토양 화학성 적정범위 — 2026-08-11 결선.
# 원문: https://soil.rda.go.kr/soilact/composition.do
#   pH(1:5) 5.5–6.5 · OM 20–30 g/kg · 유효인산 80–120 mg/kg · 유효규산 157 이상
#   치환성 K 0.20–0.30 · Ca 5.0–6.0 · Mg 1.5–2.0 cmolc/kg
# 표에 없는 지표(CEC·물리성·생물성·총질소·Na)는 관측 분포 기준을 유지한다.
LIT_OPTIMUM: dict[str, tuple[float, float]] = {
    "ph": (5.5, 6.5),
    "available_phosphorus": (80.0, 120.0),
    "exchangeable_k": (0.20, 0.30),
    "exchangeable_ca": (5.0, 6.0),
    "exchangeable_mg": (1.5, 2.0),
}
# more형 목표값(도달 시 만점, 넘어도 감점 없음). OM은 적정범위 20–30의 하한 20을 목표로 쓴다
# (2026-11-16 연구자 결정, 밭 v0.2와 같은 규약; v0.1은 중앙 25).
LIT_MORE_UPPER: dict[str, float] = {
    "organic_matter": 20.0,
    "available_silicate": 157.0,
}

SCHEMA_DIST = "distribution-fields-v0.1"
SCHEMA_SHI = "shi-fields-v0.1"

# 관측 기준분포 버전(논). 코호트 갱신 시 build_shi_fields.py의 --freeze-reference와 같은
# 규칙을 따른다 — 기준분포는 버전업으로만 바뀐다.
# v0.2(2026-11-16): 유기물 목표 25 → 20(적정범위 하한). 관측 분포는 v0.1과 같다.
REFERENCE_VERSION_PADDY = "논 2025-07 코호트 · v0.2"


def _load_evidence() -> dict[str, list[dict[str, Any]]]:
    data = json.loads(EVIDENCE_LIBRARY.read_text(encoding="utf-8"))
    sources = {s["id"]: s for s in data.get("sources", [])}
    per_indicator: dict[str, list[dict[str, Any]]] = {}
    for ind in data.get("indicators", []):
        refs: list[dict[str, Any]] = []
        for sid in ind.get("evidence_ids", []):
            source = sources.get(sid)
            if source is None:
                continue
            ident = source.get("identifier") or {}
            refs.append(
                {
                    "authors": source.get("authors"),
                    "year": source.get("year"),
                    "title": source.get("title"),
                    "venue": source.get("venue"),
                    "doi": ident.get("value") if ident.get("kind") == "doi" else None,
                    "url": source.get("url"),
                    "verification": source.get("verification"),
                }
            )
        per_indicator[ind["key"]] = refs
    return per_indicator


def _finalize(payload: dict[str, Any], raw_bytes: bytes) -> dict[str, Any]:
    canonical = json.dumps(
        {k: v for k, v in payload.items() if k != "generated_at_utc"},
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    )
    payload["content_sha256"] = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
    payload["source_sha256"] = hashlib.sha256(raw_bytes).hexdigest()
    return payload


def read_rows(
    csv_path: Path,
) -> tuple[list[dict[str, float]], list[str], list[float], bytes]:
    ids = [key for key, *_ in INDICATORS]
    rows: list[dict[str, float]] = []
    regions: list[str] = []
    localities: list[str] = []
    porosity: list[float] = []
    raw_bytes = csv_path.read_bytes()
    for row in csv.DictReader(raw_bytes.decode("utf-8-sig").splitlines()):
        try:
            values = {key: float(row[key]) for key in ids}
            poro = float(row["porosity_pct_redundant_context"])
        except (KeyError, ValueError):
            continue
        if not all(math.isfinite(v) for v in values.values()) or not math.isfinite(
            poro
        ):
            continue
        rows.append(values)
        regions.append(row["region"])
        localities.append((row.get("locality") or "").strip())
        porosity.append(poro)
    if len(rows) != 799:
        raise SystemExit(f"expected 799 complete paddy rows, parsed {len(rows)}")
    return rows, regions, porosity, raw_bytes, localities


def build_distribution(
    rows: list[dict[str, float]],
    porosity: list[float],
    raw_bytes: bytes,
    generated_at: str,
    localities: list[str],
) -> dict[str, Any]:
    cluster_lookup: dict[str, int] = {}
    cluster_index: list[int] = []
    for locality in localities:
        if locality not in cluster_lookup:
            cluster_lookup[locality] = len(cluster_lookup)
        cluster_index.append(cluster_lookup[locality])
    cluster_count = len(cluster_lookup)
    indicators: list[dict[str, Any]] = []
    values: list[list[float]] = []
    for key, name, domain, _unit in INDICATORS:
        col = [round(r[key], 4) for r in rows]
        indicators.append(
            {
                "key": key,
                "display_name": name,
                "domain": domain,
                "mds_status": "mds_candidate",
                "n": len(col),
            }
        )
        values.append(col)
    indicators.append(
        {
            "key": "porosity",
            "display_name": "공극률",
            "domain": "physical",
            "mds_status": "excluded_bd_collinear",
            "n": len(porosity),
        }
    )
    values.append([round(v, 4) for v in porosity])
    payload: dict[str, Any] = {
        "schema_version": SCHEMA_DIST,
        "generated_at_utc": generated_at,
        "status": "computed_v0.1",
        "confidentiality": "deidentified_indicator_values_no_pii",
        "note": "논 대표지표 후보 22개(공극률 포함)의 전처리 전 관측값입니다. EC는 800포장 중 500포장만 측정되어 후보에서 제외했습니다.",
        "candidate_indicators": len(indicators),
        "indicators": indicators,
        "values": values,
        # 재표집 군집 — locality 를 등장 순서 정수로만 옮긴다(지역명·코드 비노출).
        "cluster_index": cluster_index,
        "cluster_count": cluster_count,
    }
    return _finalize(payload, raw_bytes)


def build_shi(
    rows: list[dict[str, float]],
    regions: list[str],
    raw_bytes: bytes,
    generated_at: str,
) -> dict[str, Any]:
    ids = [key for key, *_ in INDICATORS]
    evidence_by_key = _load_evidence()

    specs: list[IndicatorScoreSpec] = []
    indicators_meta: list[dict[str, Any]] = []
    for key, name, domain, _unit in INDICATORS:
        col = sorted(r[key] for r in rows)
        p5, p25, p75, p95 = (
            _pct(col, 0.05),
            _pct(col, 0.25),
            _pct(col, 0.75),
            _pct(col, 0.95),
        )
        curve = DIRECTION[key]
        if curve == "optimum":
            cohort = {"lower": p5, "optLow": p25, "optHigh": p75, "upper": p95}
        else:
            cohort = {"lower": p5, "upper": p95, "optLow": p5, "optHigh": p95}
        lit: dict[str, float] | None = None
        lit_note: str | None = None
        if curve == "optimum" and key in LIT_OPTIMUM:
            opt_low, opt_high = LIT_OPTIMUM[key]
            lit = {
                "lower": min(p5, opt_low),
                "optLow": opt_low,
                "optHigh": opt_high,
                "upper": max(p95, opt_high),
            }
            lit_note = f"최적범위 {opt_low}–{opt_high}"
        elif curve == "more" and key in LIT_MORE_UPPER:
            target = LIT_MORE_UPPER[key]
            lit = {
                "lower": min(p5, target),
                "upper": target,
                "optLow": min(p5, target),
                "optHigh": target,
            }
            lit_note = f"목표 {target} 이상"
        default = lit if lit is not None else cohort
        if curve == "optimum":
            spec = IndicatorScoreSpec(
                indicator_id=key,
                domain=domain,
                curve="optimum",
                lower=default["lower"],
                upper=default["upper"],
                optimum_low=default["optLow"],
                optimum_high=default["optHigh"],
                basis="literature_absolute" if lit is not None else "cohort_relative",
            )
        else:
            spec = IndicatorScoreSpec(
                indicator_id=key,
                domain=domain,
                curve=curve,
                lower=default["lower"],
                upper=default["upper"],
                basis="literature_absolute" if lit is not None else "cohort_relative",
            )
        specs.append(spec)
        indicators_meta.append(
            {
                "key": key,
                "display_name": name,
                "domain": domain,
                "direction": curve,
                "default_basis": "literature" if lit is not None else "cohort",
                "cohort_spec": {k: round(v, 4) for k, v in cohort.items()},
                "literature_spec": {k: round(v, 4) for k, v in lit.items()}
                if lit
                else None,
                "literature_note": lit_note,
                "cohort_min": round(col[0], 4),
                "cohort_max": round(col[-1], 4),
                "cohort_p5": round(p5, 4),
                "cohort_p95": round(p95, 4),
                "evidence": evidence_by_key.get(key, []),
            }
        )

    raw_values = [[round(r[key], 4) for key in ids] for r in rows]

    domains = [domain for _k, _n, domain, _u in INDICATORS]
    present = sorted(set(domains))
    domain_weights = {domain: 1.0 / len(present) for domain in present}
    weighting_schemes = {
        "equal": [round(w, 6) for w in equal_weights(len(ids))],
        "domain_balanced": [
            round(w, 6)
            for w in effective_indicator_weights(
                domains, domain_weights, [1.0] * len(ids)
            )
        ],
    }

    equal_w = weighting_schemes["equal"]
    field_index = [
        additive_index(
            [score_value(r[key], spec) for key, spec in zip(ids, specs, strict=True)],
            equal_w,
        )
        * 100.0
        for r in rows
    ]
    ref_mean = round(sum(field_index) / len(field_index), 2)
    grade_default = [
        {"label": b.label, "lower": b.lower_0_100, "upper": b.upper_0_100}
        for b in GRADE_BANDS
    ]
    grades_default = {b.label: 0 for b in GRADE_BANDS}
    for value in field_index:
        grades_default[grade_for(value, GRADE_BANDS)] += 1

    payload: dict[str, Any] = {
        "schema_version": SCHEMA_SHI,
        "generated_at_utc": generated_at,
        "reference_version": REFERENCE_VERSION_PADDY,
        "status": "computed_v0.1",
        "claim_type": "soil_health_index_field_values",
        "confidentiality": "deidentified_field_values_no_pii",
        "disclaimer": METHOD_NOTE,
        "cohort": {
            "complete_case_fields": len(rows),
            "regions": len(set(regions)),
            "candidate_indicators": len(ids),
        },
        "indicators": indicators_meta,
        "weighting_schemes": weighting_schemes,
        "grade_bands_default": grade_default,
        "integration_methods": ["additive", "nemerow", "area"],
        "regions": regions,
        "raw_values": raw_values,
        "reference_default": {
            "method": "all indicators, default thresholds, equal weights, additive, 20-pt bands",
            "shi_mean": ref_mean,
            "grades": grades_default,
        },
        "method_note": METHOD_NOTE,
    }
    return _finalize(payload, raw_bytes)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--csv", type=Path, default=DEFAULT_CSV)
    parser.add_argument("--generated-at", default="1970-01-01T00:00:00Z")
    args = parser.parse_args()

    rows, regions, porosity, raw_bytes, localities = read_rows(args.csv)
    dist = build_distribution(rows, porosity, raw_bytes, args.generated_at, localities)
    shi = build_shi(rows, regions, raw_bytes, args.generated_at)

    DIST_OUTPUT.write_text(
        json.dumps(dist, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    SHI_OUTPUT.write_text(json.dumps(shi, ensure_ascii=False) + "\n", encoding="utf-8")
    print(
        f"paddy fields={len(rows)} regions={len(set(regions))} shi_mean={shi['reference_default']['shi_mean']}"
    )
    print(f"grades={shi['reference_default']['grades']}")
    print(f"wrote {DIST_OUTPUT.name}, {SHI_OUTPUT.name}")
    print("토성 자료를 연결하려면 검증된 비공개 행 배열로 attach_texture.py --land-use paddy를 이어 실행하세요.")


if __name__ == "__main__":
    main()
