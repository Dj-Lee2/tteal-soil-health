#!/usr/bin/env python3
"""문헌 기준값만 바꿔 기준 아티팩트를 다시 만든다(원자료 CSV 없이).

기준 아티팩트(shi-fields·shi-provisional)는 원자료 CSV에서 만들지만, 원자료는 승인된 저장소에만 있다.
문헌 기준값(흙토람 적정범위 등)만 바뀌고 관측 분포(코호트 백분위)는 그대로일 때는, 아티팩트에 이미 있는
- 동결된 코호트 백분위(cohort_p5·cohort_p95·cohort_spec)와
- 비식별 측정 행렬(raw_values·regions)
만으로 같은 결과를 낸다. 문헌 기준은 build_shi_provisional·build_paddy_artifacts의 상수에서 다시 계산하고,
기본 SHI(reference_default)·provisional 집계는 분석 엔진으로 다시 계산한다. source_sha256(원자료 해시)은 그대로 둔다.

사용: uv run --project backend python scripts/rebase_literature_reference.py [--check]
"""

from __future__ import annotations

import argparse
import hashlib
import json
import statistics
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT / "analysis_engine" / "src"))
sys.path.insert(0, str(ROOT / "backend" / "src"))

import build_paddy_artifacts as paddy
import build_shi_provisional as prov
from build_shi_fields import REFERENCE_VERSION_DEFAULT, _two_bases
from soil_mds.evaluation import (
    IndicatorScoreSpec,
    compute_index,
    grade_for,
)

PUBLIC = ROOT / "frontend" / "public"


