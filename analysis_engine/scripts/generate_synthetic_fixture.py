from __future__ import annotations

import csv
import hashlib
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "src" / "soil_mds" / "data"

INDICATORS = [
    {
        "indicator_id": "bulk_density",
        "display_name": "용적밀도",
        "domain": "physical",
        "canonical_unit": "g cm-3",
        "aliases": ["bulk_density", "bd"],
        "definition": "Synthetic test value shaped like a bulk-density measurement; not observed.",
        "base": 1.25,
        "scale": 0.12,
        "weights": (-0.85, 0.05, 0.00, 0.00, 0.00, 0.15),
    },
    {
        "indicator_id": "water_stable_aggregates",
        "display_name": "내수성입단",
        "domain": "physical",
        "canonical_unit": "%",
        "aliases": ["water_stable_aggregates", "wsa"],
        "definition": "Synthetic test value shaped like a water-stable-aggregate measurement; not observed.",
        "base": 55.0,
        "scale": 8.0,
        "weights": (0.80, 0.00, 0.00, 0.00, 0.00, 0.25),
    },
    {
        "indicator_id": "available_water",
        "display_name": "유효수분",
        "domain": "physical",
        "canonical_unit": "% v/v",
        "aliases": ["available_water", "awc"],
        "definition": "Synthetic test value shaped like an available-water measurement; not observed.",
        "base": 18.0,
        "scale": 3.2,
        "weights": (0.65, 0.25, 0.00, 0.00, 0.00, 0.15),
    },
    {
        "indicator_id": "ph",
        "display_name": "pH",
        "domain": "chemical",
        "canonical_unit": "1",
        "aliases": ["ph", "soil_ph"],
        "definition": "Synthetic test value shaped like a pH measurement; not observed.",
        "base": 6.4,
        "scale": 0.38,
        "weights": (0.00, 0.00, 0.75, 0.00, 0.00, -0.10),
    },
    {
        "indicator_id": "organic_matter",
        "display_name": "유기물",
        "domain": "chemical",
        "canonical_unit": "g kg-1",
        "aliases": ["organic_matter", "om"],
        "definition": "Synthetic test value shaped like an organic-matter measurement; not observed.",
        "base": 30.0,
        "scale": 5.5,
        "weights": (0.00, 0.30, 0.00, 0.20, 0.00, 0.60),
    },
    {
        "indicator_id": "total_nitrogen",
        "display_name": "총질소",
        "domain": "chemical",
        "canonical_unit": "g kg-1",
        "aliases": ["total_nitrogen", "tn"],
        "definition": "Synthetic test value shaped like a total-nitrogen measurement; not observed.",
        "base": 1.8,
        "scale": 0.30,
        "weights": (0.00, 0.45, 0.00, 0.00, 0.00, 0.52),
    },
    {
        "indicator_id": "available_phosphorus",
        "display_name": "유효인산",
        "domain": "chemical",
        "canonical_unit": "mg kg-1",
        "aliases": ["available_phosphorus", "available_p"],
        "definition": "Synthetic test value shaped like an available-phosphorus measurement; not observed.",
        "base": 120.0,
        "scale": 24.0,
        "weights": (0.00, 0.15, 0.78, 0.00, 0.00, 0.00),
    },
    {
        "indicator_id": "cation_exchange_capacity",
        "display_name": "양이온교환용량",
        "domain": "chemical",
        "canonical_unit": "cmolc kg-1",
        "aliases": ["cation_exchange_capacity", "cec"],
        "definition": "Synthetic test value shaped like a cation-exchange-capacity measurement; not observed.",
        "base": 18.0,
        "scale": 3.4,
        "weights": (0.00, 0.72, 0.10, 0.00, 0.00, 0.25),
    },
    {
        "indicator_id": "microbial_biomass_carbon",
        "display_name": "미생물체탄소",
        "domain": "biological",
        "canonical_unit": "mg C kg-1",
        "aliases": ["microbial_biomass_carbon", "mbc"],
        "definition": "Synthetic test value shaped like a microbial-biomass-carbon measurement; not observed.",
        "base": 350.0,
        "scale": 62.0,
        "weights": (0.00, 0.00, 0.00, 0.75, 0.10, 0.25),
    },
    {
        "indicator_id": "dehydrogenase_activity",
        "display_name": "탈수소효소활성",
        "domain": "biological",
        "canonical_unit": "synthetic activity unit",
        "aliases": ["dehydrogenase_activity", "dha"],
        "definition": "Synthetic test-only enzyme-activity value with no laboratory method equivalence.",
        "base": 80.0,
        "scale": 16.0,
        "weights": (0.00, 0.20, 0.00, 0.68, 0.00, 0.10),
    },
    {
        "indicator_id": "beta_glucosidase_activity",
        "display_name": "β-glucosidase",
        "domain": "biological",
        "canonical_unit": "synthetic activity unit",
        "aliases": ["beta_glucosidase_activity", "beta_glucosidase"],
        "definition": "Synthetic test-only beta-glucosidase value with no laboratory method equivalence.",
        "base": 100.0,
        "scale": 21.0,
        "weights": (0.00, 0.00, 0.00, 0.05, 0.78, 0.15),
    },
    {
        "indicator_id": "soil_respiration",
        "display_name": "토양호흡",
        "domain": "biological",
        "canonical_unit": "mg CO2-C kg-1 d-1",
        "aliases": ["soil_respiration", "respiration"],
        "definition": "Synthetic test value shaped like a soil-respiration measurement; not observed.",
        "base": 50.0,
        "scale": 11.0,
        "weights": (0.00, 0.00, 0.00, 0.65, 0.20, 0.30),
    },
]


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _write_dictionary() -> Path:
    path = DATA / "indicator_dictionary_v0_1.json"
    payload = {
        "dictionary_version": "synthetic-indicator-dictionary-v0.1",
        "synthetic": True,
        "validation_level": "exploratory",
        "source": "Deterministic code-generated demonstration metadata; no observed soil or personal data.",
        "directionality_used_for_mds": False,
        "applicability": "Software testing and public synthetic demonstration only.",
        "indicators": [
            {
                "indicator_id": item["indicator_id"],
                "display_name": item["display_name"],
                "domain": item["domain"],
                "data_type": "number",
                "canonical_unit": item["canonical_unit"],
                "aliases": item["aliases"],
                "measurement_method_code": "SYNTHETIC_NOT_MEASURED",
                "missing_codes": ["", "NA", "ND"],
                "direction_candidate": None,
                "direction_status": "unverified_not_used_in_mds",
                "definition": item["definition"],
                "synthetic": True,
            }
            for item in INDICATORS
        ],
    }
    path.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    return path


