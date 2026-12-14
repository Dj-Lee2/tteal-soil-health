#!/usr/bin/env python3
"""Attach row-aligned, de-identified texture to published upland or paddy fields.

Usage: uv run --project backend python scripts/attach_texture.py --land-use paddy --texture /private/path.json
The input contains {texture,sand,silt,clay}; ONLY normalized texture and clay % leave this
process. Input must already have been row-matched to the public measurement matrix.
"""

from __future__ import annotations

import argparse
import json
import statistics
import sys
from dataclasses import replace
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT / "analysis_engine" / "src"))
sys.path.insert(0, str(ROOT / "backend" / "src"))
from rebase_literature_reference import _canonical_sha, _engine_specs  # noqa: E402
import build_shi_provisional as prov  # noqa: E402
from soil_mds.evaluation import compute_index, grade_for  # noqa: E402

PUBLIC = ROOT / "frontend" / "public"
TEXTURES = {
    "sand",
    "loamy_sand",
    "sandy_loam",
    "loam",
    "silt",
    "silt_loam",
    "sandy_clay_loam",
    "clay_loam",
    "silty_clay_loam",
    "sandy_clay",
    "silty_clay",
    "clay",
}
KOREAN_TEXTURES = dict(
    zip(
        (
            "사토",
            "양질사토",
            "사양토",
            "양토",
            "미사토",
            "미사질양토",
            "사질식양토",
            "식양토",
            "미사질식양토",
            "사질식토",
            "미사질식토",
            "식토",
        ),
        (
            "sand",
            "loamy_sand",
            "sandy_loam",
            "loam",
            "silt",
            "silt_loam",
            "sandy_clay_loam",
            "clay_loam",
            "silty_clay_loam",
            "sandy_clay",
            "silty_clay",
            "clay",
        ),
        strict=True,
    )
)


def _texture_group(texture: str) -> str:
    if texture in ("sand", "loamy_sand", "sandy_loam"):
        return "coarse"
    if texture in ("loam", "silt_loam", "silt", "sandy_clay_loam"):
        return "medium"
    return "fine"


def _percentile(values: list[float], fraction: float) -> float:
    ordered = sorted(values)
    position = (len(ordered) - 1) * fraction
    low = int(position)
    return ordered[low] + (ordered[min(low + 1, len(ordered) - 1)] - ordered[low]) * (
        position - low
    )


def _group_bounds(
    values: list[float], textures: list[dict[str, Any]]
) -> dict[str, tuple[float, float]]:
    groups: dict[str, tuple[float, float]] = {}
    for group in ("coarse", "medium", "fine"):
        subset = [
            value
            for value, item in zip(values, textures, strict=True)
            if _texture_group(item["texture"]) == group
        ]
        used = subset if len(subset) >= 30 else values
        groups[group] = (_percentile(used, 0.05), _percentile(used, 0.95))
    return groups


def _bulk_bounds(texture: str, clay: float | None) -> tuple[float, float]:
    if texture in ("sand", "loamy_sand"):
        return (1.6, 1.8)
    if texture in ("sandy_loam", "loam"):
        return (1.4, 1.8)
    if texture in ("sandy_clay_loam", "clay_loam", "silt", "silt_loam"):
        return (1.4, 1.75)
    if texture == "silty_clay_loam":
        return (1.4, 1.65)
    if texture == "clay" and clay is not None and clay > 45:
        return (1.1, 1.47)
    return (1.1, 1.58)


def attach(
    payload: dict[str, Any], private: list[dict[str, Any]], land_use: str = "upland"
) -> dict[str, Any]:
    if land_use not in ("upland", "paddy"):
        raise ValueError("토지이용은 upland 또는 paddy여야 합니다.")
    if len(private) != len(payload["raw_values"]) or len(payload["regions"]) != len(
        private
    ):
        raise ValueError("토성 배열 행 수가 공개 측정값과 다릅니다.")
    if not all(isinstance(item, dict) and "texture" in item for item in private):
        raise ValueError("토성 열이 없습니다.")
    textures = []
    for item in private:
        texture = KOREAN_TEXTURES.get(
            str(item["texture"]).strip(),
            str(item["texture"]).strip().lower().replace(" ", "_").replace("-", "_"),
        )
        raw_clay = item.get("clay")
        clay = None if raw_clay is None or raw_clay == "" else float(raw_clay)
        if texture not in TEXTURES or (clay is not None and not (0 <= clay <= 100)):
            raise ValueError("토성 분류 또는 점토율이 유효하지 않습니다.")
        if texture == "clay" and clay is None:
            raise ValueError("식토는 점토 45% 구분에 필요한 점토율이 있어야 합니다.")
        textures.append(
            {"texture": texture, "clay": round(clay, 4) if clay is not None else None}
        )
    result = dict(payload)
    result["textures"] = textures
    result["indicators"] = [dict(item) for item in payload["indicators"]]
    bulk = next(item for item in result["indicators"] if item["key"] == "bulk_density")
    bulk["default_basis"] = "cohort" if land_use == "paddy" else "literature"
    bulk["literature_spec"] = {
        "lower": 1.4,
        "upper": 1.8,
        "optLow": 1.4,
        "optHigh": 1.8,
    }
    bulk["literature_note"] = (
        "USDA NRCS 토성별 기준(밭작물 기준, 논 적용 주의)"
        if land_use == "paddy"
        else "USDA NRCS 토성별 기준"
    )
    from build_shi_fields import _load_evidence

    bulk["evidence"] = _load_evidence().get("bulk_density", [])
    keys = [item["key"] for item in result["indicators"]]
    bulk_index = keys.index("bulk_density")
    group_bounds = (
        _group_bounds(
            [float(row[bulk_index]) for row in result["raw_values"]], textures
        )
        if land_use == "paddy"
        else None
    )
    specs = _engine_specs(result)
    scores: dict[str, list[float]] = {key: [] for key in keys}
    indices: list[float] = []
    grades: list[str] = []
    for values, texture in zip(result["raw_values"], textures, strict=True):
        lo, hi = (
            group_bounds[_texture_group(texture["texture"])]
            if group_bounds
            else _bulk_bounds(texture["texture"], texture["clay"])
        )
        row_specs = [*specs]
        row_specs[bulk_index] = replace(specs[bulk_index], lower=lo, upper=hi)
        measured = dict(zip(keys, map(float, values), strict=True))
        report = compute_index(measured, row_specs)
        indices.append(report.index_0_100)
        grades.append(grade_for(report.index_0_100, prov.GRADE_BANDS))
        for key, value in report.indicator_scores:
            scores[key].append(value)
    result["reference_default"] = {
        **payload["reference_default"],
        "shi_mean": round(statistics.fmean(indices), 2),
        "grades": prov._grade_counts(grades),
    }
    result["content_sha256"] = _canonical_sha(result)
    return result


