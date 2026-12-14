from __future__ import annotations

from dataclasses import replace

import pytest

from soil_mds import InputValidationError, MDSSettings, SettingsValidationError, run_demo_mds, run_pca_mds
from tests.helpers import make_dataset


def test_public_demo_accepts_allowlisted_mapping_and_rejects_other_types() -> None:
    result = run_demo_mds(
        {
            "retention_method": "kaiser",
            "parallel_iterations": 20,
            "bootstrap_iterations": 10,
            "seed": 5,
        }
    )

    assert result.settings.retention_method == "kaiser"
    with pytest.raises(SettingsValidationError):
        run_demo_mds("settings.json")  # type: ignore[arg-type]


def test_custom_dataset_blocks_repeated_resampling_units() -> None:
    dataset = make_dataset()
    rows = [dict(row) for row in dataset.rows]
    for index, row in enumerate(rows):
        unit = "site-a" if index < 10 else "site-b" if index < 22 else "site-c"
        row["site_id"] = unit
        row["analysis_unit_id"] = unit
        row["resampling_unit_id"] = unit

    with pytest.raises(InputValidationError, match="one analysis row per resampling unit"):
        run_pca_mds(
            dataset.with_rows(rows),
            MDSSettings.from_mapping(
                {
                    "retention_method": "kaiser",
                    "parallel_iterations": 20,
                    "bootstrap_iterations": 10,
                    "seed": 11,
                }
            ),
        )


def test_non_synthetic_custom_dataset_stays_exploratory() -> None:
    source = make_dataset()
    rows = [{**row, "synthetic": False} for row in source.rows]
    dataset = replace(source, synthetic=False, rows=tuple(rows))

    result = run_pca_mds(
        dataset,
        {
            "retention_method": "kaiser",
            "parallel_iterations": 20,
            "bootstrap_iterations": 10,
            "seed": 12,
        },
    )

    assert result.synthetic is False
    assert result.validation_level == "exploratory"
    assert result.warnings[0].code == "EXPLORATORY_ONLY"
    assert any("caller-provided" in item.lower() for item in result.applicability_scope)
    assert not any("bundled fixture" in item.lower() for item in result.applicability_scope)


def test_changed_analysis_values_change_canonical_checksum_and_run_id() -> None:
    dataset = make_dataset()
    changed_rows = [dict(row) for row in dataset.rows]
    value = changed_rows[0]["physical_a"]
    assert isinstance(value, int | float)
    changed_rows[0]["physical_a"] = float(value) + 0.01
    settings = MDSSettings.from_mapping({"parallel_iterations": 20, "bootstrap_iterations": 10, "seed": 17})

    baseline = run_pca_mds(dataset, settings)
    changed = run_pca_mds(dataset.with_rows(changed_rows), settings)

    assert baseline.checksums.dataset_sha256 != changed.checksums.dataset_sha256
    assert baseline.run_id != changed.run_id
