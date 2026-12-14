import hashlib
import json
import os
import stat
import zipfile
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from soil_health.api.errors import ApiError
from soil_health.api.schemas.observed_research import OBSERVED_INDICATOR_CATALOG
from soil_health.config import AppMode, Settings
from soil_health.main import create_app

SOURCE_SHA256 = "a" * 64
MANAGEMENT_HEADER = (
    "row_id,source_excel_row,region,locality,source_serial,management_system,"
    "certification_type,organic_years,crop_group,crop_name,rotation,cover_crop,"
    "green_manure,tillage_system,organic_amendment,compost_rate,livestock_manure_use,"
    "chemical_fertilizer_use,irrigation,drainage,sampling_year_confirmed,sampling_date,"
    "sampling_depth_from_cm,sampling_depth_to_cm,notes"
)
REPORT_ROOT = "observed-upland-research-reports-v0.1"
REPORT_MARKDOWN_MEMBERS = (
    "README.md",
    "01_research_design.md",
    "02_qc_addendum.md",
    "03_pca_mds_pilot_report.md",
    "04_region_centered_sensitivity.md",
    "05_representative_indicator_shortlist.md",
    "06_domain_diagnostic_report.md",
    "07_regional_comparison_report.md",
)


def snapshot_payload() -> dict[str, Any]:
    payload: dict[str, Any] = {
        "schema_version": "observed-upland-site-snapshot-v0.1",
        "generated_at_utc": "2026-08-24T07:00:00Z",
        "confidentiality": "private_local_aggregate",
        "project": {
            "project_id": "observed-upland-2025-07",
            "name": "전국 유기농 밭 토양건강 연구",
            "description": "독립 포장시료를 이용한 대표 지표 선발 연구",
            "claim_type": "exploratory_indicator_selection",
            "validation_level": "exploratory",
        },
        "source": {
            "synthetic": False,
            "source_sha256": SOURCE_SHA256,
            "source_modified": False,
            "external_upload_performed": False,
            "row_level_measurements_included": False,
        },
        "study_contract": {
            "analysis_unit_label": "한 포장의 독립 토양시료 1개",
            "independent_unit_confirmed": True,
            "external_sample_registry_available": False,
            "same_measurement_method_all_rows": True,
            "specific_method_names_available": False,
            "excluded_by_design": [
                {
                    "column_name": "미생물다양성",
                    "reason": "조사 계획을 중단한 항목",
                    "treated_as_missing": False,
                },
                {
                    "column_name": "유효규산",
                    "reason": "논 토양 공통 양식의 잔존 열",
                    "treated_as_missing": False,
                },
            ],
            "metadata_limits": [
                {
                    "field": "sampling_year",
                    "status": "provisional",
                    "detail": "파일명에서만 2025년으로 추정",
                },
                {
                    "field": "sampling_depth",
                    "status": "not_available",
                    "detail": "현재 workbook에 없음",
                },
                {
                    "field": "management_system",
                    "status": "not_available",
                    "detail": "관리체계 비교용 열 없음",
                },
            ],
        },
        "cohort": {
            "total_samples": 824,
            "complete_case_samples": 814,
            "excluded_complete_case_samples": 10,
            "regions": 8,
            "localities": 93,
            "candidate_indicators": 21,
            "land_use": "밭",
            "exact_duplicate_rows": 0,
            "stable_source_keys": 824,
        },
        "qc": {
            "status": "passed_with_review_flags",
            "missing_measurement_cells": 13,
            "missing_measurement_rows": 10,
            "issues": [
                {
                    "code": "texture_sum_review",
                    "label": "입도 합계 검토",
                    "count": 2,
                    "handling": "flagged_not_modified",
                    "detail": "원자료를 자동 수정하거나 삭제하지 않음",
                },
                {
                    "code": "bulk_density_porosity_redundancy",
                    "label": "용적밀도·공극률 중복",
                    "count": 1,
                    "handling": "porosity_excluded_from_mds",
                    "detail": "상관 -0.99849, 동시 투입 제외",
                },
            ],
        },
        "analysis": {
            "protocol_version": "pca-mds-observed-pilot-v0.1",
            "primary": {
                "run_id": "mds_06eb442a67c015a1a753a6d8",
                "variant": "skewness_triggered_transform",
                "retained_component_count": 4,
                "cumulative_variance_ratio": 0.5262266580580139,
                "selected_indicator_ids": [
                    "water_stable_aggregates",
                    "ph",
                    "ec",
                    "total_nitrogen",
                    "exchangeable_ca",
                    "microbial_biomass_nitrogen",
                ],
                "bootstrap": {
                    "iterations_requested": 1000,
                    "iterations_completed": 1000,
                    "iterations_failed": 0,
                    "jaccard_median": 0.5555555555555556,
                    "domain_inclusion_frequency": {
                        "physical": 0.645,
                        "chemical": 1.0,
                        "biological": 0.92,
                    },
                },
            },
            "sensitivities": [
                {
                    "sensitivity_id": "raw_values",
                    "label": "원값 민감도",
                    "retained_component_count": 5,
                    "selected_indicator_ids": [
                        "organic_matter",
                        "total_nitrogen",
                        "exchangeable_ca",
                        "exchangeable_na",
                        "beta_glucosidase_activity",
                        "urease_activity",
                    ],
                    "jaccard_with_primary": 0.2,
                },
                {
                    "sensitivity_id": "region_centered",
                    "label": "권역 중심화 민감도",
                    "retained_component_count": 4,
                    "selected_indicator_ids": [
                        "ph",
                        "organic_matter",
                        "available_phosphorus",
                        "total_nitrogen",
                        "exchangeable_ca",
                        "exchangeable_na",
                        "dehydrogenase_activity",
                        "urease_activity",
                    ],
                    "jaccard_with_primary": 0.2727272727272727,
                },
            ],
            "consensus_indicator_ids": ["exchangeable_ca", "total_nitrogen"],
        },
        "indicator_evidence": [
            {
                "indicator_id": "exchangeable_ca",
                "display_name": "치환성 칼슘",
                "domain": "chemical",
                "evidence_tier": "A_domain_robust_candidate",
                "primary_selected": True,
                "primary_bootstrap_frequency": 0.999,
                "raw_selected": True,
                "raw_bootstrap_frequency": 1.0,
                "domain_transformed_frequency": 1.0,
                "domain_raw_frequency": 1.0,
                "region_centered_selected": True,
                "region_centered_frequency": 0.999,
                "leave_one_region_selected_count": 8,
                "regional_epsilon_squared": 0.05522805089664718,
                "direction_status": "unverified_not_used_in_mds",
                "score_status": "not_defined",
            }
        ],
        "regional_comparison": {
            "method": "permutation_kruskal_wallis",
            "permutations": 4999,
            "multiple_testing": "benjamini_hochberg_fdr",
            "tested_indicator_count": 21,
            "significant_indicator_count": 21,
            "effects": [
                {
                    "indicator_id": "urease_activity",
                    "display_name": "URE",
                    "epsilon_squared": 0.6385016933010671,
                    "bh_q": 0.00021000000000000004,
                }
            ],
        },
        "gates": [
            {
                "gate_id": "shi_scoring",
                "label": "SHI 점수화",
                "status": "locked",
                "reason": "방향성·점수곡선·가중치·외부 타당화 미확정",
                "requirements": ["지표별 방향성 승인", "기준분포 결정", "외부 타당화"],
            },
            {
                "gate_id": "management_comparison",
                "label": "관리체계 비교",
                "status": "blocked",
                "reason": "관리체계 메타데이터가 없음",
                "requirements": ["관리체계 입력 양식 보완"],
            },
        ],
        "downloads": {
            "reports_available": False,
            "management_template_available": False,
        },
    }
    indicator_ids = tuple(OBSERVED_INDICATOR_CATALOG)
    primary_ids = set(payload["analysis"]["primary"]["selected_indicator_ids"])
    raw_ids = set(payload["analysis"]["sensitivities"][0]["selected_indicator_ids"])
    region_centered_ids = set(payload["analysis"]["sensitivities"][1]["selected_indicator_ids"])
    evidence = []
    effects = []
    for index, indicator_id in enumerate(indicator_ids):
        display_name, domain = OBSERVED_INDICATOR_CATALOG[indicator_id]
        epsilon_squared = 0.01 + index / 1_000
        primary_frequency = {
            "physical": 0.5,
            "chemical": 0.9,
            "biological": 0.65,
        }[domain]
        evidence.append(
            {
                "indicator_id": indicator_id,
                "display_name": display_name,
                "domain": domain,
                "evidence_tier": "A_domain_robust_candidate",
                "primary_selected": indicator_id in primary_ids,
                "primary_bootstrap_frequency": primary_frequency,
                "raw_selected": indicator_id in raw_ids,
                "raw_bootstrap_frequency": 0.9,
                "domain_transformed_frequency": 0.9,
                "domain_raw_frequency": 0.9,
                "region_centered_selected": indicator_id in region_centered_ids,
                "region_centered_frequency": 0.9,
                "leave_one_region_selected_count": 8,
                "regional_epsilon_squared": epsilon_squared,
                "direction_status": "unverified_not_used_in_mds",
                "score_status": "not_defined",
            }
        )
        effects.append(
            {
                "indicator_id": indicator_id,
                "display_name": display_name,
                "epsilon_squared": epsilon_squared,
                "bh_q": 0.01,
            }
        )
    payload["indicator_evidence"] = evidence
    payload["regional_comparison"]["effects"] = effects
    payload["gates"].extend(
        [
            {
                "gate_id": "external_validation",
                "label": "외부 타당화",
                "status": "pending",
                "reason": "외부 자료 검증 전",
                "requirements": ["외부 자료 검증"],
            },
            {
                "gate_id": "operational_publication",
                "label": "운영 공개",
                "status": "locked",
                "reason": "점수·등급 미확정",
                "requirements": ["운영 공개 승인"],
            },
        ]
    )
    return payload


