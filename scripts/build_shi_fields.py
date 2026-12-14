#!/usr/bin/env python3
"""Build the DE-IDENTIFIED per-field measurement matrix for the interactive SHI tool.

The interactive evaluation tool lets a researcher change the method (indicator set,
weighting, integration, grade cuts) and see the SHI recompute in the browser. That needs
per-field raw measurements, so this publishes a de-identified matrix:

  - complete-case fields x 21 raw indicator measurements (the browser scores them under
    the selected curve and threshold settings)
  - the province (``region``) label per field
  - indicator metadata and precomputed weight vectors (equal, domain-balanced)

It publishes NO identifiers (no row_id/sample_id/locality/address/gps/pnu/certification)
and NO dates. It does publish de-identified row-level measurements plus province because
interactive curve/threshold recomputation requires them. The default method (all indicators,
equal weights, additive, 20-pt bands) reproduces the provisional SHI mean, which is asserted
at build time.

Output: ``frontend/public/shi-fields-v0.1.json``.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT / "analysis_engine" / "src"))
sys.path.insert(0, str(ROOT / "backend" / "src"))

from build_shi_provisional import (
    DEFAULT_CSV,
    DIRECTION,
    GRADE_BANDS,
    LIT_LESS_THRESHOLD,
    LIT_LESS_UPPER,
    LIT_MORE_UPPER,
    LIT_OPTIMUM,
    METHOD_NOTE,
    _pct,
    build_specs,
    less_threshold_bounds,
)
from soil_health.api.schemas.observed_research import (
    OBSERVED_INDICATOR_CATALOG,
)
from soil_mds.evaluation import (
    additive_index,
    compute_index,
    effective_indicator_weights,
    equal_weights,
    grade_for,
)
from soil_mds.evaluation.shi import score_value

DEFAULT_OUTPUT = ROOT / "frontend" / "public" / "shi-fields-v0.1.json"
EVIDENCE_LIBRARY = ROOT / "frontend" / "public" / "evidence-library-v0.1.json"
SCHEMA_VERSION = "shi-fields-v0.1"

# 기준분포(관측 스코어링 기준) 버전. 관측 기준 점수화는 이 버전의 분포에 고정된다 —
# 코호트를 갱신해도 기준분포를 함께 갱신하지 않으면(--freeze-reference) 점수 기준이
# 조용히 바뀌지 않는다. 갱신은 이 문자열의 버전업으로만 한다.
# v0.2(2026-11-16): 화학성 문헌 기준을 흙토람 밭 적정범위로(유효인산·Ca·Mg·EC·OM). 관측 분포(코호트 백분위)는 v0.1과 같다.
REFERENCE_VERSION_DEFAULT = "밭 2025-07 코호트 · v0.2"

# Per-indicator spec fields that define the observed scoring reference. These are the
# fields --freeze-reference carries forward verbatim from a prior artifact.
REFERENCE_SPEC_FIELDS = (
    "default_basis",
    "cohort_spec",
    "literature_spec",
    "literature_note",
    "cohort_p5",
    "cohort_p95",
)

# Only these CSV columns are ever read. Identifiers/raw values are never copied out.
ALLOWED_META_COLUMNS = {"region"}


def _load_evidence() -> dict[str, list[dict[str, Any]]]:
    """Map each indicator key to its supporting literature (authors/year/title/DOI)."""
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


def _two_bases(
    key: str, curve: str, p5: float, p25: float, p75: float, p95: float
) -> tuple[dict[str, float], dict[str, float] | None, str | None]:
    """Return (cohort_spec, literature_spec_or_none, literature_note).

    Cohort spec uses observed percentiles (optimum -> IQR plateau). Literature spec uses the
    published absolute thresholds, and only exists where Korea has one for that indicator.
    """
    if curve == "optimum":
        cohort = {"lower": p5, "optLow": p25, "optHigh": p75, "upper": p95}
    else:
        cohort = {"lower": p5, "upper": p95, "optLow": p5, "optHigh": p95}
    lit: dict[str, float] | None = None
    note: str | None = None
    if curve == "optimum" and key in LIT_OPTIMUM:
        opt_low, opt_high = LIT_OPTIMUM[key]
        lit = {
            "lower": min(p5, opt_low),
            "optLow": opt_low,
            "optHigh": opt_high,
            "upper": max(p95, opt_high),
        }
        note = (
            f"농촌진흥청 밭 적정범위({opt_low:g}–{opt_high:g} mg/kg)"
            if key == "available_phosphorus"
            else f"최적범위 {opt_low}–{opt_high}"
        )
    elif curve == "less" and key in LIT_LESS_UPPER:
        upper = LIT_LESS_UPPER[key]
        lit = {"lower": p5, "upper": upper, "optLow": p5, "optHigh": upper}
        note = f"상한 {upper}"
    elif curve == "less" and key in LIT_LESS_THRESHOLD:
        full, zero = less_threshold_bounds(LIT_LESS_THRESHOLD[key], p5, p95)
        lit = {"lower": full, "upper": zero, "optLow": full, "optHigh": zero}
        note = f"적정 {full} 이하"
    elif curve == "more" and key in LIT_MORE_UPPER:
        upper = LIT_MORE_UPPER[key]
        lit = {"lower": p5, "upper": upper, "optLow": p5, "optHigh": upper}
        note = f"목표 {upper} 이상"
    cohort_r = {k: round(v, 4) for k, v in cohort.items()}
    lit_r = {k: round(v, 4) for k, v in lit.items()} if lit else None
    return cohort_r, lit_r, note


def _read_columns(
    csv_path: Path,
) -> tuple[list[dict[str, float]], list[str], dict[str, list[float]], bytes]:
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
    return rows, regions, columns, raw_bytes


def _read_texture_rows(csv_path: Path) -> list[dict[str, Any]] | None:
    """Read only de-identified texture/clay for the same complete-case order as _read_columns."""
    ids = list(OBSERVED_INDICATOR_CATALOG.keys())
    reader = csv.DictReader(csv_path.read_bytes().decode('utf-8-sig').splitlines())
    if not reader.fieldnames or 'texture' not in reader.fieldnames:
        return None
    result: list[dict[str, Any]] = []
    for row in reader:
        try:
            for key in ids: float(row[key])
        except (KeyError, ValueError):
            continue
        result.append({'texture': row['texture'], 'clay': row.get('clay')})
    return result


def _frozen_engine_spec(spec: Any, entry: dict[str, Any]) -> Any:
    """Rebuild one engine IndicatorScoreSpec from the frozen artifact's default-basis spec."""
    import dataclasses

    chosen = (
        entry["literature_spec"]
        if entry.get("default_basis") == "literature" and entry.get("literature_spec")
        else entry["cohort_spec"]
    )
    patch: dict[str, Any] = {
        "lower": float(chosen["lower"]),
        "upper": float(chosen["upper"]),
    }
    if spec.curve == "optimum":
        patch["optimum_low"] = float(chosen["optLow"])
        patch["optimum_high"] = float(chosen["optHigh"])
    return dataclasses.replace(spec, **patch)


