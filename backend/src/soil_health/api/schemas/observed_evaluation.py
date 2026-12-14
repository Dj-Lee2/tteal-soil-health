"""Strict aggregate-only contract for the local observed evaluation-design lab.

This artifact is a *design registry* for the reference PDF's five-stage evaluation
framework. It records candidate methods, their scientific standing, and the unlock
gates. It never carries indicator scores, weights, grades, thresholds, or SHI values;
the schema simply has no field able to hold one. Every stage stays CONDITIONAL or
BLOCKED until the analysis-engine gates are passed in later phases.
"""

import hashlib
import json
from datetime import timedelta
from itertools import pairwise
from typing import Annotated, Literal, Self

from pydantic import AwareDatetime, ConfigDict, Field, model_validator

from soil_health.api.schemas.common import StrictApiModel
from soil_health.api.schemas.observed_research import OBSERVED_INDICATOR_CATALOG

Sha256 = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
ReferenceDomain = Literal["physical", "chemical", "biological", "texture"]
MethodFamily = Literal[
    "mds_selection",
    "scoring",
    "weighting",
    "integration",
    "comparison_diagnostic",
    "validation",
]
MethodStatus = Literal["available", "exploratory_only", "insufficient_evidence", "blocked"]
StageId = Literal[
    "candidate_indicators",
    "representative_selection",
    "indicator_scoring",
    "weighting_integration",
    "model_validation",
]
GateStatus = Literal["PASS", "CONDITIONAL", "BLOCKED"]
IndicatorDisposition = Literal[
    "analysis_candidate",
    "excluded_redundancy",
    "excluded_by_study_design",
    "context_only",
]
ScoreDirection = Literal["more_is_better", "less_is_better", "optimum_range", "undetermined"]
CurveShape = Literal["more", "less", "optimum", "undetermined"]
ReferenceBasis = Literal["rda_naas_standard", "smaf", "literature", "undetermined"]
Domain = Literal["physical", "chemical", "biological"]
_DIRECTION_CURVE = {
    "more_is_better": "more",
    "less_is_better": "less",
    "optimum_range": "optimum",
    "undetermined": "undetermined",
}

REFERENCE_ANALYSIS_CANDIDATE_COUNT = 22
ANALYSIS_CANDIDATE_COUNT = len(OBSERVED_INDICATOR_CATALOG)
REQUIRED_STAGE_IDS: tuple[StageId, ...] = (
    "candidate_indicators",
    "representative_selection",
    "indicator_scoring",
    "weighting_integration",
    "model_validation",
)
REQUIRED_METHOD_FAMILIES: frozenset[MethodFamily] = frozenset(
    {
        "mds_selection",
        "scoring",
        "weighting",
        "integration",
        "comparison_diagnostic",
        "validation",
    }
)


