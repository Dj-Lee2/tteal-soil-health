"""Domain-specific errors for the analysis engine."""


class SoilMDSError(Exception):
    """Base class for expected soil_mds errors."""


class SettingsValidationError(SoilMDSError, ValueError):
    """Raised when an unsupported or invalid analysis setting is supplied."""


class InputValidationError(SoilMDSError, ValueError):
    """Raised when a dataset cannot enter the v0.1 PCA-MDS calculation."""


class FixtureIntegrityError(SoilMDSError, RuntimeError):
    """Raised when a bundled fixture does not match its frozen manifest."""


class AnalysisComputationError(SoilMDSError, RuntimeError):
    """Raised when a validated analysis cannot produce a finite result."""