def write_snapshot(tmp_path: Path, payload: dict[str, Any] | None = None) -> tuple[Path, str]:
    tmp_path.mkdir(parents=True, exist_ok=True)
    path = tmp_path / "observed-snapshot.json"
    content = json.dumps(payload or snapshot_payload(), ensure_ascii=False, sort_keys=True).encode()
    path.write_bytes(content)
    path.chmod(0o600)
    return path, hashlib.sha256(content).hexdigest()


def write_report_archive(
    path: Path,
    snapshot_content: bytes,
    *,
    markdown_overrides: dict[str, str | bytes] | None = None,
    study_contract_content: str | bytes | None = None,
    symlink_member: str | None = None,
    archive_comment: bytes = b"",
) -> None:
    overrides = markdown_overrides or {}
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name in REPORT_MARKDOWN_MEMBERS:
            content = overrides.get(name, f"# 검토된 집계 보고서: {name}\n")
            if name == symlink_member:
                info = zipfile.ZipInfo(f"{REPORT_ROOT}/{name}")
                info.create_system = 3
                info.external_attr = (stat.S_IFLNK | 0o777) << 16
                archive.writestr(info, content)
            else:
                archive.writestr(f"{REPORT_ROOT}/{name}", content)
        archive.writestr(
            f"{REPORT_ROOT}/08_study_contract.json",
            study_contract_content or json.dumps({"scope": "aggregate_only"}),
        )
        archive.writestr(f"{REPORT_ROOT}/09_site_snapshot.json", snapshot_content)
        archive.comment = archive_comment
    path.chmod(0o600)


