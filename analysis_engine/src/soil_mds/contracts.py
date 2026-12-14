from __future__ import annotations

import json
import math
from collections.abc import Iterable, Mapping
from dataclasses import asdict, dataclass, field, fields, is_dataclass, replace
from typing import Any, ClassVar, Literal, Self

from .errors import SettingsValidationError

Domain = Literal["physical", "chemical", "biological"]
ValidationLevel = Literal["exploratory"]


def _jsonable(value: Any) -> Any:
    if is_dataclass(value):
        return {key: _jsonable(item) for key, item in asdict(value).items()}  # type: ignore[arg-type]
    if isinstance(value, Mapping):
        return {str(key): _jsonable(item) for key, item in value.items()}
    if isinstance(value, tuple | list):
        return [_jsonable(item) for item in value]
    return value


class JsonContract:
    """Mixin for strict, deterministic JSON-compatible dataclass contracts."""

    def to_dict(self) -> dict[str, Any]:
        payload = _jsonable(self)
        if not isinstance(payload, dict):  # pragma: no cover - defensive contract guard
            raise TypeError("JSON contract root must be an object")
        return payload

    def to_json(self, *, indent: int | None = None) -> str:
        return json.dumps(
            self.to_dict(),
            allow_nan=False,
            ensure_ascii=False,
            indent=indent,
            sort_keys=True,
            separators=None if indent is not None else (",", ":"),
        )


@dataclass(frozen=True, slots=True)
class MDSSettings(JsonContract):
    """Allowlisted settings for the PCA-MDS v0.1 calculation."""

    matrix: str = "correlation"
    standardization: str = "zscore"
    retention_method: str = "parallel"
    parallel_iterations: int = 1000
    cumulative_variance_threshold: float = 0.80
    rotation_method: str = "varimax"
    varimax_normalize: bool = True
    varimax_max_iterations: int = 5000
    varimax_tolerance: float = 1e-8
    extraction_method: str = "within_10_percent"
    loading_threshold: float = 0.50
    communality_threshold: float = 0.50
    redundancy_threshold: float = 0.85
    bootstrap_iterations: int = 1000
    seed: int = 20260724

    _CHOICES: ClassVar[dict[str, frozenset[str]]] = {
        "matrix": frozenset({"correlation"}),
        "standardization": frozenset({"zscore"}),
        "retention_method": frozenset({"parallel", "kaiser", "cumulative"}),
        "rotation_method": frozenset({"none", "varimax"}),
        "extraction_method": frozenset({"highest", "within_10_percent", "threshold"}),
    }

    def __post_init__(self) -> None:
        for name, allowed in self._CHOICES.items():
            value = getattr(self, name)
            if not isinstance(value, str) or value not in allowed:
                choices = ", ".join(sorted(allowed))
                raise SettingsValidationError(f"{name} must be one of: {choices}")

        self._validate_integer("parallel_iterations", self.parallel_iterations, 20, 5000)
        self._validate_integer("bootstrap_iterations", self.bootstrap_iterations, 10, 5000)
        self._validate_integer("seed", self.seed, 0, 2**32 - 1)
        if self.varimax_normalize is not True:
            raise SettingsValidationError("PCA-MDS v0.1 requires Kaiser-normalized varimax")
        self._validate_integer("varimax_max_iterations", self.varimax_max_iterations, 10, 5000)
        if (
            isinstance(self.varimax_tolerance, bool)
            or not isinstance(self.varimax_tolerance, int | float)
            or not math.isfinite(float(self.varimax_tolerance))
            or not 0.0 < float(self.varimax_tolerance) <= 1e-3
        ):
            raise SettingsValidationError("varimax_tolerance must be finite and in (0, 0.001]")
        self._validate_probability(
            "cumulative_variance_threshold",
            self.cumulative_variance_threshold,
            lower_inclusive=False,
        )
        self._validate_probability("loading_threshold", self.loading_threshold)
        self._validate_probability("communality_threshold", self.communality_threshold)
        self._validate_probability("redundancy_threshold", self.redundancy_threshold)

    @staticmethod
    def _validate_integer(name: str, value: object, minimum: int, maximum: int) -> None:
        if type(value) is not int or not minimum <= value <= maximum:
            raise SettingsValidationError(f"{name} must be an integer between {minimum} and {maximum}")

    @staticmethod
    def _validate_probability(name: str, value: object, *, lower_inclusive: bool = True) -> None:
        if isinstance(value, bool) or not isinstance(value, int | float):
            raise SettingsValidationError(f"{name} must be a finite number between 0 and 1")
        number = float(value)
        lower_ok = number >= 0.0 if lower_inclusive else number > 0.0
        if not math.isfinite(number) or not lower_ok or number > 1.0:
            left = "[0" if lower_inclusive else "(0"
            raise SettingsValidationError(f"{name} must be in {left}, 1]")

    @classmethod
    def from_mapping(cls, values: Mapping[str, object] | None = None) -> Self:
        if values is None:
            return cls()
        if not isinstance(values, Mapping):
            raise SettingsValidationError("settings must be a mapping or MDSSettings")
        allowed = {item.name for item in fields(cls) if not item.name.startswith("_")}
        unknown = sorted(set(values) - allowed)
        if unknown:
            raise SettingsValidationError(f"Unknown setting(s): {', '.join(unknown)}")
        return cls(**dict(values))  # type: ignore[arg-type]