def provisional(fields: dict[str, Any], old: dict[str, Any]) -> dict[str, Any]:
    """Rebuild the published aggregate with row-specific bulk specs (same scoring as attach)."""
    result = dict(old)
    result["indicators"] = [dict(item) for item in old["indicators"]]
    keys = [item["key"] for item in fields["indicators"]]
    bulk_index = keys.index("bulk_density")
    group_bounds = (
        _group_bounds(
            [float(row[bulk_index]) for row in fields["raw_values"]], fields["textures"]
        )
        if fields["indicators"][bulk_index]["default_basis"] == "cohort"
        else None
    )
    specs = _engine_specs(fields)
    indices: list[float] = []
    grades: list[str] = []
    scores: dict[str, list[float]] = {key: [] for key in keys}
    for values, texture in zip(fields["raw_values"], fields["textures"], strict=True):
        lo, hi = (
            group_bounds[_texture_group(texture["texture"])]
            if group_bounds
            else _bulk_bounds(texture["texture"], texture["clay"])
        )
        row_specs = [*specs]
        row_specs[bulk_index] = replace(specs[bulk_index], lower=lo, upper=hi)
        report = compute_index(
            dict(zip(keys, map(float, values), strict=True)), row_specs
        )
        indices.append(report.index_0_100)
        grades.append(grade_for(report.index_0_100, prov.GRADE_BANDS))
        for key, score in report.indicator_scores:
            scores[key].append(score)
    for ind in result["indicators"]:
        key = ind["key"]
        if key == "bulk_density":
            ind.update(
                basis="cohort_texture_cash"
                if group_bounds
                else "literature_texture_nrcs",
                lower=None,
                upper=None,
                optimum_low=None,
                optimum_high=None,
            )
        ind["mean_score_0_1"] = round(statistics.fmean(scores[key]), 4)
    result["overall"] = {
        "shi": prov._stats(indices),
        "grades": prov._grade_counts(grades),
    }
    result["regional"] = [
        {
            "region": region,
            "shi": prov._stats(
                [indices[i] for i, r in enumerate(fields["regions"]) if r == region]
            ),
            "grades": prov._grade_counts(
                [grades[i] for i, r in enumerate(fields["regions"]) if r == region]
            ),
        }
        for region in sorted(set(fields["regions"]))
    ]
    result["content_sha256"] = _canonical_sha(result)
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--land-use", choices=("upland", "paddy"), default="upland")
    parser.add_argument(
        "--texture",
        type=Path,
        required=True,
        help="행 대응을 검증한 비공개 토성 배열 JSON",
    )
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    fields_path = PUBLIC / (
        "shi-fields-paddy-v0.1.json"
        if args.land_use == "paddy"
        else "shi-fields-v0.1.json"
    )
    source = json.loads(fields_path.read_text(encoding="utf-8"))
    fields = attach(
        source, json.loads(args.texture.read_text(encoding="utf-8")), args.land_use
    )
    provisional_path = (
        PUBLIC / "shi-provisional-v0.1.json" if args.land_use == "upland" else None
    )
    provisional_payload = (
        provisional(fields, json.loads(provisional_path.read_text(encoding="utf-8")))
        if provisional_path
        else None
    )
    print(
        f"{len(fields['textures'])} rows; mean={fields['reference_default']['shi_mean']}, grades={fields['reference_default']['grades']}, sha={fields['content_sha256'][:12]}"
    )
    if args.check:
        if fields != source or (
            provisional_path
            and provisional_payload
            != json.loads(provisional_path.read_text(encoding="utf-8"))
        ):
            raise SystemExit("공개 아티팩트와 재계산 결과가 다릅니다.")
    else:
        fields_path.write_text(
            json.dumps(fields, ensure_ascii=False, separators=(",", ":")) + "\n",
            encoding="utf-8",
        )
        if provisional_path and provisional_payload:
            provisional_path.write_text(
                json.dumps(provisional_payload, ensure_ascii=False, indent=2) + "\n",
                encoding="utf-8",
            )


if __name__ == "__main__":
    main()