def local_settings(
    tmp_path: Path,
    *,
    payload: dict[str, Any] | None = None,
    expected_sha256: str | None = None,
    include_downloads: bool = False,
) -> Settings:
    snapshot_path, actual_sha256 = write_snapshot(tmp_path, payload)
    values: dict[str, Any] = {
        "mode": AppMode.LOCAL_DEV,
        "database_url": f"sqlite+pysqlite:///{tmp_path / 'local.db'}",
        "auto_create_schema": True,
        "observed_research_enabled": True,
        "observed_research_snapshot_path": snapshot_path,
        "observed_research_snapshot_sha256": expected_sha256 or actual_sha256,
    }
    if include_downloads:
        report_path = tmp_path / "reports.zip"
        write_report_archive(report_path, snapshot_path.read_bytes())
        template_path = tmp_path / "management.csv"
        template_rows = [MANAGEMENT_HEADER]
        for index in range(1, 825):
            template_rows.append(
                f"UF-{index:04d},{index + 3},검증권역,검증지역,{index}," + "," * 19
            )
        template_path.write_text("\n".join(template_rows) + "\n", encoding="utf-8")
        template_path.chmod(0o600)
        values.update(
            observed_downloads_enabled=True,
            observed_research_report_path=report_path,
            observed_research_report_sha256=hashlib.sha256(report_path.read_bytes()).hexdigest(),
            observed_management_template_path=template_path,
            observed_management_template_sha256=hashlib.sha256(
                template_path.read_bytes()
            ).hexdigest(),
        )
    return Settings(**values)