def _write_fixture() -> Path:
    path = DATA / "synthetic_organic_soil_v0_1.csv"
    metadata_columns = [
        "row_id",
        "sample_id",
        "site_id",
        "analysis_unit_id",
        "resampling_unit_id",
        "plot_id",
        "year",
        "region",
        "land_use",
        "depth_from_cm",
        "depth_to_cm",
        "synthetic",
    ]
    fieldnames = metadata_columns + [item["indicator_id"] for item in INDICATORS]
    rows: list[dict[str, str | int]] = []
    for site_index in range(72):
        angle = 2.0 * math.pi * site_index / 72.0
        physical = math.cos(2.0 * angle + 0.20)
        chemical_one = math.sin(3.0 * angle + 0.35)
        chemical_two = math.cos(4.0 * angle - 0.25)
        biological_one = math.sin(5.0 * angle + 0.40)
        biological_two = math.cos(5.0 * angle + 0.40)
        general = math.sin(angle) + 0.15 * math.cos(5.0 * angle)
        site_latents = (
            physical,
            chemical_one,
            chemical_two,
            biological_one,
            biological_two,
            general,
        )
        year = 2023 + site_index % 2
        unit_id = f"syn-site-{site_index + 1:03d}"
        row: dict[str, str | int] = {
            "row_id": f"syn-row-{site_index + 1:03d}",
            "sample_id": f"syn-sample-{site_index + 1:03d}",
            "site_id": unit_id,
            "analysis_unit_id": unit_id,
            "resampling_unit_id": unit_id,
            "plot_id": f"syn-plot-{site_index + 1:03d}",
            "year": year,
            "region": f"synthetic-region-{site_index % 6 + 1}",
            "land_use": "synthetic-upland" if site_index % 2 == 0 else "synthetic-paddy",
            "depth_from_cm": 0,
            "depth_to_cm": 15,
            "synthetic": "true",
        }
        temporal = -0.12 if year == 2023 else 0.12
        for indicator_index, indicator in enumerate(INDICATORS):
            signal = sum(weight * latent for weight, latent in zip(indicator["weights"], site_latents, strict=True))
            deterministic_noise = 0.10 * math.sin(
                (site_index + 1) * (indicator_index + 2) * 1.731 + (year - 2023) * 0.619
            )
            indicator_drift = temporal * (((indicator_index % 3) - 1) * 0.35)
            value = float(indicator["base"]) + float(indicator["scale"]) * (
                signal + deterministic_noise + indicator_drift
            )
            row[indicator["indicator_id"]] = f"{value:.6f}"
        rows.append(row)
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    return path


def main() -> None:
    DATA.mkdir(parents=True, exist_ok=True)
    dictionary_path = _write_dictionary()
    fixture_path = _write_fixture()
    manifest = {
        "manifest_version": "fixture-manifest-v0.1",
        "dataset_id": "synthetic-organic-soil-demo",
        "dataset_version": "synthetic-organic-soil-v0.1",
        "dictionary_version": "synthetic-indicator-dictionary-v0.1",
        "synthetic": True,
        "validation_level": "exploratory",
        "fixture_path": fixture_path.name,
        "dictionary_path": dictionary_path.name,
        "fixture_sha256": _sha256(fixture_path),
        "dictionary_sha256": _sha256(dictionary_path),
        "row_count": 72,
        "site_count": 72,
        "years": [2023, 2024],
        "indicator_count": 12,
        "generation": {
            "script": "scripts/generate_synthetic_fixture.py",
            "randomness": "none; deterministic trigonometric construction",
            "disclaimer": "Synthetic software-test fixture, not observed research data or agronomic reference values.",
        },
    }
    (DATA / "fixture_manifest_v0_1.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