def indicator_dictionary_sha256() -> str:
    """Deterministic checksum of the approved 21-indicator analysis catalog."""

    canonical = json.dumps(
        {key: [value[0], value[1]] for key, value in OBSERVED_INDICATOR_CATALOG.items()},
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


class EvaluationStrictModel(StrictApiModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False, frozen=True)


class EvaluationReferenceSource(EvaluationStrictModel):
    kind: Literal["reference_design_pdf"]
    title: str = Field(min_length=1, max_length=300)
    sha256: Sha256 = Field(pattern=r"^[a-f0-9]{64}$")
    author_metadata: str = Field(min_length=1, max_length=200)
    pages: int = Field(ge=1, le=50)
    interpretation_status: Literal["candidate_design_not_approved_evaluation_method"]
    notes: str = Field(min_length=1, max_length=600)


class EvaluationBaseLink(EvaluationStrictModel):
    snapshot_schema_version: Literal["observed-upland-site-snapshot-v0.1"]
    source_sha256: Sha256 = Field(pattern=r"^[a-f0-9]{64}$")
    claim_type: Literal["exploratory_indicator_selection"]
    candidate_indicator_count: int = Field(ge=1)
    indicator_dictionary_sha256: Sha256 = Field(pattern=r"^[a-f0-9]{64}$")

    @model_validator(mode="after")
    def validate_dictionary(self) -> Self:
        if self.candidate_indicator_count != ANALYSIS_CANDIDATE_COUNT:
            raise ValueError("base snapshot candidate indicator count must equal the catalog")
        if self.indicator_dictionary_sha256 != indicator_dictionary_sha256():
            raise ValueError("indicator dictionary checksum must match the approved catalog")
        return self


class LineageStep(EvaluationStrictModel):
    step_order: int = Field(ge=1, le=10)
    label: str = Field(min_length=1, max_length=160)
    detail: str = Field(min_length=1, max_length=500)
    input_count: int = Field(ge=0, le=100)
    output_count: int = Field(ge=0, le=100)

    @model_validator(mode="after")
    def validate_counts(self) -> Self:
        if self.output_count > self.input_count:
            raise ValueError("a lineage step cannot increase the candidate count")
        return self


class IndicatorCandidate(EvaluationStrictModel):
    reference_label: str = Field(min_length=1, max_length=100)
    domain: ReferenceDomain
    disposition: IndicatorDisposition
    analysis_indicator_id: str | None = Field(default=None, max_length=100, pattern=r"^[a-z0-9_]+$")
    rationale: str = Field(min_length=1, max_length=500)

    @model_validator(mode="after")
    def validate_disposition(self) -> Self:
        if self.disposition == "analysis_candidate":
            if self.analysis_indicator_id is None:
                raise ValueError("analysis candidates must map to a catalog indicator id")
            if self.analysis_indicator_id not in OBSERVED_INDICATOR_CATALOG:
                raise ValueError("analysis candidate id must belong to the approved catalog")
            _, expected_domain = OBSERVED_INDICATOR_CATALOG[self.analysis_indicator_id]
            if self.domain != expected_domain:
                raise ValueError("analysis candidate domain must match the catalog domain")
        elif self.analysis_indicator_id is not None:
            raise ValueError("only analysis candidates may carry a catalog indicator id")
        return self


class EvaluationIndicatorLineage(EvaluationStrictModel):
    reference_candidate_count: Literal[22]
    analysis_candidate_count: int = Field(ge=1)
    steps: list[LineageStep] = Field(min_length=1, max_length=10)
    indicators: list[IndicatorCandidate] = Field(min_length=1, max_length=60)

    @model_validator(mode="after")
    def validate_lineage(self) -> Self:
        if self.analysis_candidate_count != ANALYSIS_CANDIDATE_COUNT:
            raise ValueError("analysis candidate count must equal the approved catalog size")

        labels = [item.reference_label for item in self.indicators]
        if len(labels) != len(set(labels)):
            raise ValueError("reference indicator labels must be unique")

        analysis_items = [
            item for item in self.indicators if item.disposition == "analysis_candidate"
        ]
        redundancy_items = [
            item for item in self.indicators if item.disposition == "excluded_redundancy"
        ]
        analysis_ids = [item.analysis_indicator_id for item in analysis_items]
        if len(analysis_ids) != len(set(analysis_ids)):
            raise ValueError("analysis candidate ids must be unique")
        if set(analysis_ids) != set(OBSERVED_INDICATOR_CATALOG):
            raise ValueError("analysis candidates must cover exactly the approved catalog")
        if len(analysis_items) != self.analysis_candidate_count:
            raise ValueError("analysis candidate rows must equal analysis_candidate_count")
        if len(analysis_items) + len(redundancy_items) != self.reference_candidate_count:
            raise ValueError(
                "reference analysis candidates must equal analysis plus redundancy exclusions"
            )

        ordered = sorted(self.steps, key=lambda step: step.step_order)
        orders = [step.step_order for step in ordered]
        if orders != list(range(1, len(ordered) + 1)):
            raise ValueError("lineage steps must be a contiguous 1-based sequence")
        if ordered[0].input_count != self.reference_candidate_count:
            raise ValueError("the first lineage step must start from the reference candidate count")
        if ordered[-1].output_count != self.analysis_candidate_count:
            raise ValueError("the final lineage step must end at the analysis candidate count")
        for earlier, later in pairwise(ordered):
            if later.input_count != earlier.output_count:
                raise ValueError("lineage step counts must be continuous")
        return self


class EvaluationMethod(EvaluationStrictModel):
    method_id: str = Field(min_length=1, max_length=80, pattern=r"^[a-z0-9_]+$")
    name: str = Field(min_length=1, max_length=160)
    family: MethodFamily
    status: MethodStatus
    summary: str = Field(min_length=1, max_length=500)
    formula_reference: str | None = Field(default=None, max_length=300)
    provenance: str = Field(min_length=1, max_length=300)
    caveats: list[str] = Field(min_length=1, max_length=12)

    @model_validator(mode="after")
    def validate_caveats(self) -> Self:
        for caveat in self.caveats:
            if not caveat.strip():
                raise ValueError("method caveats must not be blank")
        return self


class EvaluationStageGate(EvaluationStrictModel):
    stage_id: StageId
    order: int = Field(ge=1, le=5)
    label: str = Field(min_length=1, max_length=160)
    status: GateStatus
    summary: str = Field(min_length=1, max_length=500)
    unlock_requirements: list[str] = Field(min_length=1, max_length=20)

    @model_validator(mode="after")
    def validate_requirements(self) -> Self:
        if self.status == "PASS":
            raise ValueError("no evaluation stage may be PASS before external validation")
        for requirement in self.unlock_requirements:
            if not requirement.strip():
                raise ValueError("stage unlock requirements must not be blank")
        return self


class EvaluationPublicationGate(EvaluationStrictModel):
    status: Literal["locked"]
    summary: str = Field(min_length=1, max_length=500)
    unlock_requirements: list[str] = Field(min_length=1, max_length=20)


class IndicatorScoringCandidate(EvaluationStrictModel):
    """Literature-sourced candidate scoring spec for one indicator, pending expert review.

    Records a candidate direction, curve shape, reference range, and citation. It is never an
    approved threshold: ``status`` is always ``pending_expert_review`` and
    ``confirmation_required`` is always true, so nothing here can drive a real SHI score.
    """

    indicator_id: str = Field(min_length=1, max_length=100, pattern=r"^[a-z0-9_]+$")
    display_name: str = Field(min_length=1, max_length=160)
    domain: Domain
    direction_candidate: ScoreDirection
    curve_shape: CurveShape
    reference_basis: ReferenceBasis
    reference_low: float | None = None
    reference_high: float | None = None
    unit: str | None = Field(default=None, max_length=40)
    source_citation: str = Field(min_length=1, max_length=300)
    status: Literal["pending_expert_review"]
    confirmation_required: Literal[True]
    note: str | None = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def validate_candidate(self) -> Self:
        if self.indicator_id not in OBSERVED_INDICATOR_CATALOG:
            raise ValueError("scoring candidate id must belong to the approved catalog")
        expected_name, expected_domain = OBSERVED_INDICATOR_CATALOG[self.indicator_id]
        if self.display_name != expected_name or self.domain != expected_domain:
            raise ValueError("scoring candidate label/domain must match the catalog")
        if _DIRECTION_CURVE[self.direction_candidate] != self.curve_shape:
            raise ValueError("curve shape must match the direction candidate")
        if (
            self.reference_low is not None
            and self.reference_high is not None
            and self.reference_low > self.reference_high
        ):
            raise ValueError("reference_low cannot exceed reference_high")
        if (self.reference_low is not None or self.reference_high is not None) and not self.unit:
            raise ValueError("a reference range requires a unit")
        return self


class ObservedEvaluationFramework(EvaluationStrictModel):
    schema_version: Literal["observed-upland-evaluation-framework-v0.1"]
    generated_at_utc: AwareDatetime
    confidentiality: Literal["private_local_aggregate"]
    claim_type: Literal["exploratory_model_design"]
    validation_level: Literal["exploratory"]
    reference_source: EvaluationReferenceSource
    base_snapshot: EvaluationBaseLink
    indicator_candidates: EvaluationIndicatorLineage
    methods: list[EvaluationMethod] = Field(min_length=6, max_length=60)
    stage_gates: list[EvaluationStageGate] = Field(min_length=5, max_length=5)
    publication_gate: EvaluationPublicationGate
    indicator_scoring_candidates: list[IndicatorScoringCandidate] = Field(
        min_length=1, max_length=60
    )
    scientific_boundaries: list[str] = Field(min_length=1, max_length=40)
    unsupported_uses: list[str] = Field(min_length=1, max_length=40)

    @model_validator(mode="after")
    def validate_framework(self) -> Self:
        if self.generated_at_utc.utcoffset() != timedelta(0):
            raise ValueError("generated_at_utc must use a UTC offset")

        scoring_ids = [item.indicator_id for item in self.indicator_scoring_candidates]
        if len(scoring_ids) != len(set(scoring_ids)):
            raise ValueError("scoring candidate ids must be unique")
        if set(scoring_ids) != set(OBSERVED_INDICATOR_CATALOG):
            raise ValueError("scoring candidates must cover exactly the approved catalog")

        method_ids = [item.method_id for item in self.methods]
        if len(method_ids) != len(set(method_ids)):
            raise ValueError("method ids must be unique")
        present_families = {item.family for item in self.methods}
        if present_families != REQUIRED_METHOD_FAMILIES:
            raise ValueError("every method family must be represented exactly once or more")

        stage_ids = [item.stage_id for item in self.stage_gates]
        if len(stage_ids) != len(set(stage_ids)) or set(stage_ids) != set(REQUIRED_STAGE_IDS):
            raise ValueError("all five evaluation stage gates must be present exactly once")
        ordered = sorted(self.stage_gates, key=lambda gate: gate.order)
        if [gate.order for gate in ordered] != [1, 2, 3, 4, 5]:
            raise ValueError("stage gate order must be a contiguous 1..5 sequence")
        if [gate.stage_id for gate in ordered] != list(REQUIRED_STAGE_IDS):
            raise ValueError("stage gate order must match the canonical five-stage sequence")

        for text in (*self.scientific_boundaries, *self.unsupported_uses):
            if not text.strip():
                raise ValueError("boundary and unsupported-use statements must not be blank")
        return self