def make_test_client(
    settings: Settings,
    *,
    peer: str = "127.0.0.1",
    base_url: str = "http://localhost",
) -> TestClient:
    return TestClient(create_app(settings), base_url=base_url, client=(peer, 50_000))


def assert_startup_error(settings: Settings, expected_code: str) -> None:
    with pytest.raises(ApiError) as captured, make_test_client(settings):
        pass
    assert captured.value.code == expected_code


def test_local_observed_snapshot_is_strict_aggregate_and_actor_scoped(tmp_path: Path) -> None:
    settings = local_settings(tmp_path)
    with make_test_client(settings) as client:
        response = client.get("/api/v1/research/observed-upland")

    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "private, no-store"
    body = response.json()
    assert body["schema_version"] == "observed-upland-site-snapshot-v0.1"
    assert body["confidentiality"] == "private_local_aggregate"
    assert body["source"]["synthetic"] is False
    assert body["source"]["row_level_measurements_included"] is False
    assert body["cohort"]["total_samples"] == 824
    assert body["cohort"]["complete_case_samples"] == 814
    assert body["cohort"]["excluded_complete_case_samples"] == 10
    assert body["cohort"]["localities"] == 93
    assert body["cohort"]["stable_source_keys"] == 824
    assert body["downloads"] == {
        "reports_available": False,
        "management_template_available": False,
    }
    serialized = json.dumps(body, ensure_ascii=False).lower()
    for forbidden in (
        "source_excel_row",
        "raw_measurements",
        "street_address",
        "latitude",
        "longitude",
        "certification_number",
    ):
        assert forbidden not in serialized


@pytest.mark.parametrize(
    ("peer", "base_url"),
    [
        ("198.51.100.9", "http://localhost"),
        ("127.0.0.1", "http://attacker.example"),
    ],
)
def test_local_dev_rejects_remote_peer_and_dns_rebinding_host(
    tmp_path: Path,
    peer: str,
    base_url: str,
) -> None:
    settings = local_settings(tmp_path)
    with make_test_client(settings, peer=peer, base_url=base_url) as client:
        response = client.get(
            "/api/v1/research/observed-upland",
            headers={"X-Forwarded-For": "127.0.0.1"},
        )

    assert response.status_code == 403
    assert response.json()["error"]["code"] == "local_loopback_required"
    assert response.headers["cache-control"] == "private, no-store"
    assert response.headers["x-robots-tag"] == "noindex, nofollow, noarchive"


@pytest.mark.parametrize(
    "host",
    ["localhost:abc", "actor@localhost", "localhost/path", "[::1"],
)
def test_local_dev_rejects_malformed_loopback_host_headers(tmp_path: Path, host: str) -> None:
    settings = local_settings(tmp_path)
    with make_test_client(settings, peer="127.0.0.1") as client:
        response = client.get(
            "/api/v1/research/observed-upland",
            headers={"Host": host},
        )

    assert response.status_code == 403
    assert response.json()["error"]["code"] == "local_loopback_required"


def test_local_dev_accepts_ipv4_and_ipv6_loopback_without_trusting_forwarded_for(
    tmp_path: Path,
) -> None:
    settings = local_settings(tmp_path)
    for peer, host in (
        ("127.0.0.1", "localhost"),
        ("::1", "localhost"),
        ("127.0.0.1", "[::1]"),
    ):
        with make_test_client(settings, peer=peer) as client:
            response = client.get(
                "/api/v1/research/observed-upland",
                headers={"Host": host, "X-Forwarded-For": "198.51.100.9"},
            )
        assert response.status_code == 200, response.text