def _load_reference(path: Path) -> tuple[str, dict[str, dict[str, Any]]]:
    """Load a prior artifact as the frozen scoring reference (기준분포 동결).

    Returns its reference_version and the per-indicator spec fields to carry forward.
    The raw matrix / regions / min·max always come from the *current* cohort; only the
    scoring reference (percentile-derived specs) stays pinned to the frozen version.
    """
    payload = json.loads(path.read_text(encoding="utf-8"))
    version = payload.get("reference_version")
    if not version:
        raise SystemExit(f"freeze-reference artifact has no reference_version: {path}")
    by_key: dict[str, dict[str, Any]] = {}
    for ind in payload["indicators"]:
        by_key[ind["key"]] = {field: ind.get(field) for field in REFERENCE_SPEC_FIELDS}
    return str(version), by_key


def build(
    csv_path: Path,
    generated_at_utc: str,
    reference_version: str = REFERENCE_VERSION_DEFAULT,
    freeze_reference: Path | None = None,
) -> dict[str, Any]:
    ids = list(OBSERVED_INDICATOR_CATALOG.keys())
    rows, regions, columns, raw_bytes = _read_columns(csv_path)
    specs, meta = build_specs(columns)

    frozen: dict[str, dict[str, Any]] | None = None
    if freeze_reference is not None:
        reference_version, frozen = _load_reference(freeze_reference)
        missing = [key for key in ids if key not in frozen]
        if missing:
            raise SystemExit(f"freeze-reference is missing indicators: {missing}")
        # The engine specs (default SHI, self-check) must score against the frozen
        # reference too — otherwise the advertised reference and the computed default
        # index silently diverge on a cohort refresh.
        specs = [
            _frozen_engine_spec(spec, frozen[key])
            for spec, key in zip(specs, ids, strict=True)
        ]

    # De-identified raw measurement matrix (no identifiers, no coordinates, no locality).
    raw_values = [[round(values[key], 4) for key in ids] for values in rows]

    field_index_equal = [compute_index(values, specs).index_0_100 for values in rows]

    # Precomputed weight vectors aligned to indicator order.
    domains = [item["domain"] for item in meta]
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

    # Self-check: default specs + equal weights + additive must reproduce the provisional SHI.
    equal_w = weighting_schemes["equal"]
    recomputed = [
        additive_index(
            [
                score_value(values[key], spec)
                for key, spec in zip(ids, specs, strict=True)
            ],
            equal_w,
        )
        * 100.0
        for values in rows
    ]
    ref_mean = round(sum(recomputed) / len(recomputed), 2)
    engine_mean = round(sum(field_index_equal) / len(field_index_equal), 2)
    if abs(ref_mean - engine_mean) > 0.05:
        raise SystemExit(
            f"self-check failed: matrix mean {ref_mean} != engine mean {engine_mean}"
        )

    grade_default = [
        {"label": b.label, "lower": b.lower_0_100, "upper": b.upper_0_100}
        for b in GRADE_BANDS
    ]
    grades_default = {b.label: 0 for b in GRADE_BANDS}
    for value in field_index_equal:
        grades_default[grade_for(value, GRADE_BANDS)] += 1

    evidence_by_key = _load_evidence()
    indicators_meta = []
    for item, key in zip(meta, ids, strict=True):
        col = sorted(columns[key])
        if frozen is not None:
            # 기준분포 동결: 점수화 기준(스펙·백분위)은 동결 아티팩트에서 그대로 가져오고,
            # 실측 범위(min/max)와 행 자료만 현재 코호트를 따른다.
            reference_fields = frozen[key]
        else:
            p5, p25, p75, p95 = (
                _pct(col, 0.05),
                _pct(col, 0.25),
                _pct(col, 0.75),
                _pct(col, 0.95),
            )
            curve = DIRECTION[key]
            cohort_spec, literature_spec, literature_note = _two_bases(
                key, curve, p5, p25, p75, p95
            )
            reference_fields = {
                "default_basis": "literature"
                if literature_spec is not None
                else "cohort",
                "cohort_spec": cohort_spec,
                "literature_spec": literature_spec,
                "literature_note": literature_note,
                "cohort_p5": round(p5, 4),
                "cohort_p95": round(p95, 4),
            }
        indicators_meta.append(
            {
                "key": item["key"],
                "display_name": item["display_name"],
                "domain": item["domain"],
                "direction": item["direction"],
                **reference_fields,
                "cohort_min": round(col[0], 4),
                "cohort_max": round(col[-1], 4),
                "evidence": evidence_by_key.get(key, []),
            }
        )

    payload: dict[str, Any] = {
        "schema_version": SCHEMA_VERSION,
        "generated_at_utc": generated_at_utc,
        "reference_version": reference_version,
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
    canonical = json.dumps(
        {k: v for k, v in payload.items() if k != "generated_at_utc"},
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    )
    payload["content_sha256"] = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
    payload["source_sha256"] = hashlib.sha256(raw_bytes).hexdigest()
    texture_rows = _read_texture_rows(csv_path)
    if texture_rows is not None:
        from attach_texture import attach
        payload = attach(payload, texture_rows)
    return payload


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Build de-identified per-field measurement matrix"
    )
    parser.add_argument("--csv", type=Path, default=DEFAULT_CSV)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--generated-at", default="1970-01-01T00:00:00Z")
    parser.add_argument("--check", action="store_true")
    parser.add_argument(
        "--reference-version",
        default=REFERENCE_VERSION_DEFAULT,
        help="관측 기준분포 버전 표기 (새 기준분포를 선언할 때만 바꾼다)",
    )
    parser.add_argument(
        "--freeze-reference",
        type=Path,
        default=None,
        help="기존 아티팩트 경로 — 코호트를 갱신하되 점수화 기준분포(스펙·백분위)는 이 아티팩트에 동결",
    )
    args = parser.parse_args()

    payload = build(
        args.csv,
        args.generated_at,
        reference_version=args.reference_version,
        freeze_reference=args.freeze_reference,
    )
    ref = payload["reference_default"]
    if args.check:
        print(
            f"FIELDS OK: {payload['cohort']['complete_case_fields']} fields x "
            f"{payload['cohort']['candidate_indicators']} measurements, default mean={ref['shi_mean']}, "
            f"grades={ref['grades']}, sha={payload['content_sha256'][:12]}"
        )
        return
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n"
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(text, encoding="utf-8")
    print(
        f"wrote {args.output} ({len(text)} bytes, default mean={ref['shi_mean']}, sha={payload['content_sha256'][:12]})"
    )


if __name__ == "__main__":
    main()
