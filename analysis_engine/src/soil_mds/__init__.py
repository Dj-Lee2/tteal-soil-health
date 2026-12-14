"""Standalone exploratory PCA minimum-data-set analysis engine."""

from .contracts import (
    AnalysisDataset,
    IndicatorDefinition,
    MDSResult,
    MDSSettings,
)
from .engine import run_demo_mds, run_pca_mds
from .errors import (
    AnalysisComputationError,
    FixtureIntegrityError,
    InputValidationError,
    SettingsValidationError,
    SoilMDSError,
)
from .fixtures import load_demo_dataset, load_fixture_manifest

__version__ = "0.1.0"

__all__ = [
    "AnalysisComputationError",
    "AnalysisDataset",
    "FixtureIntegrityError",
    "IndicatorDefinition",
    "InputValidationError",
    "MDSResult",
    "MDSSettings",
    "SettingsValidationError",
    "SoilMDSError",
    "load_demo_dataset",
    "load_fixture_manifest",
    "run_demo_mds",
    "run_pca_mds",
]