def test_observed_downloads_are_local_only_hash_verified_files(tmp_path: Path) -> None:
    settings = local_settings(tmp_path, include_downloads=True)
    with make_test_client(settings) as client:
        snapshot = client.get("/api/v1/research/observed-upland")
        report = client.get("/api/v1/research/observed-upland/exports/reports")
        template = client.get("/api/v1/research/observed-upland/exports/management-template")

    assert snapshot.json()["downloads"] == {
        "reports_available": True,
        "management_template_available": True,
    }
    assert report.status_code == 200
    assert report.headers["content-type"] == "application/zip"
    assert "observed-upland-research-reports-v0.1.zip" in report.headers["content-disposition"]
    assert report.headers["cache-control"] == "private, no-store"
    assert template.status_code == 200
    assert template.headers["content-type"].startswith("text/csv")
    assert "management-metadata-template-v0.1.csv" in template.headers["content-disposition"]
    assert template.headers["cache-control"] == "private, no-store"


def test_snapshot_does_not_advertise_a_mismatched_report(tmp_path: Path) -> None:
    settings = local_settings(tmp_path, include_downloads=True)
    settings.observed_research_report_sha256 = "f" * 64
    assert_startup_error(settings, "observed_report_checksum_mismatch")


def test_public_demo_does_not_mount_observed_research_routes() -> None:
    with TestClient(create_app(Settings(mode=AppMode.PUBLIC_DEMO))) as client:
        response = client.get("/api/v1/research/observed-upland")

    assert response.status_code == 404


def test_observed_config_is_rejected_outside_local_dev(tmp_path: Path) -> None:
    snapshot_path, digest = write_snapshot(tmp_path)

    with pytest.raises(ValidationError, match="observed research artifacts are local_dev only"):
        Settings(
            mode=AppMode.PUBLIC_DEMO,
            observed_research_snapshot_path=snapshot_path,
            observed_research_snapshot_sha256=digest,
        )


def test_observed_snapshot_checksum_mismatch_fails_closed(tmp_path: Path) -> None:
    settings = local_settings(tmp_path, expected_sha256="f" * 64)
    assert_startup_error(settings, "observed_snapshot_checksum_mismatch")


def test_observed_snapshot_with_group_read_permission_fails_closed(tmp_path: Path) -> None:
    settings = local_settings(tmp_path)
    assert settings.observed_research_snapshot_path is not None
    settings.observed_research_snapshot_path.chmod(0o640)
    assert_startup_error(
        settings,
        "observed_research_not_configured_permissions_too_open",
    )


def test_observed_snapshot_contract_extra_field_fails_closed(tmp_path: Path) -> None:
    payload = snapshot_payload()
    payload["row_level_records"] = [{"row_id": "UF-0001"}]
    settings = local_settings(tmp_path, payload=payload)
    assert_startup_error(settings, "observed_snapshot_contract_error")


def test_observed_snapshot_duplicate_keys_and_non_finite_values_fail_closed(
    tmp_path: Path,
) -> None:
    duplicate_settings = local_settings(tmp_path / "duplicate")
    duplicate_path = duplicate_settings.observed_research_snapshot_path
    assert duplicate_path is not None
    duplicate_text = duplicate_path.read_text(encoding="utf-8")
    field = '"schema_version": "observed-upland-site-snapshot-v0.1"'
    duplicate_path.write_text(
        duplicate_text.replace(field, f"{field},\n  {field}", 1),
        encoding="utf-8",
    )
    duplicate_path.chmod(0o600)
    duplicate_settings.observed_research_snapshot_sha256 = hashlib.sha256(
        duplicate_path.read_bytes()
    ).hexdigest()
    assert_startup_error(duplicate_settings, "observed_snapshot_contract_error")

    non_finite_payload = snapshot_payload()
    non_finite_payload["analysis"]["primary"]["cumulative_variance_ratio"] = float("nan")
    non_finite_settings = local_settings(tmp_path / "non-finite", payload=non_finite_payload)
    assert_startup_error(non_finite_settings, "observed_snapshot_contract_error")


