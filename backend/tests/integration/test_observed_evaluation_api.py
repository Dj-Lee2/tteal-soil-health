import hashlib
import json
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from tests.integration.test_observed_research_api import (
    SOURCE_SHA256,
    assert_startup_error,
    make_test_client,
    write_snapshot,
)

from soil_health.api.schemas.observed_evaluation import indicator_dictionary_sha256
from soil_health.api.schemas.observed_research import OBSERVED_INDICATOR_CATALOG
from soil_health.config import AppMode, Settings
from soil_health.main import create_app


def framework_payload(*, source_sha256: str = SOURCE_SHA256) -> dict[str, Any]:
    analysis_indicators = [
        {
            "reference_label": display_name,
            "domain": domain,
            "disposition": "analysis_candidate",
            "analysis_indicator_id": indicator_id,
            "rationale": "측정 타당성과 반복성이 확인된 분석 후보입니다.",
        }
        for indicator_id, (display_name, domain) in OBSERVED_INDICATOR_CATALOG.items()
    ]
    indicators = [
        *analysis_indicators,
        {
            "reference_label": "공극률",
            "domain": "physical",
            "disposition": "excluded_redundancy",
            "analysis_indicator_id": None,
            "rationale": "용적밀도와 상관이 매우 높아 PCA 동시 투입에서 제외했습니다.",
        },
        {
            "reference_label": "토성",
            "domain": "texture",
            "disposition": "context_only",
            "analysis_indicator_id": None,
            "rationale": "점수 후보가 아니라 층화·해석용 맥락 변수로 유지합니다.",
        },
    ]
    return {
        "schema_version": "observed-upland-evaluation-framework-v0.1",
        "generated_at_utc": "2026-07-30T10:00:00Z",
        "confidentiality": "private_local_aggregate",
        "claim_type": "exploratory_model_design",
        "validation_level": "exploratory",
        "reference_source": {
            "kind": "reference_design_pdf",
            "title": "유기농경지 밭 토양 건전성 평가체계 구축 및 증진기술 개발",
            "sha256": "b" * 64,
            "author_metadata": "농촌진흥청 기획재정담당관실",
            "pages": 1,
            "interpretation_status": "candidate_design_not_approved_evaluation_method",
            "notes": "문헌·승인 기록이 문서에 없어 후보 설계안으로 취급합니다.",
        },
        "base_snapshot": {
            "snapshot_schema_version": "observed-upland-site-snapshot-v0.1",
            "source_sha256": source_sha256,
            "claim_type": "exploratory_indicator_selection",
            "candidate_indicator_count": len(OBSERVED_INDICATOR_CATALOG),
            "indicator_dictionary_sha256": indicator_dictionary_sha256(),
        },
        "indicator_candidates": {
            "reference_candidate_count": 22,
            "analysis_candidate_count": len(OBSERVED_INDICATOR_CATALOG),
            "steps": [
                {
                    "step_order": 1,
                    "label": "원 후보군",
                    "detail": "물리 5·화학 10·생물 7",
                    "input_count": 22,
                    "output_count": 22,
                },
                {
                    "step_order": 2,
                    "label": "중복 검토",
                    "detail": "용적밀도·공극률 중복으로 공극률 제외",
                    "input_count": 22,
                    "output_count": 21,
                },
                {
                    "step_order": 3,
                    "label": "분석 후보 확정",
                    "detail": "21개 분석 후보 고정",
                    "input_count": 21,
                    "output_count": 21,
                },
            ],
            "indicators": indicators,
        },
        "methods": [
            {
                "method_id": "pca_mds",
                "name": "PCA-MDS",
                "family": "mds_selection",
                "status": "exploratory_only",
                "summary": "전체 지표 PCA로 대표지표를 탐색합니다.",
                "formula_reference": "고유값>1, 최고 적재 10% 이내",
                "provenance": "참고 PDF 단계2",
                "caveats": ["적재량은 건강 중요도가 아님"],
            },
            {
                "method_id": "eo_mds",
                "name": "EO-MDS",
                "family": "mds_selection",
                "status": "insufficient_evidence",
                "summary": "문헌·전문가 판단 기반 선발.",
                "formula_reference": None,
                "provenance": "참고 PDF 단계2",
                "caveats": ["전문가 목록은 정답이 아님"],
            },
            {
                "method_id": "linear_score",
                "name": "선형 점수식",
                "family": "scoring",
                "status": "available",
                "summary": "상·하향·최적범위형 선형 점수.",
                "formula_reference": "S=(x-a)/(b-a)·척도, clip",
                "provenance": "통계 검토",
                "caveats": ["0~1 vs 0~100 척도 명시 필요"],
            },
            {
                "method_id": "cnd_score",
                "name": "CND",
                "family": "scoring",
                "status": "insufficient_evidence",
                "summary": "누적분포 기반 상대점수.",
                "formula_reference": None,
                "provenance": "참고 PDF 단계3",
                "caveats": ["독립 기준분포 고정 전 절대평가 금지"],
            },
            {
                "method_id": "equal_weight",
                "name": "등가 가중",
                "family": "weighting",
                "status": "available",
                "summary": "모든 지표 동일 가중 baseline.",
                "formula_reference": "w_i=1/n",
                "provenance": "통계 검토",
                "caveats": ["비교 baseline"],
            },
            {
                "method_id": "commonality_weight",
                "name": "공통성 가중",
                "family": "weighting",
                "status": "exploratory_only",
                "summary": "PCA 공통성 기반 가중.",
                "formula_reference": None,
                "provenance": "참고 PDF 단계4",
                "caveats": ["표본 공분산 구조일 뿐"],
            },
            {
                "method_id": "additive_index",
                "name": "단순가법",
                "family": "integration",
                "status": "available",
                "summary": "가중 평균 통합 baseline.",
                "formula_reference": "Σ w_i·s_i",
                "provenance": "통계 검토",
                "caveats": ["순서 불변"],
            },
            {
                "method_id": "area_index",
                "name": "면적법",
                "family": "integration",
                "status": "blocked",
                "summary": "레이더 면적 통합.",
                "formula_reference": "0.5·sin(2π/n)·Σ s_i·s_{i+1}",
                "provenance": "참고 PDF 단계4",
                "caveats": ["지표 배열 순서 의존"],
            },
            {
                "method_id": "sensitivity_index_si",
                "name": "권역 SI",
                "family": "comparison_diagnostic",
                "status": "blocked",
                "summary": "권역 최대/최소 비.",
                "formula_reference": "max/min",
                "provenance": "참고 PDF 단계5",
                "caveats": ["최소값 근처에서 폭증"],
            },
            {
                "method_id": "grouped_nested_cv",
                "name": "Grouped nested CV",
                "family": "validation",
                "status": "insufficient_evidence",
                "summary": "군집 보존 중첩 교차검증.",
                "formula_reference": None,
                "provenance": "게이트 문서",
                "caveats": ["자료 확보 후 수행"],
            },
        ],
        "stage_gates": [
            {
                "stage_id": "candidate_indicators",
                "order": 1,
                "label": "후보 지표",
                "status": "CONDITIONAL",
                "summary": "데이터 사전·QC는 진행 가능.",
                "unlock_requirements": ["22개 지표 사전 확정"],
            },
            {
                "stage_id": "representative_selection",
                "order": 2,
                "label": "대표지표 선발",
                "status": "CONDITIONAL",
                "summary": "PCA 탐색만 가능.",
                "unlock_requirements": ["선발 안정성 사전 고정"],
            },
            {
                "stage_id": "indicator_scoring",
                "order": 3,
                "label": "지표 점수화",
                "status": "BLOCKED",
                "summary": "방향·기준 미승인.",
                "unlock_requirements": ["지표별 방향 승인"],
            },
            {
                "stage_id": "weighting_integration",
                "order": 4,
                "label": "가중·통합",
                "status": "BLOCKED",
                "summary": "점수 명세 확정 전 차단.",
                "unlock_requirements": ["baseline 승인"],
            },
            {
                "stage_id": "model_validation",
                "order": 5,
                "label": "모형 검증",
                "status": "BLOCKED",
                "summary": "외부 준거 없음.",
                "unlock_requirements": ["독립 외부 준거 확보"],
            },
        ],
        "publication_gate": {
            "status": "locked",
            "summary": "운영 점수·등급 공개 조건",
            "unlock_requirements": ["외부 타당화 통과", "재식별 위험 검토"],
        },
        "indicator_scoring_candidates": [
            {
                "indicator_id": indicator_id,
                "display_name": display_name,
                "domain": domain,
                "direction_candidate": "more_is_better",
                "curve_shape": "more",
                "reference_basis": "smaf",
                "reference_low": None,
                "reference_high": None,
                "unit": None,
                "source_citation": "SMAF(Andrews et al. 2004)",
                "status": "pending_expert_review",
                "confirmation_required": True,
                "note": None,
            }
            for indicator_id, (display_name, domain) in OBSERVED_INDICATOR_CATALOG.items()
        ],
        "scientific_boundaries": [
            "PDF를 확정 평가법으로 간주하지 않습니다.",
            "적재량·공통성을 건강 중요도로 쓰지 않습니다.",
        ],
        "unsupported_uses": ["개별 관리행위의 인과효과 판정", "미관측 지역 자동 처방"],
    }