def _canonical_sha(payload: dict[str, Any]) -> str:
    canonical = json.dumps(
        {k: v for k, v in payload.items() if k not in ("generated_at_utc", "content_sha256", "source_sha256")},
        ensure_ascii=False, sort_keys=True, separators=(",", ":"),
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _paddy_literature(key: str, curve: str, p5: float, p95: float) -> tuple[dict[str, float] | None, str | None]:
    """build_paddy_artifacts.py의 문헌 기준 규칙과 같다."""
    if curve == "optimum" and key in paddy.LIT_OPTIMUM:
        lo, hi = paddy.LIT_OPTIMUM[key]
        lit = {"lower": min(p5, lo), "optLow": lo, "optHigh": hi, "upper": max(p95, hi)}
        return {k: round(v, 4) for k, v in lit.items()}, f"최적범위 {lo}–{hi}"
    if curve == "more" and key in paddy.LIT_MORE_UPPER:
        t = paddy.LIT_MORE_UPPER[key]
        lit = {"lower": min(p5, t), "upper": t, "optLow": min(p5, t), "optHigh": t}
        return {k: round(v, 4) for k, v in lit.items()}, f"목표 {t} 이상"
    return None, None


def _engine_specs(payload: dict[str, Any]) -> list[IndicatorScoreSpec]:
    specs = []
    for ind in payload["indicators"]:
        chosen = ind["literature_spec"] if ind["default_basis"] == "literature" and ind["literature_spec"] else ind["cohort_spec"]
        curve = ind["direction"]
        basis = "literature_hybrid" if chosen is ind["literature_spec"] else "cohort_relative"
        kwargs: dict[str, Any] = {}
        if curve == "optimum":
            kwargs = {"optimum_low": float(chosen["optLow"]), "optimum_high": float(chosen["optHigh"])}
        specs.append(IndicatorScoreSpec(ind["key"], ind["domain"], curve, float(chosen["lower"]), float(chosen["upper"]),
                                        basis=basis, **kwargs))
    return specs


def rebase_fields(path: Path, land: str) -> tuple[dict[str, Any], list[IndicatorScoreSpec], list[dict[str, float]]]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    for ind in payload["indicators"]:
        key, curve = ind["key"], ind["direction"]
        p5, p95 = float(ind["cohort_p5"]), float(ind["cohort_p95"])
        if land == "upland":
            cs = ind["cohort_spec"]
            _, lit, note = _two_bases(key, curve, p5, float(cs["optLow"]), float(cs["optHigh"]), p95)
        else:
            lit, note = _paddy_literature(key, curve, p5, p95)
        ind["literature_spec"] = lit
        ind["literature_note"] = note
        ind["default_basis"] = "literature" if lit is not None else "cohort"
    keys = [ind["key"] for ind in payload["indicators"]]
    rows = [dict(zip(keys, map(float, r), strict=True)) for r in payload["raw_values"]]
    specs = _engine_specs(payload)
    index = [compute_index(values, specs).index_0_100 for values in rows]
    grades = {b.label: 0 for b in prov.GRADE_BANDS}
    for value in index:
        grades[grade_for(value, prov.GRADE_BANDS)] += 1
    payload["reference_default"]["shi_mean"] = round(sum(index) / len(index), 2)
    payload["reference_default"]["grades"] = grades
    payload["reference_version"] = REFERENCE_VERSION_DEFAULT if land == "upland" else paddy.REFERENCE_VERSION_PADDY
    payload["content_sha256"] = _canonical_sha(payload)
    return payload, specs, rows


def rebase_provisional(path: Path, fields: dict[str, Any], specs: list[IndicatorScoreSpec], rows: list[dict[str, float]]) -> dict[str, Any]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    regions = fields["regions"]
    keys = [ind["key"] for ind in fields["indicators"]]
    field_index, field_grade = [], []
    per: dict[str, list[float]] = {k: [] for k in keys}
    for values in rows:
        r = compute_index(values, specs)
        field_index.append(r.index_0_100)
        field_grade.append(grade_for(r.index_0_100, prov.GRADE_BANDS))
        for k, s in r.indicator_scores:
            per[k].append(s)
    by_key = {spec.indicator_id: spec for spec in specs}
    for item in payload["indicators"]:
        spec = by_key[item["key"]]
        item.update({"basis": spec.basis, "lower": round(spec.lower, 3), "upper": round(spec.upper, 3),
                     "optimum_low": spec.optimum_low, "optimum_high": spec.optimum_high,
                     "mean_score_0_1": round(statistics.fmean(per[item["key"]]), 4)})
    payload["overall"] = {"shi": prov._stats(field_index), "grades": prov._grade_counts(field_grade)}
    payload["regional"] = [
        {"region": name, "shi": prov._stats([field_index[i] for i, r in enumerate(regions) if r == name]),
         "grades": prov._grade_counts([field_grade[i] for i, r in enumerate(regions) if r == name])}
        for name in sorted(set(regions))
    ]
    payload["content_sha256"] = _canonical_sha(payload)
    return payload


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="쓰지 않고 결과만 보여 준다")
    args = parser.parse_args()
    up, specs, rows = rebase_fields(PUBLIC / "shi-fields-v0.1.json", "upland")
    # Paddy's reference (including texture-specific bulk density) is unaffected.
    pd = json.loads((PUBLIC / "shi-fields-paddy-v0.1.json").read_text(encoding="utf-8"))
    provisional_path = PUBLIC / "shi-provisional-v0.1.json"
    pv = rebase_provisional(provisional_path, up, specs, rows)
    if "textures" in up:
        # Reuse the published, already row-aligned texture data; never load private input.
        from attach_texture import attach, provisional

        up = attach(up, up["textures"], "upland")
        pv = provisional(up, pv)
    if args.check:
        for name, expected in (("shi-fields-v0.1.json", up),
                               ("shi-fields-paddy-v0.1.json", pd),
                               ("shi-provisional-v0.1.json", pv)):
            if json.loads((PUBLIC / name).read_text(encoding="utf-8")) != expected:
                raise SystemExit(f"{name}: 공개 아티팩트와 재계산 결과가 다릅니다.")
    # 각 빌드 스크립트와 같은 쓰기 형식(밭 fields: 압축, provisional: 들여쓰기 2).
    # 논 파일은 대상이 아니므로 바이트 단위로도 유지한다.
    outputs = (
        ("shi-fields-v0.1.json", up, {"separators": (",", ":")}),
        ("shi-provisional-v0.1.json", pv, {"indent": 2}),
    )
    for name, payload, fmt in outputs:
        summary = payload.get("reference_default") or payload["overall"]["shi"]
        print(f"{name}: {payload.get('reference_version', '')} {summary} sha={payload['content_sha256'][:12]}")
        if not args.check:
            (PUBLIC / name).write_text(json.dumps(payload, ensure_ascii=False, **fmt) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
