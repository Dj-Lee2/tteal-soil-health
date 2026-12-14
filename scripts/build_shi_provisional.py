#!/usr/bin/env python3
"""Build the PROVISIONAL Soil Health Index (SHI) aggregate from private row-level data.

This computes a per-field SHI for the current complete-case organic-upland fields using the
transparent analysis-engine primitives, then writes ONLY aggregates (overall and by
province) to a public artifact. It publishes no row-level values and no PII.

Every scoring bound is either a published literature range or a documented cohort
percentile, and each indicator records its ``basis``. The artifact is published as
``status: computed_v0.1``; refinement of directions, bounds, weighting, and grade cuts is
tracked in ``method.refinement_items`` and handled by expert review outside this script.
Where Korea has no absolute upland standard (most physical/biological indicators), the
score is cohort-relative and flagged as such — it ranks fields within this cohort, it is
not an absolute health standard.

Output: ``frontend/public/shi-provisional-v0.1.json``.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import statistics
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "analysis_engine" / "src"))
sys.path.insert(0, str(ROOT / "backend" / "src"))

from soil_health.api.schemas.observed_research import (  # noqa: E402
    OBSERVED_INDICATOR_CATALOG,
)
from soil_mds.evaluation import (  # noqa: E402
    GradeBand,
    IndicatorScoreSpec,
    compute_index,
    grade_for,
)

PRIVATE_ROOT = ROOT / "storage" / "research-data"
DEFAULT_CSV = PRIVATE_ROOT / "analysis-v0.1" / "analysis_ready_pca_raw_complete_case_v0_1.csv"
DEFAULT_OUTPUT = ROOT / "frontend" / "public" / "shi-provisional-v0.1.json"
SCHEMA_VERSION = "shi-provisional-v0.1"

# Direction/curve per indicator (literature; same as the evidence library).
DIRECTION: dict[str, str] = {
    "ph": "optimum", "available_phosphorus": "optimum", "exchangeable_k": "optimum",
    "exchangeable_ca": "optimum", "exchangeable_mg": "optimum",
    "ec": "less", "bulk_density": "less", "soil_hardness": "less", "exchangeable_na": "less",
    "organic_matter": "more", "cation_exchange_capacity": "more", "total_nitrogen": "more",
    "water_stable_aggregates": "more", "water_holding_capacity": "more",
    "soil_respiration": "more", "microbial_biomass_carbon": "more",
    "microbial_biomass_nitrogen": "more", "dehydrogenase_activity": "more",
    "beta_glucosidase_activity": "more", "urease_activity": "more", "ap_activity": "more",
}

# Literature absolute bounds (unit-matched to the analysis CSV). Anything not here is
# scored cohort-relative (p5..p95) because Korea lacks an absolute upland standard for it.
# optimum: (opt_low, opt_high) literature plateau; ramp ends come from the cohort extremes.
# more/less: the literature target/limit is the far bound; the near bound is the cohort p5.
# 화학성 적정범위는 2026-11-16 흙토람(농촌진흥청 토양환경정보시스템) 밭 기준을 따른다.
# 원문 https://soil.rda.go.kr/soilact/composition.do
#   pH(1:5) 6.0–7.0 · OM 20–30 g/kg · 치환성 K 0.50–0.80 · Ca 5.0–6.0 · Mg 1.5–2.0 cmolc/kg · EC 2 이하
# 유효인산만 농촌진흥청 밭 적정범위(300–550 mg/kg)로 정정(2026-11-22 연구진 확인).
# 이전(v0.1)에는 비료사용처방 값(유효인산 150–550·Ca 5.0–7.0·Mg 1.5–2.5, OM 목표 25, EC 2.0 = 0점)을 썼다.
LIT_OPTIMUM: dict[str, tuple[float, float]] = {
    "ph": (6.0, 7.0),                    # 흙토람 밭 (1:5 H2O)
    "available_phosphorus": (300.0, 550.0),  # 농촌진흥청 밭 적정범위 (mg/kg)
    "exchangeable_k": (0.5, 0.8),        # 흙토람 밭 (cmolc/kg)
    "exchangeable_ca": (5.0, 6.0),       # 흙토람 밭 (cmolc/kg)
    "exchangeable_mg": (1.5, 2.0),       # 흙토람 밭 (cmolc/kg)
}
# less형 '한계값' — 이 값에서 0점(근원 제한 등). 근처 경계는 코호트 p5(만점).
LIT_LESS_UPPER: dict[str, float] = {
    "bulk_density": 1.6,   # SMAF 근원 제한 (g/cm³ = Mg/m³)
}
# less형 '적정 상한' — 이 값 이하는 모두 적정(만점), 넘으면 코호트 p95에서 0점까지 선형 감점.
LIT_LESS_THRESHOLD: dict[str, float] = {
    "ec": 2.0,             # 흙토람 밭 'EC 2 이하' (dS/m)
}
# more형 목표 — 이 값 이상 만점(넘어도 감점 없음). 근처 경계는 코호트 p5.
LIT_MORE_UPPER: dict[str, float] = {
    "organic_matter": 20.0,             # 흙토람 적정범위 20–30의 하한(유기물은 많을수록 좋은 지표로 봄)
    "cation_exchange_capacity": 10.0,   # 흙토람 적정 10–15의 하한부터 만점(상향형; 초과 감점 없음)
}


def less_threshold_bounds(threshold: float, p5: float, p95: float) -> tuple[float, float]:
    """'적정 상한' less형의 (만점 경계, 0점 경계). 0점 경계는 코호트 p95, p95가 상한 이하이면 상한 + (상한 − p5)."""
    zero = p95 if p95 > threshold else threshold + max(threshold - p5, threshold * 0.25)
    return threshold, zero

GRADE_BANDS = [
    GradeBand("매우 낮음", 0.0, 20.0),
    GradeBand("낮음", 20.0, 40.0),
    GradeBand("보통", 40.0, 60.0),
    GradeBand("높음", 60.0, 80.0),
    GradeBand("매우 높음", 80.0, 100.0),
]
GRADE_ORDER = [band.label for band in GRADE_BANDS]

METHOD_NOTE = (
    "지표 방향은 문헌(SMAF·NAAS 등) 근거입니다. 점수 기준은 화학성=국내 문헌 절대기준(NAAS·흙토람), "
    "물리·생물성=관측 분포 기준(5~95백분위)으로 산정했습니다. 가중치 균등, 단순가법 통합, 등급은 20점 간격 "
    "5구간입니다."
)


def _pct(sorted_vals: list[float], p: float) -> float:
    if not sorted_vals:
        raise SystemExit("empty column")
    idx = (len(sorted_vals) - 1) * p
    lo = int(idx)
    hi = min(lo + 1, len(sorted_vals) - 1)
    return sorted_vals[lo] + (sorted_vals[hi] - sorted_vals[lo]) * (idx - lo)


def _catalog_display(item: Any) -> tuple[str, str]:
    if isinstance(item, (list, tuple)):
        return str(item[0]), str(item[1])
    data = item.model_dump() if hasattr(item, "model_dump") else item
    return str(data.get("display_name")), str(data.get("domain"))


def _stats(values: list[float]) -> dict[str, float]:
    ordered = sorted(values)
    return {
        "n": len(ordered),
        "mean": round(statistics.fmean(ordered), 2),
        "median": round(_pct(ordered, 0.5), 2),
        "p25": round(_pct(ordered, 0.25), 2),
        "p75": round(_pct(ordered, 0.75), 2),
        "min": round(ordered[0], 2),
        "max": round(ordered[-1], 2),
    }


def _grade_counts(grades: list[str]) -> dict[str, int]:
    return {label: sum(1 for g in grades if g == label) for label in GRADE_ORDER}


def build_specs(columns: dict[str, list[float]]) -> tuple[list[IndicatorScoreSpec], list[dict[str, Any]]]:
    ids = list(OBSERVED_INDICATOR_CATALOG.keys())
    specs: list[IndicatorScoreSpec] = []
    meta: list[dict[str, Any]] = []
    for key in ids:
        display, domain = _catalog_display(OBSERVED_INDICATOR_CATALOG[key])
        col = sorted(columns[key])
        p5, p95 = _pct(col, 0.05), _pct(col, 0.95)
        curve = DIRECTION[key]
        if curve == "optimum":
            opt_low, opt_high = LIT_OPTIMUM[key]
            lower, upper = min(p5, opt_low), max(p95, opt_high)
            spec = IndicatorScoreSpec(key, domain, "optimum", lower, upper,
                                      optimum_low=opt_low, optimum_high=opt_high,
                                      basis="literature_hybrid")
        elif curve == "less" and key in LIT_LESS_UPPER:
            spec = IndicatorScoreSpec(key, domain, "less", p5, LIT_LESS_UPPER[key],
                                      basis="literature_hybrid")
        elif curve == "less" and key in LIT_LESS_THRESHOLD:
            full, zero = less_threshold_bounds(LIT_LESS_THRESHOLD[key], p5, p95)
            spec = IndicatorScoreSpec(key, domain, "less", full, zero, basis="literature_hybrid")
        elif curve == "more" and key in LIT_MORE_UPPER:
            spec = IndicatorScoreSpec(key, domain, "more", p5, LIT_MORE_UPPER[key],
                                      basis="literature_hybrid")
        else:
            spec = IndicatorScoreSpec(key, domain, curve, p5, p95, basis="cohort_relative")
        specs.append(spec)
        meta.append({
            "key": key, "display_name": display, "domain": domain,
            "direction": curve, "basis": spec.basis,
            "lower": round(spec.lower, 3), "upper": round(spec.upper, 3),
            "optimum_low": spec.optimum_low, "optimum_high": spec.optimum_high,
        })
    return specs, meta


def build(csv_path: Path, generated_at_utc: str) -> dict[str, Any]:
    ids = list(OBSERVED_INDICATOR_CATALOG.keys())
    rows: list[dict[str, float]] = []
    regions: list[str] = []
    columns: dict[str, list[float]] = {key: [] for key in ids}
    raw_bytes = csv_path.read_bytes()
    for row in csv.DictReader(raw_bytes.decode("utf-8-sig").splitlines()):
        try:
            values = {key: float(row[key]) for key in ids}
        except (KeyError, ValueError):
            continue
        rows.append(values)
        regions.append(row["region"])
        for key in ids:
            columns[key].append(values[key])
    if not rows:
        raise SystemExit("no complete-case rows parsed")

    specs, meta = build_specs(columns)

    field_index: list[float] = []
    field_grade: list[str] = []
    per_indicator_scores: dict[str, list[float]] = {key: [] for key in ids}
    for values in rows:
        result = compute_index(values, specs)  # equal weights
        field_index.append(result.index_0_100)
        field_grade.append(grade_for(result.index_0_100, GRADE_BANDS))
        for key, score in result.indicator_scores:
            per_indicator_scores[key].append(score)

    for item in meta:
        item["mean_score_0_1"] = round(statistics.fmean(per_indicator_scores[item["key"]]), 4)
        item["weight"] = round(1.0 / len(ids), 4)

    region_names = sorted(set(regions))
    regional = []
    for name in region_names:
        idxs = [field_index[i] for i, r in enumerate(regions) if r == name]
        grds = [field_grade[i] for i, r in enumerate(regions) if r == name]
        regional.append({"region": name, "shi": _stats(idxs), "grades": _grade_counts(grds)})

    payload: dict[str, Any] = {
        "schema_version": SCHEMA_VERSION,
        "generated_at_utc": generated_at_utc,
        "status": "computed_v0.1",
        "claim_type": "soil_health_index",
        "disclaimer": METHOD_NOTE,
        "method": {
            "scoring": "지표별 선형 점수(상향/하향/최적범위), 0-1",
            "weighting": "equal_indicator_weights",
            "integration": "additive_index(weighted mean) x 100",
            "grade_bands": [{"label": b.label, "lower": b.lower_0_100, "upper": b.upper_0_100}
                            for b in GRADE_BANDS],
            "basis_legend": {
                "literature_hybrid": "문헌 절대기준(NAAS·흙토람·SMAF) + 코호트 극단값 보조",
                "cohort_relative": "국내 절대기준 미비 → 관측 코호트 5~95백분위 관측 분포 기준",
            },
            "refinement_items": [
                "지표 방향·곡선", "물리·생물성 절대 기준분포(관측 분포 기준 대체)",
                "가중치(균등 vs 영역균형 vs PCA)", "등급 구간",
                "유효인산 등 과잉의 상한 처리",
            ],
        },
        "cohort": {"complete_case_fields": len(rows), "regions": len(region_names),
                   "candidate_indicators": len(ids)},
        "overall": {"shi": _stats(field_index), "grades": _grade_counts(field_grade)},
        "regional": regional,
        "indicators": meta,
        "confidentiality": "aggregate_only_no_pii",
    }
    canonical = json.dumps({k: v for k, v in payload.items() if k != "generated_at_utc"},
                           ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    payload["content_sha256"] = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
    payload["source_sha256"] = hashlib.sha256(raw_bytes).hexdigest()
    return payload


def main() -> None:
    parser = argparse.ArgumentParser(description="Build provisional SHI aggregate artifact")
    parser.add_argument("--csv", type=Path, default=DEFAULT_CSV)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--generated-at", default="1970-01-01T00:00:00Z")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()

    payload = build(args.csv, args.generated_at)
    text = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    if args.check:
        o = payload["overall"]["shi"]
        print(f"SHI OK: {payload['cohort']['complete_case_fields']} fields, "
              f"mean={o['mean']} median={o['median']} range=[{o['min']},{o['max']}], "
              f"grades={payload['overall']['grades']}, sha={payload['content_sha256'][:12]}")
        return
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(text, encoding="utf-8")
    print(f"wrote {args.output} ({len(text)} bytes, sha={payload['content_sha256'][:12]})")


if __name__ == "__main__":
    main()