@dataclass(frozen=True, slots=True)
class IndicatorDefinition(JsonContract):
    indicator_id: str
    display_name: str
    domain: Domain
    data_type: str
    canonical_unit: str
    aliases: tuple[str, ...]
    measurement_method_code: str
    missing_codes: tuple[str, ...]
    direction_candidate: str | None
    direction_status: str
    definition: str
    synthetic: bool

    def __post_init__(self) -> None:
        required_strings = {
            "indicator_id": self.indicator_id,
            "display_name": self.display_name,
            "data_type": self.data_type,
            "canonical_unit": self.canonical_unit,
            "measurement_method_code": self.measurement_method_code,
            "direction_status": self.direction_status,
            "definition": self.definition,
        }
        for name, value in required_strings.items():
            if not isinstance(value, str) or not value.strip():
                raise ValueError(f"{name} must be a non-empty string")
        if self.domain not in {"physical", "chemical", "biological"}:
            raise ValueError("domain must be physical, chemical, or biological")
        if self.data_type != "number":
            raise ValueError("v0.1 indicators must use data_type='number'")
        if not self.aliases or any(not isinstance(item, str) or not item for item in self.aliases):
            raise ValueError("aliases must contain non-empty strings")
        if not self.missing_codes or any(not isinstance(item, str) for item in self.missing_codes):
            raise ValueError("missing_codes must contain strings")
        if type(self.synthetic) is not bool:
            raise ValueError("indicator synthetic must be a boolean")


@dataclass(frozen=True, slots=True)
class AnalysisDataset(JsonContract):
    dataset_id: str
    dataset_version: str
    name: str
    synthetic: bool
    source: str
    rows: tuple[Mapping[str, object], ...]
    indicators: tuple[IndicatorDefinition, ...]
    dataset_sha256: str | None = None
    dictionary_sha256: str | None = None

    def with_rows(self, rows: Iterable[Mapping[str, object]]) -> AnalysisDataset:
        return replace(self, rows=tuple(rows), dataset_sha256=None)


@dataclass(frozen=True, slots=True)
class WarningRecord(JsonContract):
    code: str
    message: str
    details: Mapping[str, object] = field(default_factory=dict)


@dataclass(frozen=True, slots=True)
class InputSummary(JsonContract):
    dataset_id: str
    dataset_version: str
    row_count: int
    indicator_count: int
    independent_site_count: int
    years: tuple[int, ...]
    domains: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class ChecksumRecord(JsonContract):
    algorithm: str
    dataset_sha256: str
    dictionary_sha256: str
    settings_sha256: str
    dependency_lock_sha256: str
    package_source_sha256: str


@dataclass(frozen=True, slots=True)
class ComponentResult(JsonContract):
    component: int
    label: str
    eigenvalue: float
    explained_variance_ratio: float
    cumulative_variance_ratio: float
    parallel_threshold_95: float
    retained: bool
    raw_loadings: Mapping[str, float]
    rotated_loadings: Mapping[str, float]