def write_framework(tmp_path: Path, payload: dict[str, Any] | None = None) -> tuple[Path, str]:
    tmp_path.mkdir(parents=True, exist_ok=True)
    path = tmp_path / "evaluation-framework.json"
    content = json.dumps(
        payload or framework_payload(), ensure_ascii=False, sort_keys=True
    ).encode()
    path.write_bytes(content)
    path.chmod(0o600)
    return path, hashlib.sha256(content).hexdigest()


def evaluation_settings(
    tmp_path: Path,
    *,
    framework: dict[str, Any] | None = None,
    framework_sha256: str | None = None,
) -> Settings:
    snapshot_path, snapshot_sha256 = write_snapshot(tmp_path)
    framework_path, actual_framework_sha256 = write_framework(tmp_path, framework)
    return Settings(
        mode=AppMode.LOCAL_DEV,
        database_url=f"sqlite+pysqlite:///{tmp_path / 'local.db'}",
        auto_create_schema=True,
        observed_research_enabled=True,
        observed_research_snapshot_path=snapshot_path,
        observed_research_snapshot_sha256=snapshot_sha256,
        observed_evaluation_enabled=True,
        observed_evaluation_snapshot_path=framework_path,
        observed_evaluation_snapshot_sha256=framework_sha256 or actual_framework_sha256,
    )


