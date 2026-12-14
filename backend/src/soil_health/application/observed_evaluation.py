"""Verified, preloaded local artifact for the observed evaluation-design lab.

The evaluation framework is a separate artifact from the observed-research snapshot. It
is loaded from a fixed, owner-only, hash-pinned path and is cross-checked against the
already-verified base snapshot so the two local artifacts provably describe the same
study (same source workbook hash, same 21-indicator dictionary).
"""

import json
import re
from dataclasses import dataclass

from pydantic import ValidationError

from soil_health.api.errors import ApiError
from soil_health.api.schemas.observed_evaluation import ObservedEvaluationFramework
from soil_health.application.artifact_verification import (
    read_verified_owner_only_file,
    reject_duplicate_json_pairs,
    reject_non_finite_json_constant,
)
from soil_health.application.observed_research import ObservedResearchArtifacts
from soil_health.config import Settings

_MAX_FRAMEWORK_BYTES = 512 * 1024
_FRAMEWORK_FORBIDDEN_PATTERNS = (
    re.compile(rb"\bUF-\d{4}\b"),
    re.compile(rb"/" + rb"home/"),
    re.compile(rb'"(?:row_id|source_excel_row|street_address|latitude|longitude|gps)"\s*:'),
)


@dataclass(frozen=True, slots=True)
class ObservedEvaluationArtifacts:
    framework: ObservedEvaluationFramework


def _parse_framework(content: bytes) -> ObservedEvaluationFramework:
    if any(pattern.search(content) for pattern in _FRAMEWORK_FORBIDDEN_PATTERNS):
        raise ApiError(
            503,
            "observed_evaluation_contract_error",
            "평가 설계 framework에 행 단위 또는 로컬 경로 표식이 포함되어 있습니다.",
        )
    try:
        json.loads(
            content.decode("utf-8"),
            object_pairs_hook=reject_duplicate_json_pairs,
            parse_constant=reject_non_finite_json_constant,
        )
        return ObservedEvaluationFramework.model_validate_json(content, strict=True)
    except (UnicodeDecodeError, json.JSONDecodeError, ValidationError, ValueError) as exc:
        raise ApiError(
            503,
            "observed_evaluation_contract_error",
            "평가 설계 framework가 엄격한 API 계약과 일치하지 않습니다.",
        ) from exc


def _cross_check_base(
    framework: ObservedEvaluationFramework,
    base: ObservedResearchArtifacts,
) -> None:
    snapshot = base.snapshot
    link = framework.base_snapshot
    if link.snapshot_schema_version != snapshot.schema_version:
        raise ApiError(
            503,
            "observed_evaluation_base_mismatch",
            "평가 framework가 참조한 snapshot 버전이 로드된 관측 snapshot과 다릅니다.",
        )
    if link.source_sha256 != snapshot.source.source_sha256:
        raise ApiError(
            503,
            "observed_evaluation_base_mismatch",
            "평가 framework의 원본 workbook 해시가 관측 snapshot과 일치하지 않습니다.",
        )
    if link.claim_type != snapshot.project.claim_type:
        raise ApiError(
            503,
            "observed_evaluation_base_mismatch",
            "평가 framework의 주장 유형이 관측 snapshot과 일치하지 않습니다.",
        )
    if link.candidate_indicator_count != snapshot.cohort.candidate_indicators:
        raise ApiError(
            503,
            "observed_evaluation_base_mismatch",
            "평가 framework의 후보 지표 수가 관측 snapshot과 일치하지 않습니다.",
        )


def load_observed_evaluation_framework(
    settings: Settings,
    base: ObservedResearchArtifacts,
) -> ObservedEvaluationArtifacts:
    if not settings.observed_evaluation_enabled:
        raise ApiError(
            404,
            "observed_evaluation_not_enabled",
            "평가 설계 실험실 기능이 활성화되지 않았습니다.",
        )
    content = read_verified_owner_only_file(
        settings.observed_evaluation_snapshot_path,
        settings.observed_evaluation_snapshot_sha256,
        artifact_label="관측 평가 설계 framework",
        not_configured_code="observed_evaluation_not_configured",
        checksum_code="observed_evaluation_checksum_mismatch",
        max_bytes=_MAX_FRAMEWORK_BYTES,
    )
    framework = _parse_framework(content)
    _cross_check_base(framework, base)
    return ObservedEvaluationArtifacts(framework=framework)
