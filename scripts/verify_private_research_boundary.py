#!/usr/bin/env python3
"""Fail closed when private observed-research artifacts can enter Git or Docker."""

import json
import os
import subprocess
import zipfile
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
PRIVATE_ROOT = ROOT / "storage" / "research-data"
SNAPSHOT = PRIVATE_ROOT / "analysis-v0.1" / "site_snapshot_v0_1.json"
PADDY_SNAPSHOT = PRIVATE_ROOT / "analysis-paddy-v0.1" / "site_snapshot_paddy_v0_1.json"
REPORT = PRIVATE_ROOT / "analysis-v0.1" / "site_reports_v0_1.zip"
TEMPLATE = PRIVATE_ROOT / "analysis-v0.1" / "management_metadata_template_v0_1.csv"
EVAL_FRAMEWORK = PRIVATE_ROOT / "analysis-v0.1" / "evaluation_framework_v0_1.json"

FORBIDDEN_SNAPSHOT_KEYS = {
    "row_id",
    "sample_id",
    "source_excel_row",
    "source_serial",
    "region_name",
    "locality_name",
    "address",
    "street_address",
    "latitude",
    "longitude",
    "gps",
    "pnu",
    "certification_number",
    "measurements",
    "raw_measurements",
    "raw_values",
    "row_level_records",
    "records",
}
FORBIDDEN_REPORT_MEMBER_MARKERS = {
    "analysis_ready",
    "excluded_rows",
    "regional_descriptives",
    "management_metadata",
    ".xlsx",
    ".xls",
    ".csv",
    ".parquet",
}
FORBIDDEN_SCORE_KEYS = {
    "shi",
    "shi_score",
    "score",
    "scores",
    "grade",
    "grades",
    "weight_value",
    "weight_values",
    "threshold",
    "thresholds",
    "tds",
    "tds_score",
    "mds_score",
    "sample_score",
    "field_score",
    "rmse",
    "r2",
    "recommendation",
    "predicted_value",
    "fitted_parameters",
    "fitted_weights",
}


class BoundaryError(RuntimeError):
    """Raised when a private-data boundary is open."""


def tracked_files() -> list[str]:
    result = subprocess.run(
        ["git", "ls-files", "-z"],
        cwd=ROOT,
        check=True,
        capture_output=True,
    )
    return [item.decode("utf-8") for item in result.stdout.split(b"\0") if item]


def verify_git_boundary(files: list[str]) -> None:
    violations = [
        path for path in files if path == "storage" or path.startswith("storage/")
    ]
    private_extensions = (".xlsx", ".xls", ".parquet", ".sqlite", ".sqlite3", ".db")
    violations.extend(
        path for path in files if path.lower().endswith(private_extensions)
    )
    if violations:
        raise BoundaryError(
            f"private artifacts are tracked by Git: {sorted(set(violations))}"
        )


def verify_docker_boundary() -> None:
    ignore_lines = {
        line.strip().rstrip("/")
        for line in (ROOT / ".dockerignore").read_text(encoding="utf-8").splitlines()
        if line.strip() and not line.lstrip().startswith("#")
    }
    if "storage" not in ignore_lines or "**/storage" not in ignore_lines:
        raise BoundaryError(".dockerignore must exclude storage and **/storage")
    dockerfile = (ROOT / "Dockerfile").read_text(encoding="utf-8").lower()
    unsafe_copy = ("copy . .", "copy . /", "add . .", "add . /")
    if any(marker in dockerfile for marker in unsafe_copy):
        raise BoundaryError(
            "Dockerfile contains a broad COPY/ADD that can bypass private storage review"
        )


def walk_keys(value: Any, forbidden: set[str], *, prefix: str = "root") -> list[str]:
    violations: list[str] = []
    if isinstance(value, dict):
        for key, child in value.items():
            if key.lower() in forbidden:
                violations.append(f"{prefix}.{key}")
            violations.extend(walk_keys(child, forbidden, prefix=f"{prefix}.{key}"))
    elif isinstance(value, list):
        for index, child in enumerate(value):
            violations.extend(walk_keys(child, forbidden, prefix=f"{prefix}[{index}]"))
    return violations


