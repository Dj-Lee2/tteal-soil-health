from __future__ import annotations

import json

import pytest

from soil_mds import MDSSettings, SettingsValidationError


def test_settings_defaults_match_v0_1_protocol() -> None:
    settings = MDSSettings()

    assert settings.matrix == "correlation"
    assert settings.standardization == "zscore"
    assert settings.retention_method == "parallel"
    assert settings.parallel_iterations == 1000
    assert settings.cumulative_variance_threshold == 0.80
    assert settings.rotation_method == "varimax"
    assert settings.varimax_normalize is True
    assert settings.varimax_max_iterations == 5000
    assert settings.varimax_tolerance == 1e-8
    assert settings.extraction_method == "within_10_percent"
    assert settings.loading_threshold == 0.50
    assert settings.communality_threshold == 0.50
    assert settings.redundancy_threshold == 0.85
    assert settings.bootstrap_iterations == 1000


def test_settings_mapping_rejects_unknown_fields() -> None:
    with pytest.raises(SettingsValidationError, match="Unknown setting"):
        MDSSettings.from_mapping({"retention_method": "parallel", "file": "data.csv"})


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("matrix", "covariance"),
        ("standardization", "none"),
        ("retention_method", "scree"),
        ("rotation_method", "promax"),
        ("extraction_method", "all"),
        ("parallel_iterations", 19),
        ("bootstrap_iterations", 9),
        ("seed", -1),
        ("cumulative_variance_threshold", 0.0),
        ("loading_threshold", 1.1),
        ("communality_threshold", -0.1),
        ("redundancy_threshold", 1.1),
    ],
)
def test_settings_validate_supported_values(field: str, value: object) -> None:
    with pytest.raises(SettingsValidationError):
        MDSSettings.from_mapping({field: value})


def test_settings_contract_is_json_serializable() -> None:
    settings = MDSSettings.from_mapping({"seed": 17, "rotation_method": "none"})

    payload = json.loads(settings.to_json())

    assert payload["seed"] == 17
    assert payload["rotation_method"] == "none"
