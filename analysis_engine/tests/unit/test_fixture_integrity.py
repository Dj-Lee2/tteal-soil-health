from __future__ import annotations

import json
from dataclasses import replace

import pytest

import soil_mds.fixtures as fixtures
from soil_mds import FixtureIntegrityError


def test_manifest_missing_required_field_is_blocked(monkeypatch) -> None:
    payload = {"manifest_version": "fixture-manifest-v0.1"}
    fixtures.load_fixture_manifest.cache_clear()
    monkeypatch.setattr(fixtures, "_resource_bytes", lambda name: json.dumps(payload).encode())

    with pytest.raises(FixtureIntegrityError, match="missing fields"):
        fixtures.load_fixture_manifest()
    fixtures.load_fixture_manifest.cache_clear()


@pytest.mark.parametrize(
    ("field", "value", "message"),
    [
        ("synthetic", False, "synthetic=true"),
        ("validation_level", "validated", "exploratory"),
        ("directionality_used_for_mds", True, "directionality"),
        ("indicators", {}, "indicators array"),
        ("indicators", ["bad"], "entry must be an object"),
        ("indicators", [{}], "invalid indicator dictionary entry"),
    ],
)
def test_dictionary_contract_tampering_is_blocked(monkeypatch, field: str, value: object, message: str) -> None:
    manifest = fixtures.load_fixture_manifest()
    payload = json.loads(fixtures._resource_bytes(manifest.dictionary_path))
    payload[field] = value
    original = fixtures._resource_bytes
    monkeypatch.setattr(
        fixtures,
        "_resource_bytes",
        lambda name: json.dumps(payload).encode() if name == manifest.dictionary_path else original(name),
    )

    with pytest.raises(FixtureIntegrityError, match=message):
        fixtures._load_dictionary(manifest)


def test_fixture_checksum_and_dictionary_checksum_tampering_are_blocked() -> None:
    manifest = fixtures.load_fixture_manifest()

    with pytest.raises(FixtureIntegrityError, match="fixture checksum mismatch"):
        fixtures.verify_fixture_manifest(replace(manifest, fixture_sha256="0" * 64))
    with pytest.raises(FixtureIntegrityError, match="dictionary checksum mismatch"):
        fixtures.verify_fixture_manifest(replace(manifest, dictionary_sha256="0" * 64))


@pytest.mark.parametrize(
    ("changes", "message"),
    [
        ({"synthetic": False}, "synthetic exploratory"),
        ({"row_count": 71}, "row count mismatch"),
        ({"indicator_count": 11}, "indicator count mismatch"),
        ({"site_count": 17}, "design metadata"),
        ({"years": (2022, 2024)}, "design metadata"),
    ],
)
def test_fixture_manifest_design_tampering_is_blocked(changes: dict[str, object], message: str) -> None:
    manifest = replace(fixtures.load_fixture_manifest(), **changes)

    with pytest.raises(FixtureIntegrityError, match=message):
        fixtures.verify_fixture_manifest(manifest)


def test_fixture_missing_indicator_column_and_bad_value_are_blocked(monkeypatch) -> None:
    manifest = fixtures.load_fixture_manifest()
    indicators = fixtures._load_dictionary(manifest)
    original = fixtures._resource_bytes

    monkeypatch.setattr(
        fixtures,
        "_resource_bytes",
        lambda name: b"row_id,year\n1,2024\n" if name == manifest.fixture_path else original(name),
    )
    with pytest.raises(FixtureIntegrityError, match="missing indicator columns"):
        fixtures._parse_fixture(manifest, indicators)

    header = [
        "row_id",
        "sample_id",
        "site_id",
        "analysis_unit_id",
        "resampling_unit_id",
        "year",
        "depth_from_cm",
        "depth_to_cm",
        "synthetic",
        *(indicator.indicator_id for indicator in indicators),
    ]
    values = ["r", "s", "site", "site", "site", "bad-year", "0", "15", "true", *(["1"] * len(indicators))]
    bad_csv = (",".join(header) + "\n" + ",".join(values) + "\n").encode()
    monkeypatch.setattr(
        fixtures,
        "_resource_bytes",
        lambda name: bad_csv if name == manifest.fixture_path else original(name),
    )
    with pytest.raises(FixtureIntegrityError, match="cannot parse synthetic fixture line"):
        fixtures._parse_fixture(manifest, indicators)