@dataclass(frozen=True, slots=True)
class RotatedComponentResult(JsonContract):
    axis: int
    label: str
    rotated_ss: float
    rotated_variance_share: float
    loadings: Mapping[str, float]


@dataclass(frozen=True, slots=True)
class RotationResult(JsonContract):
    method: str
    normalized: bool
    converged: bool
    iterations: int
    max_iterations: int
    tolerance: float
    rotation_matrix: tuple[tuple[float, ...], ...]


@dataclass(frozen=True, slots=True)
class RetentionResult(JsonContract):
    method: str
    retained_components: tuple[int, ...]
    fallback_used: bool
    selection_status: str


@dataclass(frozen=True, slots=True)
class CommunalityRecord(JsonContract):
    indicator_id: str
    communality: float
    passes_threshold: bool


@dataclass(frozen=True, slots=True)
class CandidateCorrelation(JsonContract):
    left_indicator_id: str
    right_indicator_id: str
    rho: float
    absolute_rho: float
    redundant: bool


@dataclass(frozen=True, slots=True)
class IndicatorDecision(JsonContract):
    indicator_id: str
    display_name: str
    domain: str
    status: str
    candidate: bool
    nominated_components: tuple[int, ...]
    max_abs_loading: float
    communality: float
    reason_codes: tuple[str, ...]
    reasons: tuple[str, ...]
    redundant_with: str | None = None
    redundancy_rho: float | None = None


@dataclass(frozen=True, slots=True)
class BootstrapInterval(JsonContract):
    lower: float
    upper: float
    confidence_level: float
    method: str


@dataclass(frozen=True, slots=True)
class BootstrapIndicatorResult(JsonContract):
    indicator_id: str
    selected_count: int
    selection_frequency: float
    interval: BootstrapInterval
    stability_status: str


@dataclass(frozen=True, slots=True)
class BootstrapFailure(JsonContract):
    reason: str
    count: int


@dataclass(frozen=True, slots=True)
class BootstrapResult(JsonContract):
    cluster_column: str
    iterations_requested: int
    iterations_completed: int
    iterations_failed: int
    success_rate: float
    confidence_level: float
    indicators: tuple[BootstrapIndicatorResult, ...]
    failures: tuple[BootstrapFailure, ...]
    retained_component_count_distribution: Mapping[str, int]
    jaccard_median: float
    jaccard_q25: float
    jaccard_q75: float
    domain_inclusion_frequency: Mapping[str, float]


@dataclass(frozen=True, slots=True)
class RuntimeProvenance(JsonContract):
    package_name: str
    package_version: str
    protocol_version: str
    python_version: str
    implementation: str
    operating_system: str
    os_release: str
    machine: str
    numpy_version: str
    blas: str
    numeric_locale: str
    timezone: tuple[str, ...]
    rng: str
    seed: int
    git_commit: str | None


@dataclass(frozen=True, slots=True)
class MDSResult(JsonContract):
    schema_version: str
    protocol_version: str
    run_id: str
    synthetic: bool
    validation_level: ValidationLevel
    analysis_claim_type: str
    settings: MDSSettings
    input_summary: InputSummary
    checksums: ChecksumRecord
    components: tuple[ComponentResult, ...]
    rotated_components: tuple[RotatedComponentResult, ...]
    rotation: RotationResult
    retention: RetentionResult
    communalities: tuple[CommunalityRecord, ...]
    candidate_indicators: tuple[str, ...]
    selected_indicators: tuple[str, ...]
    candidate_correlations: tuple[CandidateCorrelation, ...]
    indicator_decisions: tuple[IndicatorDecision, ...]
    bootstrap: BootstrapResult
    warnings: tuple[WarningRecord, ...]
    assumptions: tuple[str, ...]
    applicability_scope: tuple[str, ...]
    provenance: RuntimeProvenance


@dataclass(frozen=True, slots=True)
class FixtureManifest(JsonContract):
    manifest_version: str
    dataset_id: str
    dataset_version: str
    dictionary_version: str
    synthetic: bool
    validation_level: str
    fixture_path: str
    dictionary_path: str
    fixture_sha256: str
    dictionary_sha256: str
    row_count: int
    site_count: int
    years: tuple[int, ...]
    indicator_count: int