@pytest.mark.parametrize(
    "mutation",
    [
        lambda payload: payload.update(generated_at_utc="2026-07-29T15:06:06+09:00"),
        lambda payload: payload["cohort"].update(candidate_indicators=20),
        lambda payload: payload["qc"].update(missing_measurement_rows=9),
        lambda payload: payload["qc"].update(missing_measurement_cells=999),
        lambda payload: payload["analysis"]["primary"]["bootstrap"][
            "domain_inclusion_frequency"
        ].update(physical=0.1),
        lambda payload: [
            item.update(primary_bootstrap_frequency=0.01)
            for item in payload["indicator_evidence"]
            if item["domain"] == "physical"
        ],
        lambda payload: payload["analysis"]["primary"]["bootstrap"].update(
            iterations_completed=0,
            iterations_failed=1000,
        ),
        lambda payload: payload["analysis"]["sensitivities"][0].update(
            retained_component_count=999
        ),
        lambda payload: payload["analysis"]["sensitivities"][0].update(jaccard_with_primary=0.999),
        lambda payload: payload["analysis"]["primary"]["selected_indicator_ids"].append(
            "not_in_evidence"
        ),
        lambda payload: payload["indicator_evidence"][0].update(display_name="잘못된 지표명"),
        lambda payload: payload["gates"].pop(),
    ],
)
def test_observed_snapshot_cross_invariants_fail_closed(
    tmp_path: Path,
    mutation: Any,
) -> None:
    payload = snapshot_payload()
    mutation(payload)
    settings = local_settings(tmp_path, payload=payload)
    assert_startup_error(settings, "observed_snapshot_contract_error")


