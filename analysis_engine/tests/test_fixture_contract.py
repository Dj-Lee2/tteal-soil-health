from __future__ import annotations

import json
from importlib.resources import files

from soil_mds import load_demo_dataset
from soil_mds.fixtures import load_fixture_manifest, verify_fixture_manifest


def test_demo_fixture_is_explicitly_synthetic_and_has_required_design() -> None:
    dataset = load_demo_dataset()

    assert dataset.synthetic is True
    assert "synthetic" in dataset.source.lower()
    assert len(dataset.rows) >= 72
    assert len({row["site_id"] for row in dataset.rows}) == len(dataset.rows)
    assert all(row["analysis_unit_id"] == row["site_id"] for row in dataset.rows)
    assert all(row["resampling_unit_id"] == row["site_id"] for row in dataset.rows)
    assert len({row["year"] for row in dataset.rows}) > 1
    assert all(row["synthetic"] is True for row in dataset.rows)
    assert len({row["row_id"] for row in dataset.rows}) == len(dataset.rows)
    assert len({row["sample_id"] for row in dataset.rows}) == len(dataset.rows)


def test_indicator_dictionary_has_exact_v0_1_domains_and_machine_fields() -> None:
    dataset = load_demo_dataset()
    domains = [indicator.domain for indicator in dataset.indicators]

    assert len(dataset.indicators) == 12
    assert domains.count("physical") == 3
    assert domains.count("chemical") == 5
    assert domains.count("biological") == 4
    for indicator in dataset.indicators:
        payload = indicator.to_dict()
        assert payload["indicator_id"]
        assert payload["display_name"]
        assert payload["canonical_unit"]
        assert payload["aliases"]
        assert payload["measurement_method_code"] == "SYNTHETIC_NOT_MEASURED"
        assert payload["missing_codes"]
        assert payload["direction_candidate"] is None
        assert payload["direction_status"] == "unverified_not_used_in_mds"
        assert payload["synthetic"] is True


def test_fixture_contains_no_outcome_score_shi_or_grade_columns() -> None:
    dataset = load_demo_dataset()
    columns = {key.lower() for key in dataset.rows[0]}

    assert columns.isdisjoint({"outcome", "score", "shi", "grade", "rating", "yield"})


def test_fixture_and_dictionary_checksums_match_frozen_manifest() -> None:
    manifest = load_fixture_manifest()

    verify_fixture_manifest(manifest)
    assert manifest.synthetic is True
    assert manifest.fixture_sha256 == "da38eabfb2953e731d72edc1b40523cb11b2adad3aca406ee8e321fc800b3167"
    assert manifest.dictionary_sha256 == "1835a8fb9098cd306eb9345be505cff12e5bd7722016c2af271ae3ecfba75c56"


def test_raw_dictionary_document_is_valid_json_and_marks_synthetic() -> None:
    dictionary_file = files("soil_mds.data").joinpath("indicator_dictionary_v0_1.json")
    payload = json.loads(dictionary_file.read_text(encoding="utf-8"))

    assert payload["synthetic"] is True
    assert payload["validation_level"] == "exploratory"
    assert payload["directionality_used_for_mds"] is False
