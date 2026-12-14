#!/usr/bin/env python3
"""Build a strict aggregate-only snapshot for the local observed research UI.

The script intentionally reads only manifests, QC issue counts, and aggregate analysis
outputs. It never reads the source workbook or analysis-ready row-level measurement files.
The output is restricted to the git-ignored private storage tree.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import re
import sys
import zipfile
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend" / "src"))

from soil_health.api.schemas.observed_research import (
    OBSERVED_INDICATOR_CATALOG as INDICATOR_CATALOG,
)
from soil_health.api.schemas.observed_research import (
    ObservedResearchSnapshot,
)

PRIVATE_ROOT = Path(
    os.environ.get("SOIL_HEALTH_PRIVATE_ROOT", ROOT / "storage" / "research-data")
).resolve()
DEFAULT_ANALYSIS = PRIVATE_ROOT / "analysis-v0.1"
DEFAULT_AUDIT = PRIVATE_ROOT / "audit-2026-08-24-upland-2025-07"
DEFAULT_OUTPUT = DEFAULT_ANALYSIS / "site_snapshot_v0_1.json"
DEFAULT_REPORT_OUTPUT = DEFAULT_ANALYSIS / "site_reports_v0_1.zip"

SAFE_REPORT_FILES = {
    "research_design_v0_1.md": "01_research_design.md",
    "qc_addendum_user_confirmed_2026-08-24.md": "02_qc_addendum.md",
    "pilot/pca_mds_pilot_report_v0_1.md": "03_pca_mds_pilot_report.md",
    "pilot/pca_mds_region_centered_sensitivity_report_v0_1.md": (
        "04_region_centered_sensitivity.md"
    ),
    "pilot/representative_indicator_shortlist_v0_1.md": (
        "05_representative_indicator_shortlist.md"
    ),
    "pilot/domain_diagnostics/domain_diagnostic_report_v0_1.md": (
        "06_domain_diagnostic_report.md"
    ),
    "regional_comparison/regional_comparison_report_v0_1.md": (
        "07_regional_comparison_report.md"
    ),
    "study_contract_v0_1.json": "08_study_contract.json",
}
REPORT_CONTENT_FORBIDDEN = (
    re.compile(rb"\bUF-\d{4}\b"),
    re.compile(rb"/" + rb"home/"),
    re.compile(rb"certification_number\s*[:=]\s*[\"']?\d", re.IGNORECASE),
)
EXPECTED_ANALYSIS_RUN_CHECKS = frozenset(
    {
        "source_hash_unchanged",
        "all_rows_824",
        "complete_rows_814",
        "complete_case_exclusions_10",
        "unique_pseudonymous_ids",
        "candidate_indicators_21",
        "study_design_exclusions_absent",
        "complete_file_has_no_candidate_blanks",
        "primary_bootstrap_1000_no_failures",
        "raw_bootstrap_1000_no_failures",
        "region_centered_bootstrap_1000_no_failures",
        "six_domain_runs_1000_no_failures",
        "regional_tests_21",
        "management_template_824",
        "no_operational_score_columns",
    }
)
EXPECTED_ANALYSIS_RUN_STATUS = {
    "manifest_version": "observed-upland-analysis-run-v0.2",
    "analysis_status": "exploratory_candidate_selection_completed",
    "management_comparison_status": "blocked_pending_management_metadata_harmonization",
    "shi_status": "not_scored_pending_direction_threshold_weight_validation",
}
REVIEWED_REPORT_ARTIFACTS = frozenset(
    {
        *SAFE_REPORT_FILES,
        "pilot/representative_indicator_evidence_v0_1.csv",
        "regional_comparison/regional_omnibus_tests_v0_1.csv",
    }
)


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


def jaccard(left: list[str], right: list[str]) -> float:
    left_set = set(left)
    right_set = set(right)
    union = left_set | right_set
    if not union:
        raise SnapshotBuildError("indicator sets cannot both be empty")
    return len(left_set & right_set) / len(union)


def retained_component_count(result: dict[str, Any]) -> int:
    components = result.get("components")
    if not isinstance(components, list):
        raise SnapshotBuildError("PCA result components are missing")
    return sum(bool(component.get("retained")) for component in components)


def validate_analysis_run_provenance(
    run_manifest: dict[str, Any],
    comparison: dict[str, Any],
    region_centered: dict[str, Any],
) -> tuple[dict[str, Any], dict[str, Any]]:
    for field, expected in EXPECTED_ANALYSIS_RUN_STATUS.items():
        if run_manifest.get(field) != expected:
            raise SnapshotBuildError(f"analysis run manifest has an unreviewed {field}")

    checks = run_manifest.get("checks")
    if not isinstance(checks, dict) or set(checks) != EXPECTED_ANALYSIS_RUN_CHECKS:
        raise SnapshotBuildError(
            "analysis run manifest checks changed or are incomplete"
        )
    if any(value is not True for value in checks.values()):
        raise SnapshotBuildError("analysis run manifest contains a failed review check")

    primary = comparison.get("primary")
    raw = comparison.get("raw_sensitivity")
    if not isinstance(primary, dict) or not isinstance(raw, dict):
        raise SnapshotBuildError("primary/raw aggregate analysis results are missing")
    expected_run_ids = {
        "primary_run_id": primary.get("run_id"),
        "raw_sensitivity_run_id": raw.get("run_id"),
        "region_centered_run_id": region_centered.get("run_id"),
    }
    if any(
        not isinstance(run_id, str) or not run_id
        for run_id in expected_run_ids.values()
    ):
        raise SnapshotBuildError("aggregate analysis output run IDs are missing")
    for field, run_id in expected_run_ids.items():
        if run_manifest.get(field) != run_id:
            raise SnapshotBuildError(f"analysis run provenance mismatch: {field}")
    return primary, raw


def validate_reviewed_report_artifacts(
    run_manifest: dict[str, Any],
    analysis_dir: Path,
) -> None:
    artifact_manifest = run_manifest.get("report_artifacts")
    if not isinstance(artifact_manifest, dict):
        raise SnapshotBuildError("analysis run report artifact manifest is missing")
    analysis_root = analysis_dir.resolve()
    for relative_name in REVIEWED_REPORT_ARTIFACTS:
        metadata = artifact_manifest.get(relative_name)
        if not isinstance(metadata, dict) or set(metadata) != {"sha256", "size_bytes"}:
            raise SnapshotBuildError(
                f"reviewed artifact metadata is incomplete: {relative_name}"
            )
        expected_sha = metadata["sha256"]
        expected_size = metadata["size_bytes"]
        if not isinstance(expected_sha, str) or not re.fullmatch(
            r"[a-f0-9]{64}", expected_sha
        ):
            raise SnapshotBuildError(
                f"reviewed artifact digest is invalid: {relative_name}"
            )
        if type(expected_size) is not int or expected_size < 0:
            raise SnapshotBuildError(
                f"reviewed artifact size is invalid: {relative_name}"
            )

        path = analysis_root / relative_name
        resolved_path = path.resolve()
        if (
            path.is_symlink()
            or not resolved_path.is_relative_to(analysis_root)
            or not path.is_file()
        ):
            raise SnapshotBuildError(
                f"reviewed artifact is missing or unsafe: {relative_name}"
            )
        content = path.read_bytes()
        if len(content) != expected_size:
            raise SnapshotBuildError(f"reviewed artifact size changed: {relative_name}")
        if hashlib.sha256(content).hexdigest() != expected_sha:
            raise SnapshotBuildError(
                f"reviewed artifact checksum changed: {relative_name}"
            )


def metadata_limits(contract: dict[str, Any]) -> list[dict[str, str]]:
    limits = contract["current_metadata_limits"]
    rows = [
        {
            "field": "sampling_year",
            "status": "available",
            "detail": str(limits["sampling_year"]),
        },
        {
            "field": "sampling_depth",
            "status": "not_available",
            "detail": "현재 workbook에 채취 깊이가 없음",
        },
        {
            "field": "management_system",
            "status": "partial_unharmonized",
            "detail": str(limits["management_system_group"]),
        },
        {
            "field": "external_validation_outcome",
            "status": "partial_unreviewed",
            "detail": str(limits["external_validation_outcome"]),
        },
        {
            "field": "ap_acronym_full_name",
            "status": "unconfirmed",
            "detail": "AP 효소 지표의 정확한 전체 명칭이 확인되지 않음",
        },
    ]
    expected = {
        "sampling_year",
        "sampling_depth",
        "management_system_group",
        "external_validation_outcome",
        "ap_acronym_full_name",
    }
    if set(limits) != expected:
        raise SnapshotBuildError(
            "study contract metadata limits changed; review the site mapping"
        )
    return rows


def study_exclusions(contract: dict[str, Any]) -> list[dict[str, Any]]:
    korean_reasons = {
        "미생물다양성": "조사 계획을 중단한 항목으로 X/O/○는 관측값이 아님",
        "유효규산": "논 토양 공통 양식에서 남은 열로 밭 토양 연구변수가 아님",
    }
    exclusions: list[dict[str, Any]] = []
    for item in contract["excluded_by_study_design"]:
        column_name = str(item["source_column"])
        if item["include_in_analysis"] or item["treat_as_missingness"]:
            raise SnapshotBuildError(
                f"study-design exclusion boundary changed: {column_name}"
            )
        exclusions.append(
            {
                "column_name": column_name,
                "reason": korean_reasons.get(column_name, str(item["reason"])),
                "treated_as_missing": False,
            }
        )
    return exclusions


def build_indicator_evidence(rows: list[dict[str, str]]) -> list[dict[str, Any]]:
    observed_ids = [row["indicator_id"] for row in rows]
    if len(observed_ids) != len(set(observed_ids)) or set(observed_ids) != set(
        INDICATOR_CATALOG
    ):
        raise SnapshotBuildError(
            "indicator evidence must match the reviewed indicator catalog"
        )
    evidence: list[dict[str, Any]] = []
    for row in rows:
        expected_name, expected_domain = INDICATOR_CATALOG[row["indicator_id"]]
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
                "domain_transformed_frequency": float(
                    row["domain_transformed_frequency"]
                ),
                "domain_raw_frequency": float(row["domain_raw_frequency"]),
                "region_centered_selected": csv_bool(row["region_centered_selected"]),
                "region_centered_frequency": float(row["region_centered_frequency"]),
                "leave_one_region_selected_count": int(
                    row["leave_one_region_selected_count_of_8"]
                ),
                "regional_epsilon_squared": float(row["regional_epsilon_squared"]),
                "direction_status": row["direction_status"],
                "score_status": row["score_status"],
            }
        )
    return evidence


def build_snapshot(analysis_dir: Path, audit_dir: Path) -> ObservedResearchSnapshot:
    contract = load_json(analysis_dir / "study_contract_v0_1.json")
    analysis_manifest = load_json(analysis_dir / "analysis_ready_manifest_v0_1.json")
    run_manifest = load_json(analysis_dir / "analysis_run_manifest_v0_1.json")
    comparison = load_json(
        analysis_dir / "pilot" / "pca_mds_pilot_comparison_v0_1.json"
    )
    region_centered = load_json(
        analysis_dir / "pilot" / "pca_mds_region_centered_sensitivity_result_v0_1.json"
    )
    inventory = load_json(audit_dir / "workbook_inventory.json")
    qc_rows = load_csv(audit_dir / "qc_issue_rows.csv")
    high_correlations = load_csv(audit_dir / "high_correlation_pairs.csv")
    evidence_rows = load_csv(
        analysis_dir / "pilot" / "representative_indicator_evidence_v0_1.csv"
    )
    regional_rows = load_csv(
        analysis_dir / "regional_comparison" / "regional_omnibus_tests_v0_1.csv"
    )
    regional_ids = [row["indicator_id"] for row in regional_rows]
    if len(regional_ids) != len(set(regional_ids)) or set(regional_ids) != set(
        INDICATOR_CATALOG
    ):
        raise SnapshotBuildError(
            "regional effects must match the reviewed indicator catalog"
        )
    for row in regional_rows:
        expected_name, _ = INDICATOR_CATALOG[row["indicator_id"]]
        if row["display_name"] != expected_name:
            raise SnapshotBuildError(
                f"regional indicator label changed outside the reviewed catalog: {row['indicator_id']}"
            )

    primary, raw = validate_analysis_run_provenance(
        run_manifest,
        comparison,
        region_centered,
    )
    validate_reviewed_report_artifacts(run_manifest, analysis_dir)

    source_hashes = {
        contract["source_workbook_sha256"],
        analysis_manifest["source_sha256"],
        run_manifest["source_sha256"],
        inventory["source_sha256"],
    }
    if len(source_hashes) != 1:
        raise SnapshotBuildError("source workbook hashes do not agree across manifests")
    if any(
        (
            analysis_manifest["source_modified"],
            run_manifest["source_modified"],
            run_manifest["external_upload_performed"],
        )
    ):
        raise SnapshotBuildError(
            "source integrity or external-upload boundary is not satisfied"
        )

    missing_rows = [
        row for row in qc_rows if row["issue_code"] == "candidate_measurement_missing"
    ]
    texture_rows = [
        row
        for row in qc_rows
        if row["issue_code"] == "particle_fraction_sum_outside_tolerance"
    ]
    missing_excel_rows = {row["excel_row"] for row in missing_rows}
    redundancy = next(
        (
            row
            for row in high_correlations
            if {row["column_a"], row["column_b"]} == {"용적밀도", "공극률"}
        ),
        None,
    )
    if redundancy is None:
        raise SnapshotBuildError("bulk-density/porosity redundancy evidence is missing")

    primary_components = [item for item in primary["components"] if item["retained"]]
    if not primary_components:
        raise SnapshotBuildError("primary PCA retained no components")
    raw_selected = list(raw["selected_indicators"])
    region_selected = list(region_centered["selected_indicators"])
    primary_selected = list(primary["selected_indicators"])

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

    payload: dict[str, Any] = {
        "schema_version": "observed-upland-site-snapshot-v0.1",
        "generated_at_utc": run_manifest["verified_at_utc"],
        "confidentiality": "private_local_aggregate",
        "project": {
            "project_id": "observed-upland-2025-07-release",
            "name": "전국 유기농 밭 토양건강 연구",
            "description": (
                "2022~2023년에 채취한 824개 독립 포장시료에서 대표 토양건강 지표와 "
                "지수 개발 근거를 검토하는 관찰연구"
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
            "analysis_unit_label": "한 포장의 독립 토양시료 1개",
            "independent_unit_confirmed": bool(
                contract["analysis_unit"]["confirmed_by_researcher"]
            ),
            "external_sample_registry_available": bool(
                contract["source_tracking"]["external_sample_registry_available"]
            ),
            "same_measurement_method_all_rows": bool(
                contract["measurement_methods"]["same_method_for_all_rows"]
            ),
            "specific_method_names_available": bool(
                contract["measurement_methods"][
                    "specific_method_names_present_in_workbook"
                ]
            ),
            "excluded_by_design": study_exclusions(contract),
            "metadata_limits": metadata_limits(contract),
        },
        "cohort": {
            "total_samples": int(analysis_manifest["row_count_all"]),
            "complete_case_samples": int(
                analysis_manifest["row_count_primary_pca_complete_case"]
            ),
            "excluded_complete_case_samples": int(
                analysis_manifest["primary_pca_excluded_row_count"]
            ),
            "regions": len(inventory["region_counts"]),
            "localities": int(inventory["locality_unique_count"]),
            "candidate_indicators": int(analysis_manifest["candidate_indicator_count"]),
            "land_use": "밭",
            "exact_duplicate_rows": int(inventory["exact_duplicate_extra_row_count"]),
            "stable_source_keys": int(inventory["stable_source_key_unique_count"]),
        },
        "qc": {
            "status": "passed_with_review_flags",
            "missing_measurement_cells": len(missing_rows),
            "missing_measurement_rows": len(missing_excel_rows),
            "issues": [
                {
                    "code": "texture_sum_review",
                    "label": "입도 합계 검토",
                    "count": len(texture_rows),
                    "handling": "flagged_not_modified",
                    "detail": "입도 합계 허용범위 밖 행을 표시했으며 원자료는 자동 수정·삭제하지 않음",
                },
                {
                    "code": "candidate_measurement_missing",
                    "label": "후보 지표 결측",
                    "count": len(missing_rows),
                    "handling": "complete_case_exclusion_logged",
                    "detail": "결측을 대치하지 않고 10개 포장을 완전사례 PCA에서만 제외함",
                },
                {
                    "code": "bulk_density_porosity_redundancy",
                    "label": "용적밀도·공극률 중복",
                    "count": 1,
                    "handling": "porosity_excluded_from_mds",
                    "detail": (
                        f"Pearson r={float(redundancy['pearson_r']):.5f}; 두 변수를 PCA에 동시에 "
                        "투입하지 않음"
                    ),
                },
            ],
        },
        "analysis": {
            "protocol_version": "pca-mds-observed-pilot-v0.1",
            "primary": {
                "run_id": primary["run_id"],
                "variant": "skewness_triggered_transform",
                "retained_component_count": len(primary_components),
                "cumulative_variance_ratio": float(
                    primary_components[-1]["cumulative_variance_ratio"]
                ),
                "selected_indicator_ids": primary_selected,
                "bootstrap": {
                    "iterations_requested": int(
                        primary["bootstrap"]["iterations_requested"]
                    ),
                    "iterations_completed": int(
                        primary["bootstrap"]["iterations_completed"]
                    ),
                    "iterations_failed": int(primary["bootstrap"]["iterations_failed"]),
                    "jaccard_median": float(primary["bootstrap"]["jaccard_median"]),
                    "domain_inclusion_frequency": {
                        key: float(value)
                        for key, value in primary["bootstrap"][
                            "domain_inclusion_frequency"
                        ].items()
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
                    "retained_component_count": retained_component_count(
                        region_centered
                    ),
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
                "reason": "경운·작물·관리방법 메타데이터가 일부 있으나 표준화된 관리체계 구분이 없음",
                "requirements": [
                    "824개 포장의 관리 메타데이터 표준화·코딩 검토",
                    "비교계획 사전 확정",
                ],
            },
            {
                "gate_id": "external_validation",
                "label": "외부 타당화",
                "status": "pending",
                "reason": "수량은 일부 행에만 있고 작물 구성이 이질적이어서 승인된 외부 준거로 사용할 수 없음",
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
        "downloads": {
            "reports_available": False,
            "management_template_available": False,
        },
    }
    serialized = json.dumps(payload, ensure_ascii=False, allow_nan=False).encode(
        "utf-8"
    )
    return ObservedResearchSnapshot.model_validate_json(serialized, strict=True)


def private_output_path(path: Path, *, label: str) -> Path:
    output = path.expanduser().resolve()
    if output != PRIVATE_ROOT and PRIVATE_ROOT not in output.parents:
        raise SnapshotBuildError(
            f"refusing to write {label} outside private storage: {output}"
        )
    return output


def checked_report_content(path: Path) -> bytes:
    if not path.is_file():
        raise SnapshotBuildError(f"required safe report file is missing: {path}")
    content = path.read_bytes()
    try:
        content.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise SnapshotBuildError(f"safe report is not UTF-8 text: {path}") from exc
    if any(pattern.search(content) for pattern in REPORT_CONTENT_FORBIDDEN):
        raise SnapshotBuildError(
            f"safe report contains a forbidden row/path marker: {path}"
        )
    return content


def zip_info(name: str) -> zipfile.ZipInfo:
    info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
    info.compress_type = zipfile.ZIP_DEFLATED
    info.external_attr = 0o600 << 16
    return info


def build_site_report_archive(
    analysis_dir: Path,
    snapshot_path: Path,
    report_output: Path,
) -> tuple[str, int, int]:
    prefix = "observed-upland-research-reports-v0.1"
    entries: list[tuple[str, bytes]] = [
        (
            f"{prefix}/README.md",
            (
                "# 전국 유기농 밭 토양건강 연구 검토자료\n\n"
                "이 묶음은 로컬 연구공간용 집계 보고서입니다. 원본 workbook, 행 단위 "
                "측정값, 주소, 위치, 가명 row ID와 SHI 점수·등급은 포함하지 않습니다.\n"
            ).encode(),
        )
    ]
    for source_name, archive_name in SAFE_REPORT_FILES.items():
        entries.append(
            (
                f"{prefix}/{archive_name}",
                checked_report_content(analysis_dir / source_name),
            )
        )
    entries.append(
        (
            f"{prefix}/09_site_snapshot.json",
            checked_report_content(snapshot_path),
        )
    )

    report_output.parent.mkdir(parents=True, exist_ok=True)
    temporary = report_output.with_suffix(report_output.suffix + ".tmp")
    with zipfile.ZipFile(temporary, mode="w") as archive:
        for name, content in entries:
            archive.writestr(zip_info(name), content)
    os.chmod(temporary, 0o600)
    os.replace(temporary, report_output)
    archive_bytes = report_output.read_bytes()
    return hashlib.sha256(archive_bytes).hexdigest(), len(archive_bytes), len(entries)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--analysis-dir", type=Path, default=DEFAULT_ANALYSIS)
    parser.add_argument("--audit-dir", type=Path, default=DEFAULT_AUDIT)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--report-output", type=Path, default=DEFAULT_REPORT_OUTPUT)
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    output = private_output_path(args.output, label="observed research snapshot")
    report_output = private_output_path(
        args.report_output, label="observed research report archive"
    )
    analysis_dir = args.analysis_dir.resolve()
    snapshot = build_snapshot(analysis_dir, args.audit_dir.resolve())
    content = (
        json.dumps(
            snapshot.model_dump(mode="json"),
            ensure_ascii=False,
            indent=2,
            sort_keys=True,
        )
        + "\n"
    ).encode("utf-8")
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_suffix(output.suffix + ".tmp")
    temporary.write_bytes(content)
    os.chmod(temporary, 0o600)
    os.replace(temporary, output)
    report_sha256, report_size, report_member_count = build_site_report_archive(
        analysis_dir,
        output,
        report_output,
    )
    result = {
        "status": "written",
        "path": str(output),
        "sha256": hashlib.sha256(content).hexdigest(),
        "size_bytes": len(content),
        "report_path": str(report_output),
        "report_sha256": report_sha256,
        "report_size_bytes": report_size,
        "report_member_count": report_member_count,
        "contains_row_level_measurements": False,
        "indicator_evidence_rows": len(snapshot.indicator_evidence),
        "regional_effect_rows": len(snapshot.regional_comparison.effects),
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
