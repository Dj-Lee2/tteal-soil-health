from __future__ import annotations

import csv
import hashlib
import json
from functools import lru_cache
from importlib.resources import files
from typing import Any, cast

from .contracts import AnalysisDataset, FixtureManifest, IndicatorDefinition
from .errors import FixtureIntegrityError

_DATA_PACKAGE = "soil_mds.data"
_MANIFEST_NAME = "fixture_manifest_v0_1.json"


def _resource_bytes(name: str) -> bytes:
    return files(_DATA_PACKAGE).joinpath(name).read_bytes()


def _sha256_bytes(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()


@lru_cache(maxsize=1)
def load_fixture_manifest() -> FixtureManifest:
    payload = json.loads(_resource_bytes(_MANIFEST_NAME))
    required = {
        "manifest_version",
        "dataset_id",
        "dataset_version",
        "dictionary_version",
        "synthetic",
        "validation_level",
        "fixture_path",
        "dictionary_path",
        "fixture_sha256",
        "dictionary_sha256",
        "row_count",
        "site_count",
        "years",
        "indicator_count",
    }
    missing = sorted(required - payload.keys())
    if missing:
        raise FixtureIntegrityError(f"fixture manifest is missing fields: {', '.join(missing)}")
    return FixtureManifest(
        manifest_version=payload["manifest_version"],
        dataset_id=payload["dataset_id"],
        dataset_version=payload["dataset_version"],
        dictionary_version=payload["dictionary_version"],
        synthetic=payload["synthetic"],
        validation_level=payload["validation_level"],
        fixture_path=payload["fixture_path"],
        dictionary_path=payload["dictionary_path"],
        fixture_sha256=payload["fixture_sha256"],
        dictionary_sha256=payload["dictionary_sha256"],
        row_count=payload["row_count"],
        site_count=payload["site_count"],
        years=tuple(payload["years"]),
        indicator_count=payload["indicator_count"],
    )


def _load_dictionary(manifest: FixtureManifest) -> tuple[IndicatorDefinition, ...]:
    payload = json.loads(_resource_bytes(manifest.dictionary_path))
    if payload.get("synthetic") is not True:
        raise FixtureIntegrityError("bundled indicator dictionary must declare synthetic=true")
    if payload.get("validation_level") != "exploratory":
        raise FixtureIntegrityError("bundled indicator dictionary must declare exploratory validation")
    if payload.get("directionality_used_for_mds") is not False:
        raise FixtureIntegrityError("fixture directionality must not be used for MDS")
    raw_indicators = payload.get("indicators")
    if not isinstance(raw_indicators, list):
        raise FixtureIntegrityError("indicator dictionary must contain an indicators array")
    indicators: list[IndicatorDefinition] = []
    for item in raw_indicators:
        if not isinstance(item, dict):
            raise FixtureIntegrityError("each indicator dictionary entry must be an object")
        try:
            indicators.append(
                IndicatorDefinition(
                    indicator_id=item["indicator_id"],
                    display_name=item["display_name"],
                    domain=item["domain"],
                    data_type=item["data_type"],
                    canonical_unit=item["canonical_unit"],
                    aliases=tuple(item["aliases"]),
                    measurement_method_code=item["measurement_method_code"],
                    missing_codes=tuple(item["missing_codes"]),
                    direction_candidate=item["direction_candidate"],
                    direction_status=item["direction_status"],
                    definition=item["definition"],
                    synthetic=item["synthetic"],
                )
            )
        except (KeyError, TypeError, ValueError) as error:
            raise FixtureIntegrityError(f"invalid indicator dictionary entry: {error}") from error
    return tuple(indicators)


def _parse_fixture(
    manifest: FixtureManifest, indicators: tuple[IndicatorDefinition, ...]
) -> tuple[dict[str, object], ...]:
    content = _resource_bytes(manifest.fixture_path).decode("utf-8")
    reader = csv.DictReader(content.splitlines())
    if reader.fieldnames is None:
        raise FixtureIntegrityError("synthetic fixture has no header")
    indicator_ids = tuple(item.indicator_id for item in indicators)
    missing = sorted(set(indicator_ids) - set(reader.fieldnames))
    if missing:
        raise FixtureIntegrityError(f"fixture is missing indicator columns: {', '.join(missing)}")
    rows: list[dict[str, object]] = []
    for line_number, raw in enumerate(reader, start=2):
        try:
            row: dict[str, Any] = dict(raw)
            row["year"] = int(raw["year"])
            row["depth_from_cm"] = float(raw["depth_from_cm"])
            row["depth_to_cm"] = float(raw["depth_to_cm"])
            if raw["synthetic"].lower() != "true":
                raise ValueError("synthetic marker is not true")
            row["synthetic"] = True
            for indicator_id in indicator_ids:
                row[indicator_id] = float(raw[indicator_id])
        except (KeyError, TypeError, ValueError) as error:
            raise FixtureIntegrityError(f"cannot parse synthetic fixture line {line_number}: {error}") from error
        rows.append(row)
    return tuple(rows)


def verify_fixture_manifest(manifest: FixtureManifest | None = None) -> None:
    manifest = manifest or load_fixture_manifest()
    if manifest.synthetic is not True or manifest.validation_level != "exploratory":
        raise FixtureIntegrityError("fixture manifest must declare synthetic exploratory data")
    fixture_digest = _sha256_bytes(_resource_bytes(manifest.fixture_path))
    dictionary_digest = _sha256_bytes(_resource_bytes(manifest.dictionary_path))
    if fixture_digest != manifest.fixture_sha256:
        raise FixtureIntegrityError(
            f"fixture checksum mismatch: expected {manifest.fixture_sha256}, got {fixture_digest}"
        )
    if dictionary_digest != manifest.dictionary_sha256:
        raise FixtureIntegrityError(
            f"indicator dictionary checksum mismatch: expected {manifest.dictionary_sha256}, got {dictionary_digest}"
        )
    indicators = _load_dictionary(manifest)
    rows = _parse_fixture(manifest, indicators)
    if len(rows) != manifest.row_count:
        raise FixtureIntegrityError(f"fixture row count mismatch: expected {manifest.row_count}, got {len(rows)}")
    if len(indicators) != manifest.indicator_count:
        raise FixtureIntegrityError(
            f"fixture indicator count mismatch: expected {manifest.indicator_count}, got {len(indicators)}"
        )
    sites = {row["site_id"] for row in rows}
    years = {cast(int, row["year"]) for row in rows}
    if len(sites) != manifest.site_count or tuple(sorted(years)) != manifest.years:
        raise FixtureIntegrityError("fixture design metadata does not match its manifest")


@lru_cache(maxsize=1)
def load_demo_dataset() -> AnalysisDataset:
    manifest = load_fixture_manifest()
    verify_fixture_manifest(manifest)
    indicators = _load_dictionary(manifest)
    rows = _parse_fixture(manifest, indicators)
    return AnalysisDataset(
        dataset_id=manifest.dataset_id,
        dataset_version=manifest.dataset_version,
        name="Synthetic organic-soil PCA-MDS demonstration fixture",
        synthetic=True,
        source=(
            "Explicitly synthetic deterministic software-test fixture; no observed research, "
            "farm, location, or personal data and no agronomic reference values."
        ),
        rows=rows,
        indicators=indicators,
    )