def test_evaluation_framework_is_served_aggregate_only(tmp_path: Path) -> None:
    settings = evaluation_settings(tmp_path)
    with make_test_client(settings) as client:
        response = client.get("/api/v1/research/observed-upland/evaluation-framework")

    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "private, no-store"
    body = response.json()
    assert body["schema_version"] == "observed-upland-evaluation-framework-v0.1"
    assert body["claim_type"] == "exploratory_model_design"
    assert body["indicator_candidates"]["reference_candidate_count"] == 22
    assert body["indicator_candidates"]["analysis_candidate_count"] == len(
        OBSERVED_INDICATOR_CATALOG
    )
    assert [gate["status"] for gate in body["stage_gates"]] != ["PASS"] * 5
    assert body["publication_gate"]["status"] == "locked"
    candidates = body["indicator_scoring_candidates"]
    assert len(candidates) == len(OBSERVED_INDICATOR_CATALOG)
    assert {item["indicator_id"] for item in candidates} == set(OBSERVED_INDICATOR_CATALOG)
    assert all(item["status"] == "pending_expert_review" for item in candidates)
    assert all(item["confirmation_required"] is True for item in candidates)
    serialized = json.dumps(body, ensure_ascii=False).lower()
    for forbidden in ("shi_score", "grade", "row_id", "source_excel_row", "street_address"):
        assert forbidden not in serialized


