"""Unit tests for the PADDY (논) observed-research snapshot contract.

The committed public aggregate frontend/public/observed-snapshot-paddy-v0.1.json is the
valid baseline (this doubles as a parity guard: the shipped artifact must conform). Each
rejection test deep-copies that baseline, applies one violation, and asserts the strict
paddy model refuses it.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

from soil_health.api.schemas.observed_research_paddy import (
    OBSERVED_PADDY_INDICATOR_CATALOG,
    ObservedPaddyResearchSnapshot,
)

PUBLIC_SNAPSHOT = (
    Path(__file__).resolve().parents[3]
    / "frontend"
    / "public"
    / "observed-snapshot-paddy-v0.1.json"
)


def baseline() -> dict[str, Any]:
    payload: dict[str, Any] = json.loads(PUBLIC_SNAPSHOT.read_text(encoding="utf-8"))
    return payload


def validate(payload: dict[str, Any]) -> ObservedPaddyResearchSnapshot:
    # The model is strict; datetimes only coerce from JSON, so validate the way the
    # builder and the served artifact are validated — from a JSON document.
    serialized = json.dumps(payload, ensure_ascii=False, allow_nan=False).encode("utf-8")
    return ObservedPaddyResearchSnapshot.model_validate_json(serialized, strict=True)


def test_committed_public_paddy_snapshot_validates_strictly() -> None:
    snapshot = ObservedPaddyResearchSnapshot.model_validate_json(
        PUBLIC_SNAPSHOT.read_bytes(), strict=True
    )
    assert snapshot.schema_version == "observed-paddy-site-snapshot-v0.1"
    assert snapshot.cohort.land_use == "논"
    assert snapshot.cohort.localities is None
    assert snapshot.cohort.candidate_indicators == 21
    assert snapshot.cohort.total_samples == 800
    assert snapshot.cohort.complete_case_samples == 799
    assert {item.indicator_id for item in snapshot.indicator_evidence} == set(
        OBSERVED_PADDY_INDICATOR_CATALOG
    )
    # Paddy skips domain diagnostics -> every domain frequency is null.
    assert all(
        item.domain_transformed_frequency is None and item.domain_raw_frequency is None
        for item in snapshot.indicator_evidence
    )


def test_catalog_is_upland_minus_ec_plus_silicate() -> None:
    assert "available_silicate" in OBSERVED_PADDY_INDICATOR_CATALOG
    assert "ec" not in OBSERVED_PADDY_INDICATOR_CATALOG
    assert len(OBSERVED_PADDY_INDICATOR_CATALOG) == 21


def test_localities_may_be_a_count_between_regions_and_total() -> None:
    payload = baseline()
    payload["cohort"]["localities"] = 78
    snapshot = validate(payload)
    assert snapshot.cohort.localities == 78


def test_localities_below_region_count_is_rejected() -> None:
    payload = baseline()
    payload["cohort"]["localities"] = 3  # fewer than the 8 regions
    with pytest.raises(ValidationError):
        validate(payload)


def test_land_use_must_be_paddy() -> None:
    payload = baseline()
    payload["cohort"]["land_use"] = "밭"
    with pytest.raises(ValidationError):
        validate(payload)


def test_schema_version_must_be_paddy() -> None:
    payload = baseline()
    payload["schema_version"] = "observed-upland-site-snapshot-v0.1"
    with pytest.raises(ValidationError):
        validate(payload)


def test_upland_domain_robust_tier_is_rejected() -> None:
    payload = baseline()
    payload["indicator_evidence"][0]["evidence_tier"] = "A_domain_robust_candidate"
    with pytest.raises(ValidationError):
        validate(payload)


def test_domain_frequency_may_carry_a_value_when_present() -> None:
    payload = baseline()
    payload["indicator_evidence"][0]["domain_transformed_frequency"] = 0.5
    snapshot = validate(payload)
    assert snapshot.indicator_evidence[0].domain_transformed_frequency == 0.5


def test_evidence_ids_must_equal_paddy_catalog() -> None:
    payload = baseline()
    # Rename an indicator to the upland-only 'ec' -> catalog set no longer matches.
    payload["indicator_evidence"][0]["indicator_id"] = "ec"
    with pytest.raises(ValidationError):
        validate(payload)


def test_missing_rows_must_equal_complete_case_exclusions() -> None:
    payload = baseline()
    payload["qc"]["missing_measurement_rows"] = 2  # cohort excludes exactly 1
    with pytest.raises(ValidationError):
        validate(payload)


def test_cohort_counts_must_sum_to_total() -> None:
    payload = baseline()
    payload["cohort"]["complete_case_samples"] = 700
    with pytest.raises(ValidationError):
        validate(payload)


def test_regional_epsilon_must_match_evidence() -> None:
    payload = baseline()
    payload["regional_comparison"]["effects"][0]["epsilon_squared"] = 0.123456
    with pytest.raises(ValidationError):
        validate(payload)