def test_report_archive_path_escape_and_embedded_snapshot_mismatch_fail_closed(
    tmp_path: Path,
) -> None:
    settings = local_settings(tmp_path, include_downloads=True)
    report_path = settings.observed_research_report_path
    snapshot_path = settings.observed_research_snapshot_path
    assert report_path is not None and snapshot_path is not None
    with zipfile.ZipFile(report_path, "a", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("../escaped.md", "private")
    report_path.chmod(0o600)
    settings.observed_research_report_sha256 = hashlib.sha256(report_path.read_bytes()).hexdigest()
    assert_startup_error(settings, "observed_report_contract_error")

    mismatch_settings = local_settings(tmp_path / "mismatch", include_downloads=True)
    mismatch_report = mismatch_settings.observed_research_report_path
    assert mismatch_report is not None
    write_report_archive(mismatch_report, b"{}")
    mismatch_settings.observed_research_report_sha256 = hashlib.sha256(
        mismatch_report.read_bytes()
    ).hexdigest()
    assert_startup_error(mismatch_settings, "observed_report_contract_error")


@pytest.mark.parametrize(
    "unsafe_metadata",
    [
        "archive_comment",
        "row_id_filename",
        "backslash_path",
        "symlink_member",
        "row_level_json",
        "certification_markdown",
        "binary_markdown",
        "compression_ratio",
        "duplicate_name",
    ],
)
def test_report_archive_metadata_channels_fail_closed(
    tmp_path: Path,
    unsafe_metadata: str,
) -> None:
    settings = local_settings(tmp_path, include_downloads=True)
    report_path = settings.observed_research_report_path
    snapshot_path = settings.observed_research_snapshot_path
    assert report_path is not None and snapshot_path is not None
    snapshot_content = snapshot_path.read_bytes()
    if unsafe_metadata == "archive_comment":
        write_report_archive(report_path, snapshot_content, archive_comment=b"UF-0001")
    elif unsafe_metadata == "symlink_member":
        write_report_archive(
            report_path,
            snapshot_content,
            symlink_member="01_research_design.md",
        )
    elif unsafe_metadata == "row_level_json":
        write_report_archive(
            report_path,
            snapshot_content,
            study_contract_content=json.dumps({"records": [{"measurement": 1.0}]}),
        )
    elif unsafe_metadata == "certification_markdown":
        write_report_archive(
            report_path,
            snapshot_content,
            markdown_overrides={"01_research_design.md": "certification_number: 123456"},
        )
    elif unsafe_metadata == "binary_markdown":
        write_report_archive(
            report_path,
            snapshot_content,
            markdown_overrides={"01_research_design.md": b"\xff\xfe\x00"},
        )
    elif unsafe_metadata == "compression_ratio":
        write_report_archive(
            report_path,
            snapshot_content,
            markdown_overrides={"01_research_design.md": b"A" * 1_000_000},
        )
    else:
        with zipfile.ZipFile(report_path, "a", compression=zipfile.ZIP_DEFLATED) as archive:
            if unsafe_metadata == "row_id_filename":
                archive.writestr(f"{REPORT_ROOT}/UF-0001.md", "row marker in filename")
            elif unsafe_metadata == "duplicate_name":
                with pytest.warns(UserWarning, match="Duplicate name"):
                    archive.writestr(f"{REPORT_ROOT}/README.md", "duplicate")
            else:
                archive.writestr(f"{REPORT_ROOT}/nested\\..\\row.md", "unsafe path")
        report_path.chmod(0o600)
    settings.observed_research_report_sha256 = hashlib.sha256(report_path.read_bytes()).hexdigest()
    assert_startup_error(settings, "observed_report_contract_error")


@pytest.mark.parametrize(
    "unsafe_template",
    [
        "formula",
        "zero_source_row",
        "missing_row",
        "duplicate_source_key",
        "prefilled_metadata",
    ],
)
def test_management_template_formula_and_row_count_fail_closed(
    tmp_path: Path,
    unsafe_template: str,
) -> None:
    settings = local_settings(tmp_path, include_downloads=True)
    template_path = settings.observed_management_template_path
    assert template_path is not None
    lines = template_path.read_text(encoding="utf-8").splitlines()
    if unsafe_template == "formula":
        lines[1] = lines[1] + "=1+1"
    elif unsafe_template == "zero_source_row":
        fields = lines[1].split(",")
        fields[1] = "0"
        lines[1] = ",".join(fields)
    elif unsafe_template == "missing_row":
        lines.pop()
    elif unsafe_template == "duplicate_source_key":
        first_fields = lines[1].split(",")
        second_fields = lines[2].split(",")
        second_fields[2] = first_fields[2]
        second_fields[4] = first_fields[4]
        lines[2] = ",".join(second_fields)
    else:
        fields = lines[1].split(",")
        fields[5] = "organic"
        lines[1] = ",".join(fields)
    template_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    template_path.chmod(0o600)
    settings.observed_management_template_sha256 = hashlib.sha256(
        template_path.read_bytes()
    ).hexdigest()
    assert_startup_error(settings, "management_template_contract_error")


def test_artifacts_are_read_once_at_startup_and_symlink_paths_fail_closed(tmp_path: Path) -> None:
    settings = local_settings(tmp_path / "cached")
    snapshot_path = settings.observed_research_snapshot_path
    assert snapshot_path is not None
    with make_test_client(settings) as client:
        first = client.get("/api/v1/research/observed-upland")
        snapshot_path.write_text("{}", encoding="utf-8")
        snapshot_path.chmod(0o600)
        second = client.get("/api/v1/research/observed-upland")
    assert first.status_code == second.status_code == 200
    assert first.content == second.content

    symlink_settings = local_settings(tmp_path / "symlink")
    target = symlink_settings.observed_research_snapshot_path
    assert target is not None
    link = target.parent / "snapshot-link.json"
    link.symlink_to(target)
    symlink_settings.observed_research_snapshot_path = link
    assert_startup_error(
        symlink_settings,
        "observed_research_not_configured_unsafe_path",
    )

    fifo_settings = local_settings(tmp_path / "fifo")
    fifo_path = fifo_settings.observed_research_snapshot_path
    assert fifo_path is not None
    fifo_path.unlink()
    os.mkfifo(fifo_path, mode=0o600)
    assert_startup_error(
        fifo_settings,
        "observed_research_not_configured_unavailable",
    )


def test_local_route_without_snapshot_configuration_is_not_available(tmp_path: Path) -> None:
    settings = Settings(
        mode=AppMode.LOCAL_DEV,
        database_url=f"sqlite+pysqlite:///{tmp_path / 'local.db'}",
        auto_create_schema=True,
    )
    with make_test_client(settings) as client:
        response = client.get("/api/v1/research/observed-upland")

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "route_not_found"