def assert_owner_only(path: Path) -> None:
    permissions = path.stat().st_mode & 0o777
    if permissions & 0o077:
        raise BoundaryError(
            f"private artifact permissions are too open: {path} ({permissions:o})"
        )


def verify_snapshot(snapshot_path: Path = SNAPSHOT) -> dict[str, int | bool]:
    if not snapshot_path.exists():
        return {
            "present": False,
            "indicator_evidence_rows": 0,
            "regional_effect_rows": 0,
        }
    assert_owner_only(snapshot_path)
    payload = json.loads(snapshot_path.read_text(encoding="utf-8"))
    violations = walk_keys(payload, FORBIDDEN_SNAPSHOT_KEYS)
    if violations:
        raise BoundaryError(f"snapshot contains forbidden row-level keys: {violations}")
    source = payload.get("source", {})
    if source.get("row_level_measurements_included") is not False:
        raise BoundaryError(
            "snapshot does not assert row_level_measurements_included=false"
        )
    if source.get("external_upload_performed") is not False:
        raise BoundaryError("snapshot does not assert external_upload_performed=false")
    if payload.get("confidentiality") != "private_local_aggregate":
        raise BoundaryError("snapshot confidentiality contract is missing")
    return {
        "present": True,
        "indicator_evidence_rows": len(payload.get("indicator_evidence", [])),
        "regional_effect_rows": len(
            payload.get("regional_comparison", {}).get("effects", [])
        ),
    }


def verify_report() -> dict[str, int | bool]:
    if not REPORT.exists():
        return {"present": False, "member_count": 0}
    assert_owner_only(REPORT)
    with zipfile.ZipFile(REPORT) as archive:
        members = archive.namelist()
    unsafe = []
    for member in members:
        lowered = member.lower()
        parts = Path(member).parts
        if member.startswith("/") or ".." in parts:
            unsafe.append(member)
            continue
        if any(marker in lowered for marker in FORBIDDEN_REPORT_MEMBER_MARKERS):
            unsafe.append(member)
    if unsafe:
        raise BoundaryError(
            f"report archive contains row-level or unsafe members: {unsafe}"
        )
    return {"present": True, "member_count": len(members)}


def verify_template() -> bool:
    if not TEMPLATE.exists():
        return False
    assert_owner_only(TEMPLATE)
    return True


def verify_evaluation() -> dict[str, int | bool]:
    if not EVAL_FRAMEWORK.exists():
        return {"present": False, "method_count": 0}
    assert_owner_only(EVAL_FRAMEWORK)
    payload = json.loads(EVAL_FRAMEWORK.read_text(encoding="utf-8"))
    forbidden = FORBIDDEN_SNAPSHOT_KEYS | FORBIDDEN_SCORE_KEYS
    violations = walk_keys(payload, forbidden)
    if violations:
        raise BoundaryError(
            f"evaluation framework contains forbidden row-level/score keys: {violations}"
        )
    if payload.get("claim_type") != "exploratory_model_design":
        raise BoundaryError("evaluation framework claim type is not exploratory_model_design")
    if payload.get("validation_level") != "exploratory":
        raise BoundaryError("evaluation framework validation level is not exploratory")
    if payload.get("confidentiality") != "private_local_aggregate":
        raise BoundaryError("evaluation framework confidentiality contract is missing")
    if payload.get("publication_gate", {}).get("status") != "locked":
        raise BoundaryError("evaluation framework publication gate must stay locked")
    return {
        "present": True,
        "method_count": len(payload.get("methods", [])),
    }


def main() -> None:
    os.chdir(ROOT)
    files = tracked_files()
    verify_git_boundary(files)
    verify_docker_boundary()
    result = {
        "status": "PRIVATE_RESEARCH_BOUNDARY_OK",
        "tracked_file_count": len(files),
        "git_private_artifacts": 0,
        "docker_storage_excluded": True,
        "snapshot": verify_snapshot(),
        "paddy_snapshot": verify_snapshot(PADDY_SNAPSHOT),
        "report": verify_report(),
        "management_template_present": verify_template(),
        "evaluation_framework": verify_evaluation(),
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