def test_public_demo_does_not_mount_evaluation_route() -> None:
    with TestClient(create_app(Settings(mode=AppMode.PUBLIC_DEMO))) as client:
        response = client.get("/api/v1/research/observed-upland/evaluation-framework")

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "route_not_found"


def test_evaluation_requires_observed_research(tmp_path: Path) -> None:
    framework_path, framework_sha256 = write_framework(tmp_path)
    with pytest.raises(ValidationError, match="requires observed_research_enabled"):
        Settings(
            mode=AppMode.LOCAL_DEV,
            database_url=f"sqlite+pysqlite:///{tmp_path / 'local.db'}",
            observed_evaluation_enabled=True,
            observed_evaluation_snapshot_path=framework_path,
            observed_evaluation_snapshot_sha256=framework_sha256,
        )


def test_evaluation_config_rejected_outside_local_dev(tmp_path: Path) -> None:
    framework_path, framework_sha256 = write_framework(tmp_path)
    with pytest.raises(ValidationError, match="local_dev only"):
        Settings(
            mode=AppMode.PUBLIC_DEMO,
            observed_evaluation_enabled=True,
            observed_evaluation_snapshot_path=framework_path,
            observed_evaluation_snapshot_sha256=framework_sha256,
        )


def test_evaluation_checksum_mismatch_fails_closed(tmp_path: Path) -> None:
    settings = evaluation_settings(tmp_path, framework_sha256="f" * 64)
    assert_startup_error(settings, "observed_evaluation_checksum_mismatch")


def test_evaluation_permissions_too_open_fails_closed(tmp_path: Path) -> None:
    settings = evaluation_settings(tmp_path)
    assert settings.observed_evaluation_snapshot_path is not None
    settings.observed_evaluation_snapshot_path.chmod(0o640)
    assert_startup_error(settings, "observed_evaluation_not_configured_permissions_too_open")


def test_evaluation_extra_field_fails_closed(tmp_path: Path) -> None:
    payload = framework_payload()
    payload["shi_score"] = 55
    settings = evaluation_settings(tmp_path, framework=payload)
    assert_startup_error(settings, "observed_evaluation_contract_error")


def test_evaluation_base_source_mismatch_fails_closed(tmp_path: Path) -> None:
    payload = framework_payload(source_sha256="e" * 64)
    settings = evaluation_settings(tmp_path, framework=payload)
    assert_startup_error(settings, "observed_evaluation_base_mismatch")


def test_evaluation_dictionary_checksum_mismatch_fails_closed(tmp_path: Path) -> None:
    payload = framework_payload()
    payload["base_snapshot"]["indicator_dictionary_sha256"] = "a" * 64
    settings = evaluation_settings(tmp_path, framework=payload)
    assert_startup_error(settings, "observed_evaluation_contract_error")


@pytest.mark.parametrize(
    "mutation",
    [
        lambda payload: payload["stage_gates"][0].update(status="PASS"),
        lambda payload: payload["indicator_candidates"].update(analysis_candidate_count=20),
        lambda payload: payload["methods"].pop(),
        lambda payload: payload.update(generated_at_utc="2026-07-30T19:00:00+09:00"),
        lambda payload: payload["indicator_scoring_candidates"][0].update(curve_shape="less"),
        lambda payload: payload["indicator_scoring_candidates"][0].update(status="approved"),
        lambda payload: payload["indicator_scoring_candidates"].pop(),
    ],
)
def test_evaluation_contract_invariants_fail_closed(tmp_path: Path, mutation: Any) -> None:
    payload = framework_payload()
    mutation(payload)
    settings = evaluation_settings(tmp_path, framework=payload)
    assert_startup_error(settings, "observed_evaluation_contract_error")
