#!/usr/bin/env python3
"""Build the DE-IDENTIFIED per-field value matrix for the distribution/preprocessing page.

The distribution page shows, for every candidate indicator, its observed distribution with
skewness/kurtosis and lets the researcher try outlier handling (Winsorize, IQR) and variable
transforms (log, Box-Cox, Yeo-Johnson) in the browser. That needs the raw measured values, so
this publishes a de-identified per-indicator value matrix:

  - all 22 candidate indicators (the 21 analysis indicators + 공극률/porosity), because dedup
    (dropping collinear indicators) is a later step, not here.
  - per-indicator arrays of the measured values only. No identifiers, no coordinates, no
    locality, no region — just numbers per indicator.

Output: ``frontend/public/distribution-fields-v0.1.json``.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_CSV = ROOT / "storage" / "research-data" / "analysis-v0.1" / "analysis_ready_pca_raw_complete_case_v0_1.csv"
DEFAULT_OUTPUT = ROOT / "frontend" / "public" / "distribution-fields-v0.1.json"
EVIDENCE_LIBRARY = ROOT / "frontend" / "public" / "evidence-library-v0.1.json"
SCHEMA_VERSION = "distribution-fields-v0.1"

# indicator key -> CSV column. Identity for the 21 analysis indicators; porosity is the
# redundant-context column kept for the pre-dedup distribution view.
CSV_COLUMN_OVERRIDE = {"porosity": "porosity_pct_redundant_context"}

DOMAIN_ORDER = {"physical": 0, "chemical": 1, "biological": 2}


def _load_indicator_meta() -> list[dict[str, Any]]:
    data = json.loads(EVIDENCE_LIBRARY.read_text(encoding="utf-8"))
    meta = [
        {
            "key": ind["key"],
            "display_name": ind["display_name"],
            "domain": ind["domain"],
            "mds_status": ind.get("mds_status"),
        }
        for ind in data["indicators"]
    ]
    meta.sort(key=lambda m: (DOMAIN_ORDER.get(m["domain"], 9), m["display_name"]))
    return meta


def build(csv_path: Path, generated_at_utc: str) -> dict[str, Any]:
    meta = _load_indicator_meta()
    keys = [m["key"] for m in meta]
    columns: dict[str, list[float]] = {key: [] for key in keys}
    raw_bytes = csv_path.read_bytes()
    # 재표집 군집 — 원자료의 locality(시군)를 '등장 순서 정수'로만 옮긴다.
    # 지역명·코드는 나가지 않고 '어느 행들이 같은 지역인가'라는 구조만 남는다. 이 구조가 없으면
    # 부트스트랩이 모든 완전사례 행을 독립으로 취급해 안정성을 실제보다 낙관적으로 보고한다.
    cluster_index: list[int] = []
    cluster_lookup: dict[str, int] = {}
    for row in csv.DictReader(raw_bytes.decode("utf-8-sig").splitlines()):
        locality = (row.get("locality") or "").strip()
        if locality not in cluster_lookup:
            cluster_lookup[locality] = len(cluster_lookup)
        cluster_index.append(cluster_lookup[locality])
        for key in keys:
            column_name = CSV_COLUMN_OVERRIDE.get(key, key)
            value = row.get(column_name)
            if value is None or value == "":
                continue
            try:
                number = float(value)
            except ValueError:
                continue
            if math.isfinite(number):
                columns[key].append(round(number, 4))
    if not any(columns.values()):
        raise SystemExit("no indicator values parsed")

    indicators = []
    values = []
    for m in meta:
        col = columns[m["key"]]
        indicators.append({**m, "n": len(col)})
        values.append(col)

    payload: dict[str, Any] = {
        "schema_version": SCHEMA_VERSION,
        "generated_at_utc": generated_at_utc,
        "status": "computed_v0.1",
        "confidentiality": "deidentified_indicator_values_no_pii",
        "note": "대표지표 후보 22개(공극률 포함)의 전처리 전 관측값입니다.",
        "candidate_indicators": len(indicators),
        "indicators": indicators,
        "values": values,
        "cluster_index": cluster_index,
        "cluster_count": len(cluster_lookup),
    }
    canonical = json.dumps(
        {k: v for k, v in payload.items() if k != "generated_at_utc"},
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    )
    payload["content_sha256"] = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
    payload["source_sha256"] = hashlib.sha256(raw_bytes).hexdigest()
    return payload


def main() -> None:
    parser = argparse.ArgumentParser(description="Build de-identified indicator distribution matrix")
    parser.add_argument("--csv", type=Path, default=DEFAULT_CSV)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--generated-at", default="1970-01-01T00:00:00Z")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()

    payload = build(args.csv, args.generated_at)
    if args.check:
        counts = ", ".join(f"{i['key']}={i['n']}" for i in payload["indicators"][:3])
        print(f"DIST OK: {payload['candidate_indicators']} indicators, e.g. {counts}, sha={payload['content_sha256'][:12]}")
        return
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n"
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(text, encoding="utf-8")
    print(f"wrote {args.output} ({len(text)} bytes, {payload['candidate_indicators']} indicators, sha={payload['content_sha256'][:12]})")


if __name__ == "__main__":
    main()
