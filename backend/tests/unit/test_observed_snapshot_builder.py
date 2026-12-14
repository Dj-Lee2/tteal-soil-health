import hashlib
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from scripts.build_observed_research_snapshot import (
    EXPECTED_ANALYSIS_RUN_CHECKS,
    EXPECTED_ANALYSIS_RUN_STATUS,
    REVIEWED_REPORT_ARTIFACTS,
    SnapshotBuildError,
    validate_analysis_run_provenance,
    validate_reviewed_report_artifacts,
)

ManifestMutation = Callable[
    [dict[str, Any], dict[str, Any], dict[str, Any]],
    None,
]


def reviewed_inputs() -> tuple[dict[str, Any], dict[str, Any], dict[str, Any]]:
    comparison = {
        "primary": {"run_id": "primary-reviewed"},
        "raw_sensitivity": {"run_id": "raw-reviewed"},
    }
    region_centered = {"run_id": "region-reviewed"}
    manifest: dict[str, Any] = {
        **EXPECTED_ANALYSIS_RUN_STATUS,
        "checks": {name: True for name in EXPECTED_ANALYSIS_RUN_CHECKS},
        "primary_run_id": "primary-reviewed",
        "raw_sensitivity_run_id": "raw-reviewed",
        "region_centered_run_id": "region-reviewed",
    }
    return manifest, comparison, region_centered


def test_reviewed_analysis_run_provenance_is_accepted() -> None:
    manifest, comparison, region_centered = reviewed_inputs()

    primary, raw = validate_analysis_run_provenance(
        manifest,
        comparison,
        region_centered,
    )

    assert primary is comparison["primary"]
    assert raw is comparison["raw_sensitivity"]


def fail_check(
    manifest: dict[str, Any],
    _comparison: dict[str, Any],
    _region_centered: dict[str, Any],
) -> None:
    manifest["checks"]["source_hash_unchanged"] = False


def omit_check(
    manifest: dict[str, Any],
    _comparison: dict[str, Any],
    _region_centered: dict[str, Any],
) -> None:
    manifest["checks"].pop("source_hash_unchanged")


def add_unreviewed_check(
    manifest: dict[str, Any],
    _comparison: dict[str, Any],
    _region_centered: dict[str, Any],
) -> None:
    manifest["checks"]["new_unreviewed_check"] = True


def change_status(
    manifest: dict[str, Any],
    _comparison: dict[str, Any],
    _region_centered: dict[str, Any],
) -> None:
    manifest["analysis_status"] = "failed"


def mismatch_primary_run(
    manifest: dict[str, Any],
    _comparison: dict[str, Any],
    _region_centered: dict[str, Any],
) -> None:
    manifest["primary_run_id"] = "forged"


def mismatch_raw_run(
    manifest: dict[str, Any],
    _comparison: dict[str, Any],
    _region_centered: dict[str, Any],
) -> None:
    manifest["raw_sensitivity_run_id"] = "forged"


def mismatch_region_run(
    manifest: dict[str, Any],
    _comparison: dict[str, Any],
    _region_centered: dict[str, Any],
) -> None:
    manifest["region_centered_run_id"] = "forged"


def remove_output_run_id(
    _manifest: dict[str, Any],
    comparison: dict[str, Any],
    _region_centered: dict[str, Any],
) -> None:
    comparison["primary"].pop("run_id")


@pytest.mark.parametrize(
    "mutation",
    [
        fail_check,
        omit_check,
        add_unreviewed_check,
        change_status,
        mismatch_primary_run,
        mismatch_raw_run,
        mismatch_region_run,
        remove_output_run_id,
    ],
)
def test_unreviewed_or_mismatched_analysis_provenance_is_rejected(
    mutation: ManifestMutation,
) -> None:
    manifest, comparison, region_centered = reviewed_inputs()
    mutation(manifest, comparison, region_centered)

    with pytest.raises(SnapshotBuildError):
        validate_analysis_run_provenance(
            manifest,
            comparison,
            region_centered,
        )


def reviewed_artifact_manifest(tmp_path: Path) -> dict[str, Any]:
    artifacts: dict[str, dict[str, str | int]] = {}
    for relative_name in REVIEWED_REPORT_ARTIFACTS:
        path = tmp_path / relative_name
        path.parent.mkdir(parents=True, exist_ok=True)
        content = f"reviewed:{relative_name}\n".encode()
        path.write_bytes(content)
        artifacts[relative_name] = {
            "sha256": hashlib.sha256(content).hexdigest(),
            "size_bytes": len(content),
        }
    return {"report_artifacts": artifacts}


def test_reviewed_report_artifact_manifest_is_accepted(tmp_path: Path) -> None:
    manifest = reviewed_artifact_manifest(tmp_path)

    validate_reviewed_report_artifacts(manifest, tmp_path)


@pytest.mark.parametrize(
    "mutation",
    ["digest", "size", "metadata", "content", "symlink"],
)
def test_changed_or_unsafe_reviewed_report_artifact_is_rejected(
    tmp_path: Path,
    mutation: str,
) -> None:
    manifest = reviewed_artifact_manifest(tmp_path)
    relative_name = sorted(REVIEWED_REPORT_ARTIFACTS)[0]
    metadata = manifest["report_artifacts"][relative_name]
    artifact_path = tmp_path / relative_name
    if mutation == "digest":
        metadata["sha256"] = "0" * 64
    elif mutation == "size":
        metadata["size_bytes"] += 1
    elif mutation == "metadata":
        metadata["unreviewed"] = True
    elif mutation == "content":
        artifact_path.write_bytes(b"x" * int(metadata["size_bytes"]))
    else:
        content = artifact_path.read_bytes()
        target = tmp_path / "symlink-target"
        target.write_bytes(content)
        artifact_path.unlink()
        artifact_path.symlink_to(target)

    with pytest.raises(SnapshotBuildError):
        validate_reviewed_report_artifacts(manifest, tmp_path)
