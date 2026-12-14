#!/usr/bin/env python3
"""Build the strict aggregate-only PADDY (논) snapshot for the observed research UI.

Mirror of build_observed_research_snapshot.py (밭) with the paddy differences:
  - reads the private paddy analysis tree by ABSOLUTE path (like scripts/build_paddy_artifacts.py);
  - never opens the source workbook, and reads only aggregate outputs + the de-identified
    analysis-ready CSV (region + pseudonymous PF-#### ids + measurement values, no PII);
  - validates against ObservedPaddyResearchSnapshot;
  - writes BOTH the private site_snapshot_paddy_v0_1.json AND the public aggregate
    frontend/public/observed-snapshot-paddy-v0.1.json (byte-identical redaction level as
    the upland public file — aggregates only, no row-level values, no PII).

There is no domain-diagnostics or management-metadata input for paddy v0.1 (skipped and
recorded in the run manifest); the per-indicator domain frequencies are therefore null.
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import os
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend" / "src"))

from soil_health.api.schemas.observed_research_paddy import (  # noqa: E402
    OBSERVED_PADDY_INDICATOR_CATALOG as CATALOG,
)
from soil_health.api.schemas.observed_research_paddy import (  # noqa: E402
    ObservedPaddyResearchSnapshot,
)

# Absolute private root (gitignored) — same pattern as scripts/build_paddy_artifacts.py.
PRIVATE_ROOT = ROOT / "storage" / "research-data"
DEFAULT_ANALYSIS = PRIVATE_ROOT / "analysis-paddy-v0.1"
DEFAULT_PRIVATE_OUTPUT = DEFAULT_ANALYSIS / "site_snapshot_paddy_v0_1.json"
DEFAULT_PUBLIC_OUTPUT = ROOT / "frontend" / "public" / "observed-snapshot-paddy-v0.1.json"

EXPECTED_SOURCE_SHA = "f647cb8273d5ee89dbea2def3919624abaf281661bcb8a90bb8438d42e1ae1f1"


class SnapshotBuildError(RuntimeError):
    pass


def load_json(path: Path) -> dict[str, Any]:
    if not path.is_file():
        raise SnapshotBuildError(f"required JSON file is missing: {path}")
    value = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(value, dict):
        raise SnapshotBuildError(f"expected a JSON object: {path}")
    return value


def load_csv(path: Path) -> list[dict[str, str]]:
    if not path.is_file():
        raise SnapshotBuildError(f"required CSV file is missing: {path}")
    with path.open(encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def csv_bool(value: str) -> bool:
    normalized = value.strip().lower()
    if normalized not in {"true", "false"}:
        raise SnapshotBuildError(f"expected CSV boolean, got {value!r}")
    return normalized == "true"


def optional_frequency(value: str) -> float | None:
    if value.strip() == "":
        return None
    return float(value)


def jaccard(left: list[str], right: list[str]) -> float:
    left_set, right_set = set(left), set(right)
    union = left_set | right_set
    if not union:
        raise SnapshotBuildError("indicator sets cannot both be empty")
    return len(left_set & right_set) / len(union)


def retained_component_count(result: dict[str, Any]) -> int:
    components = result.get("components")
    if not isinstance(components, list):
        raise SnapshotBuildError("PCA result components are missing")
    return sum(bool(component.get("retained")) for component in components)


def pearson(a: list[float], b: list[float]) -> float:
    n = len(a)
    ma, mb = sum(a) / n, sum(b) / n
    cov = sum((x - ma) * (y - mb) for x, y in zip(a, b, strict=True))
    va = math.sqrt(sum((x - ma) ** 2 for x in a))
    vb = math.sqrt(sum((y - mb) ** 2 for y in b))
    return cov / (va * vb) if va > 0 and vb > 0 else 0.0


def build_indicator_evidence(rows: list[dict[str, str]]) -> list[dict[str, Any]]:
    observed_ids = [row["indicator_id"] for row in rows]
    if len(observed_ids) != len(set(observed_ids)) or set(observed_ids) != set(CATALOG):
        raise SnapshotBuildError("indicator evidence must match the reviewed paddy catalog")
    evidence: list[dict[str, Any]] = []
    for row in rows:
        expected_name, expected_domain = CATALOG[row["indicator_id"]]
        if (row["display_name"], row["domain"]) != (expected_name, expected_domain):
            raise SnapshotBuildError(
                f"indicator label/domain changed outside the reviewed catalog: {row['indicator_id']}"
            )
        evidence.append(
            {
                "indicator_id": row["indicator_id"],
                "display_name": row["display_name"],
                "domain": row["domain"],
                "evidence_tier": row["evidence_tier"],
                "primary_selected": csv_bool(row["full_transformed_selected"]),
                "primary_bootstrap_frequency": float(row["full_transformed_frequency"]),
                "raw_selected": csv_bool(row["full_raw_selected"]),
                "raw_bootstrap_frequency": float(row["full_raw_frequency"]),
                "domain_transformed_frequency": optional_frequency(row["domain_transformed_frequency"]),
                "domain_raw_frequency": optional_frequency(row["domain_raw_frequency"]),
                "region_centered_selected": csv_bool(row["region_centered_selected"]),
                "region_centered_frequency": float(row["region_centered_frequency"]),
                "leave_one_region_selected_count": int(row["leave_one_region_selected_count_of_8"]),
                "regional_epsilon_squared": float(row["regional_epsilon_squared"]),
                "direction_status": row["direction_status"],
                "score_status": row["score_status"],
            }
        )
    return evidence


def build_snapshot(analysis_dir: Path) -> ObservedPaddyResearchSnapshot:
    contract = load_json(analysis_dir / "study_contract_paddy_v0_1.json")
    ingest = load_json(analysis_dir / "analysis_ready_manifest_paddy_v0_1.json")
    run_manifest = load_json(analysis_dir / "analysis_run_manifest_paddy_v0_1.json")
    comparison = load_json(analysis_dir / "pilot" / "pca_mds_pilot_comparison_paddy_v0_1.json")
    region_centered = load_json(
        analysis_dir / "pilot" / "pca_mds_region_centered_sensitivity_result_paddy_v0_1.json"
    )
    evidence_rows = load_csv(
        analysis_dir / "pilot" / "representative_indicator_evidence_paddy_v0_1.csv"
    )
    regional_rows = load_csv(
        analysis_dir / "regional_comparison" / "regional_omnibus_tests_paddy_v0_1.csv"
    )
    exclusion_rows = load_csv(analysis_dir / "complete_case_exclusion_log_paddy_v0_1.csv")
    all_rows = load_csv(analysis_dir / "analysis_ready_all_rows_paddy_v0_1.csv")
    complete_rows = load_csv(analysis_dir / "analysis_ready_pca_raw_complete_case_paddy_v0_1.csv")

    # --- provenance / integrity (no workbook access; rely on trusted ingest record) ---
    for run_id_field, result in (
        ("primary_run_id", comparison.get("primary", {})),
        ("raw_sensitivity_run_id", comparison.get("raw_sensitivity", {})),
        ("region_centered_run_id", region_centered),
    ):
        recorded = run_manifest.get(run_id_field)
        actual = result.get("run_id") if isinstance(result, dict) else None
        if not isinstance(actual, str) or not actual or recorded != actual:
            raise SnapshotBuildError(f"analysis run provenance mismatch: {run_id_field}")
    if run_manifest.get("analysis_status") != "exploratory_candidate_selection_completed":
        raise SnapshotBuildError("analysis run manifest is not in the reviewed status")
    if not isinstance(run_manifest.get("checks"), dict) or not all(run_manifest["checks"].values()):
        raise SnapshotBuildError("analysis run manifest contains a failed review check")
    source_hashes = {contract["source_workbook_sha256"], ingest["source_sha256"], EXPECTED_SOURCE_SHA}
    if len(source_hashes) != 1:
        raise SnapshotBuildError("source workbook hashes do not agree across manifests")
    if run_manifest.get("source_modified") or run_manifest.get("external_upload_performed"):
        raise SnapshotBuildError("source integrity or external-upload boundary is not satisfied")

    # --- cohort aggregates (derived from the de-identified analysis-ready CSV, no PII) ---
    total_samples = int(ingest["total_rows"])
    complete_case = int(ingest["complete_case_rows"])
    if len(all_rows) != total_samples or len(complete_rows) != complete_case:
        raise SnapshotBuildError("analysis-ready row counts disagree with the ingest manifest")
    stable_keys = {(row["region"], row["source_serial"]) for row in all_rows}
    if len(stable_keys) != total_samples:
        raise SnapshotBuildError("stable source keys (권역+시료번호) are not unique per row")
    candidate_ids = [item["id"] for item in ingest["candidate_indicators"]]
    duplicate_signatures = [tuple(row[cid] for cid in candidate_ids) for row in complete_rows]
    exact_duplicate_rows = len(duplicate_signatures) - len(set(duplicate_signatures))

    # --- QC (derived only from analysis-ready CSVs + ingest manifest) ---
    missing_cells = sum(
        len([token for token in row["missing_candidate_ids"].split("|") if token])
        for row in exclusion_rows
    )
    missing_rows = len(exclusion_rows)
    ec_measured = next(
        int(entry["measured_rows"])
        for entry in ingest["excluded_by_contract"]
        if entry["column"] == "EC"
    )
    bulk = [float(row["bulk_density"]) for row in complete_rows if row["porosity_pct_redundant_context"]]
    porosity = [
        float(row["porosity_pct_redundant_context"])
        for row in complete_rows
        if row["porosity_pct_redundant_context"]
    ]
    porosity_r = pearson(bulk, porosity)

    # --- analysis (pilot comparison + region-centered result) ---
    primary = comparison["primary"]
    raw = comparison["raw_sensitivity"]
    primary_components = [item for item in primary["components"] if item["retained"]]
    if not primary_components:
        raise SnapshotBuildError("primary PCA retained no components")
    primary_selected = list(primary["selected_indicators"])
    raw_selected = list(raw["selected_indicators"])
    region_selected = list(region_centered["selected_indicators"])

    regional_ids = [row["indicator_id"] for row in regional_rows]
    if len(regional_ids) != len(set(regional_ids)) or set(regional_ids) != set(CATALOG):
        raise SnapshotBuildError("regional effects must match the reviewed paddy catalog")
    regional_effects = [
        {
            "indicator_id": row["indicator_id"],
            "display_name": row["display_name"],
            "epsilon_squared": float(row["epsilon_squared"]),
            "bh_q": float(row["bh_q"]),
        }
        for row in regional_rows
    ]
    significant = sum(float(row["bh_q"]) <= 0.05 for row in regional_rows)
    permutations = {int(row["permutations"]) for row in regional_rows}
    if len(permutations) != 1:
        raise SnapshotBuildError("regional permutation counts are inconsistent")

    exclusion_reasons = {
        item["source_column"]: item["reason"] for item in contract["excluded_by_study_design"]
    }

    payload: dict[str, Any] = {
        "schema_version": "observed-paddy-site-snapshot-v0.1",
        "generated_at_utc": run_manifest["verified_at_utc"],
        "confidentiality": "private_local_aggregate",
        "project": {
            "project_id": "observed-paddy-2023-provisional",
            "name": "전국 유기농 논 토양건강 연구",
            "description": (
                "800개 독립 논 필지 시료에서 대표 토양건강 지표와 지수 개발 근거를 검토하는 관찰연구"
            ),
            "claim_type": "exploratory_indicator_selection",
            "validation_level": "exploratory",
        },
        "source": {
            "synthetic": False,
            "source_sha256": source_hashes.pop(),
            "source_modified": False,
            "external_upload_performed": False,
            "row_level_measurements_included": False,
        },
        "study_contract": {
            "analysis_unit_label": "한 논 필지의 독립 토양시료 1개",
            "independent_unit_confirmed": True,
            "external_sample_registry_available": bool(
                contract["source_tracking"]["external_sample_registry_available"]
            ),
            "same_measurement_method_all_rows": bool(
                contract["measurement_methods"]["same_method_for_all_rows"]
            ),
            "specific_method_names_available": bool(
                contract["measurement_methods"]["specific_method_names_present_in_workbook"]
            ),
            "excluded_by_design": [
                {"column_name": "미생물다양성", "reason": exclusion_reasons["미생물다양성"], "treated_as_missing": False},
                {"column_name": "EC", "reason": exclusion_reasons["EC"], "treated_as_missing": False},
            ],
            "metadata_limits": [
                {
                    "field": "sampling_year",
                    "status": "provisional",
                    "detail": "시트 표기 2023은 잠정이며 실제 채취연도로 확인되지 않음",
                },
                {"field": "sampling_depth", "status": "not_available", "detail": "현재 워크북에 채취 깊이가 없음"},
                {
                    "field": "management_system",
                    "status": "not_available",
                    "detail": "현재 워크북에 관리체계 구분 열이 없음",
                },
                # 주소·GPS는 비식별 계약상 원자료에 없고 시군 집계도 내지 않는다(cohort.localities=null,
                # 권역=도 단위). 화면 카피 규칙상 이 사유를 공개 아티팩트·화면 문구로 노출하지 않는다.
                {
                    "field": "measurement_method_names",
                    "status": "unconfirmed",
                    "detail": "워크북에 측정법 명칭이 없음; 균일 측정은 밭 v0.1 준용 가정",
                },
                {
                    "field": "ap_acronym_full_name",
                    "status": "unconfirmed",
                    "detail": "AP 효소 지표의 정확한 전체 명칭이 확인되지 않음",
                },
            ],
        },
        "cohort": {
            "total_samples": total_samples,
            "complete_case_samples": complete_case,
            "excluded_complete_case_samples": total_samples - complete_case,
            "regions": len(ingest["regions"]),
            "localities": None,
            "candidate_indicators": int(len(ingest["candidate_indicators"])),
            "land_use": "논",
            "exact_duplicate_rows": exact_duplicate_rows,
            "stable_source_keys": len(stable_keys),
        },
        "qc": {
            "status": "passed_with_review_flags",
            "missing_measurement_cells": missing_cells,
            "missing_measurement_rows": missing_rows,
            "issues": [
                {
                    "code": "ec_partial_measurement",
                    "label": "EC 부분 측정",
                    "count": total_samples - ec_measured,
                    "handling": "excluded_from_candidate_set",
                    "detail": (
                        f"800포장 중 {ec_measured}포장만 EC 측정 — 완전사례 붕괴 방지 위해 후보에서 제외, "
                        "ec_partial_context로 보존"
                    ),
                },
                {
                    "code": "candidate_measurement_missing",
                    "label": "후보 지표 결측",
                    "count": missing_rows,
                    "handling": "complete_case_exclusion_logged",
                    "detail": "결측을 대치하지 않고 1개 포장(urease 결측)을 완전사례 PCA에서만 제외함",
                },
                {
                    "code": "bulk_density_porosity_redundancy",
                    "label": "용적밀도·공극률 중복",
                    "count": 1,
                    "handling": "porosity_excluded_from_mds",
                    "detail": f"Pearson r={porosity_r:.5f}; 두 변수를 PCA에 동시에 투입하지 않음",
                },
            ],
        },
        "analysis": {
            "protocol_version": "pca-mds-observed-pilot-v0.1",
            "primary": {
                "run_id": primary["run_id"],
                "variant": "skewness_triggered_transform",
                "retained_component_count": len(primary_components),
                "cumulative_variance_ratio": float(primary_components[-1]["cumulative_variance_ratio"]),
                "selected_indicator_ids": primary_selected,
                "bootstrap": {
                    "iterations_requested": int(primary["bootstrap"]["iterations_requested"]),
                    "iterations_completed": int(primary["bootstrap"]["iterations_completed"]),
                    "iterations_failed": int(primary["bootstrap"]["iterations_failed"]),
                    "jaccard_median": float(primary["bootstrap"]["jaccard_median"]),
                    "domain_inclusion_frequency": {
                        key: float(value)
                        for key, value in primary["bootstrap"]["domain_inclusion_frequency"].items()
                    },
                },
            },
            "sensitivities": [
                {
                    "sensitivity_id": "raw_values",
                    "label": "원값 민감도",
                    "retained_component_count": len(
                        [item for item in raw["components"] if item["retained"]]
                    ),
                    "selected_indicator_ids": raw_selected,
                    "jaccard_with_primary": jaccard(primary_selected, raw_selected),
                },
                {
                    "sensitivity_id": "region_centered",
                    "label": "권역 중심화 민감도",
                    "retained_component_count": retained_component_count(region_centered),
                    "selected_indicator_ids": region_selected,
                    "jaccard_with_primary": jaccard(primary_selected, region_selected),
                },
            ],
            "consensus_indicator_ids": list(comparison["selected_set_intersection"]),
        },
        "indicator_evidence": build_indicator_evidence(evidence_rows),
        "regional_comparison": {
            "method": "permutation_kruskal_wallis",
            "permutations": permutations.pop(),
            "multiple_testing": "benjamini_hochberg_fdr",
            "tested_indicator_count": len(regional_rows),
            "significant_indicator_count": significant,
            "effects": regional_effects,
        },
        "gates": [
            {
                "gate_id": "shi_scoring",
                "label": "SHI 점수화",
                "status": "locked",
                "reason": "대표지표 방향성·점수곡선·가중치·기준분포가 확정되지 않음",
                "requirements": [
                    "지표별 건강 방향성 승인",
                    "비선형 점수곡선과 기준분포 결정",
                    "가중치 민감도 및 외부 타당화",
                ],
            },
            {
                "gate_id": "management_comparison",
                "label": "관리체계 비교",
                "status": "blocked",
                "reason": "현재 워크북에 관리체계 구분 변수가 없음",
                "requirements": ["800개 포장의 관리체계 입력 양식 보완", "비교계획 사전 확정"],
            },
            {
                "gate_id": "external_validation",
                "label": "외부 타당화",
                "status": "pending",
                "reason": "수량·품질·전문가 판정 또는 별도 표본이 없음",
                "requirements": ["독립 외부 준거 확보", "지역 외삽성 검증"],
            },
            {
                "gate_id": "operational_publication",
                "label": "운영 점수 공개",
                "status": "locked",
                "reason": "현재 결과는 탐색적 후보 선발이며 진단·등급·처방이 아님",
                "requirements": ["SHI 개발 게이트 통과", "개인정보·재식별 위험 검토"],
            },
        ],
        "downloads": {"reports_available": False, "management_template_available": False},
    }
    serialized = json.dumps(payload, ensure_ascii=False, allow_nan=False).encode("utf-8")
    return ObservedPaddyResearchSnapshot.model_validate_json(serialized, strict=True)


def write_json(path: Path, snapshot: ObservedPaddyResearchSnapshot) -> bytes:
    content = (
        json.dumps(snapshot.model_dump(mode="json"), ensure_ascii=False, indent=2, sort_keys=True) + "\n"
    ).encode("utf-8")
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_bytes(content)
    os.chmod(temporary, 0o600)
    os.replace(temporary, path)
    return content


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--analysis-dir", type=Path, default=DEFAULT_ANALYSIS)
    parser.add_argument("--private-output", type=Path, default=DEFAULT_PRIVATE_OUTPUT)
    parser.add_argument("--public-output", type=Path, default=DEFAULT_PUBLIC_OUTPUT)
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    private_output = args.private_output.expanduser().resolve()
    if private_output != PRIVATE_ROOT and PRIVATE_ROOT not in private_output.parents:
        raise SnapshotBuildError(f"refusing to write private snapshot outside private storage: {private_output}")
    snapshot = build_snapshot(args.analysis_dir.resolve())
    private_bytes = write_json(private_output, snapshot)
    # Public aggregate is byte-identical to the private snapshot (already redacted).
    public_output = args.public_output.expanduser().resolve()
    os.chmod(write_json_public(public_output, private_bytes), 0o644)
    result = {
        "status": "written",
        "private_path": str(private_output),
        "public_path": str(public_output),
        "size_bytes": len(private_bytes),
        "land_use": snapshot.cohort.land_use,
        "localities": snapshot.cohort.localities,
        "candidate_indicators": snapshot.cohort.candidate_indicators,
        "consensus_indicator_ids": list(snapshot.analysis.consensus_indicator_ids),
        "significant_regional": snapshot.regional_comparison.significant_indicator_count,
        "row_level_measurements_included": False,
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))


def write_json_public(path: Path, content: bytes) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_bytes(content)
    os.replace(temporary, path)
    return path


if __name__ == "__main__":
    main()
