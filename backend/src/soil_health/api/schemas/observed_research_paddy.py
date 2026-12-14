"""Strict aggregate-only contract for the local observed PADDY (논) research workspace.

Mirrors observed_research.py (밭) with the deliberate paddy differences:
  - schema_version ``observed-paddy-site-snapshot-v0.1`` and ``land_use == "논"``;
  - the paddy indicator catalog (21) = upland catalog - ``ec`` + ``available_silicate``;
  - ``localities`` is nullable (주소·GPS 비식별 미사용 — 시군 집계를 공개하지 않음);
  - domain-restricted PCA diagnostics are skipped for paddy v0.1, so per-indicator
    ``domain_transformed_frequency``/``domain_raw_frequency`` are nullable and the evidence
    tier is a full-matrix-consensus tier rather than a domain-robust tier.

The upland model in observed_research.py is imported and left untouched; only leaf models
that are identical between systems are reused.
"""

from datetime import timedelta
from typing import Literal, Self

from pydantic import AwareDatetime, Field, model_validator

from soil_health.api.schemas.observed_research import (
    Domain,
    ObservedAnalysisSummary,
    ObservedDownloads,
    ObservedProject,
    ObservedQcSummary,
    ObservedSourceBoundary,
    ObservedStrictModel,
    ObservedStudyContract,
    RegionalComparison,
    ResearchGate,
)

# Paddy catalog (21) = upland 21 - ec + available_silicate. Korean labels match
# scripts/build_paddy_artifacts.py INDICATORS and the private paddy dictionary.
OBSERVED_PADDY_INDICATOR_CATALOG: dict[str, tuple[str, Domain]] = {
    "bulk_density": ("용적밀도", "physical"),
    "water_stable_aggregates": ("내수성입단율", "physical"),
    "water_holding_capacity": ("수분보유력", "physical"),
    "soil_hardness": ("경도", "physical"),
    "ph": ("pH", "chemical"),
    "organic_matter": ("유기물", "chemical"),
    "available_phosphorus": ("유효인산", "chemical"),
    "available_silicate": ("유효규산", "chemical"),
    "total_nitrogen": ("총질소", "chemical"),
    "cation_exchange_capacity": ("양이온교환용량", "chemical"),
    "exchangeable_ca": ("치환성 칼슘", "chemical"),
    "exchangeable_k": ("치환성 칼륨", "chemical"),
    "exchangeable_mg": ("치환성 마그네슘", "chemical"),
    "exchangeable_na": ("치환성 나트륨", "chemical"),
    "soil_respiration": ("토양호흡", "biological"),
    "microbial_biomass_carbon": ("미생물체 탄소", "biological"),
    "microbial_biomass_nitrogen": ("미생물체 질소", "biological"),
    "dehydrogenase_activity": ("DHA", "biological"),
    "beta_glucosidase_activity": ("β-Glu", "biological"),
    "urease_activity": ("URE", "biological"),
    "ap_activity": ("AP", "biological"),
}

# Paddy tiers describe FULL-MATRIX consensus robustness (domain diagnostics were skipped),
# not the domain-robust tier used by upland — hence the distinct A-tier id.
PaddyEvidenceTier = Literal[
    "A_full_matrix_consensus_candidate",
    "B_sensitivity_or_geography_candidate",
    "C_not_shortlisted_by_current_statistics",
]


class ObservedPaddyCohort(ObservedStrictModel):
    total_samples: int = Field(ge=1)
    complete_case_samples: int = Field(ge=1)
    excluded_complete_case_samples: int = Field(ge=0)
    regions: int = Field(ge=1)
    # 시군 단위 집계는 비식별 계약상 공개하지 않음 → null.
    localities: int | None = Field(default=None, ge=1)
    candidate_indicators: int = Field(ge=3)
    land_use: Literal["논"]
    exact_duplicate_rows: int = Field(ge=0)
    stable_source_keys: int = Field(ge=1)

    @model_validator(mode="after")
    def validate_counts(self) -> Self:
        if self.complete_case_samples + self.excluded_complete_case_samples != self.total_samples:
            raise ValueError("complete-case cohort counts must sum to total_samples")
        if self.stable_source_keys != self.total_samples:
            raise ValueError("every sample must have one stable source key")
        if not 1 <= self.regions <= self.total_samples:
            raise ValueError("region count must fit inside the sample cohort")
        if (
            self.localities is not None
            and not self.regions <= self.localities <= self.total_samples
        ):
            raise ValueError(
                "locality count, when present, must sit between regions and total samples"
            )
        if self.exact_duplicate_rows > self.total_samples:
            raise ValueError("exact duplicate rows cannot exceed total samples")
        return self


class PaddyIndicatorEvidence(ObservedStrictModel):
    indicator_id: str = Field(min_length=1, max_length=100, pattern=r"^[a-z0-9_]+$")
    display_name: str = Field(min_length=1, max_length=160)
    domain: Domain
    evidence_tier: PaddyEvidenceTier
    primary_selected: bool
    primary_bootstrap_frequency: float = Field(ge=0, le=1)
    raw_selected: bool
    raw_bootstrap_frequency: float = Field(ge=0, le=1)
    # Nullable: domain-restricted PCA diagnostics skipped for paddy v0.1.
    domain_transformed_frequency: float | None = Field(default=None, ge=0, le=1)
    domain_raw_frequency: float | None = Field(default=None, ge=0, le=1)
    region_centered_selected: bool
    region_centered_frequency: float = Field(ge=0, le=1)
    leave_one_region_selected_count: int = Field(ge=0, le=100)
    regional_epsilon_squared: float = Field(ge=0, le=1)
    direction_status: Literal["unverified_not_used_in_mds"]
    score_status: Literal["not_defined"]


class ObservedPaddyResearchSnapshot(ObservedStrictModel):
    schema_version: Literal["observed-paddy-site-snapshot-v0.1"]
    generated_at_utc: AwareDatetime
    confidentiality: Literal["private_local_aggregate"]
    project: ObservedProject
    source: ObservedSourceBoundary
    study_contract: ObservedStudyContract
    cohort: ObservedPaddyCohort
    qc: ObservedQcSummary
    analysis: ObservedAnalysisSummary
    indicator_evidence: list[PaddyIndicatorEvidence] = Field(min_length=1, max_length=100)
    regional_comparison: RegionalComparison
    gates: list[ResearchGate] = Field(min_length=1, max_length=20)
    downloads: ObservedDownloads = Field(default_factory=ObservedDownloads)

    @model_validator(mode="after")
    def validate_cross_contract(self) -> Self:
        if self.generated_at_utc.utcoffset() != timedelta(0):
            raise ValueError("generated_at_utc must use a UTC offset")
        indicator_ids = [item.indicator_id for item in self.indicator_evidence]
        evidence_ids = set(indicator_ids)
        if len(indicator_ids) != len(evidence_ids):
            raise ValueError("indicator evidence IDs must be unique")
        if evidence_ids != set(OBSERVED_PADDY_INDICATOR_CATALOG):
            raise ValueError("indicator evidence IDs must equal the approved paddy catalog")
        if len(indicator_ids) != self.cohort.candidate_indicators:
            raise ValueError("indicator evidence count must equal candidate_indicators")
        if self.qc.missing_measurement_rows > self.cohort.total_samples:
            raise ValueError("missing measurement rows cannot exceed total samples")
        if self.qc.missing_measurement_cells < self.qc.missing_measurement_rows:
            raise ValueError("missing measurement cells cannot be fewer than affected rows")
        if self.qc.missing_measurement_rows != self.cohort.excluded_complete_case_samples:
            raise ValueError("missing measurement rows must equal complete-case exclusions")
        if (
            self.qc.missing_measurement_cells
            > self.qc.missing_measurement_rows * self.cohort.candidate_indicators
        ):
            raise ValueError("missing measurement cells exceed the affected-row candidate matrix")
        if self.analysis.primary.retained_component_count > self.cohort.candidate_indicators:
            raise ValueError("retained component count cannot exceed candidate indicators")
        if any(
            item.retained_component_count > self.cohort.candidate_indicators
            for item in self.analysis.sensitivities
        ):
            raise ValueError(
                "sensitivity retained component count cannot exceed candidate indicators"
            )

        primary_ids = set(self.analysis.primary.selected_indicator_ids)
        sensitivities = {item.sensitivity_id: item for item in self.analysis.sensitivities}
        raw_ids = set(sensitivities["raw_values"].selected_indicator_ids)
        region_centered_ids = set(sensitivities["region_centered"].selected_indicator_ids)
        referenced_ids = (
            primary_ids | raw_ids | region_centered_ids | set(self.analysis.consensus_indicator_ids)
        )
        if not referenced_ids <= evidence_ids:
            raise ValueError("all selected and consensus IDs must belong to indicator evidence")

        evidence_by_id = {item.indicator_id: item for item in self.indicator_evidence}
        for indicator_id, evidence in evidence_by_id.items():
            expected_name, expected_domain = OBSERVED_PADDY_INDICATOR_CATALOG[indicator_id]
            if evidence.display_name != expected_name or evidence.domain != expected_domain:
                raise ValueError(
                    "indicator evidence labels and domains must match the paddy catalog"
                )
            if evidence.primary_selected != (indicator_id in primary_ids):
                raise ValueError("primary selection flags must match selected indicator IDs")
            if evidence.raw_selected != (indicator_id in raw_ids):
                raise ValueError("raw selection flags must match selected indicator IDs")
            if evidence.region_centered_selected != (indicator_id in region_centered_ids):
                raise ValueError("region-centered flags must match selected indicator IDs")
            if evidence.leave_one_region_selected_count > self.cohort.regions:
                raise ValueError("leave-one-region count cannot exceed the region count")

        domain_frequencies = self.analysis.primary.bootstrap.domain_inclusion_frequency
        for domain, domain_frequency in domain_frequencies.items():
            indicator_frequencies = [
                evidence.primary_bootstrap_frequency
                for evidence in self.indicator_evidence
                if evidence.domain == domain
            ]
            lower_bound = max(indicator_frequencies)
            upper_bound = min(1.0, sum(indicator_frequencies))
            if domain_frequency + 1e-12 < lower_bound:
                raise ValueError("domain inclusion cannot be below an indicator frequency")
            if domain_frequency - 1e-12 > upper_bound:
                raise ValueError("domain inclusion exceeds the indicator-frequency union bound")

        effects = self.regional_comparison.effects
        effect_ids = {item.indicator_id for item in effects}
        if self.regional_comparison.tested_indicator_count != self.cohort.candidate_indicators:
            raise ValueError("regional tested count must equal candidate indicators")
        if effect_ids != evidence_ids:
            raise ValueError("regional effects must cover exactly the indicator evidence IDs")
        for effect in effects:
            evidence = evidence_by_id[effect.indicator_id]
            if effect.display_name != evidence.display_name:
                raise ValueError("regional and evidence display names must agree")
            if abs(effect.epsilon_squared - evidence.regional_epsilon_squared) > 1e-12:
                raise ValueError("regional epsilon-squared values must agree")

        required_gate_ids = {
            "shi_scoring",
            "management_comparison",
            "external_validation",
            "operational_publication",
        }
        gate_ids = [item.gate_id for item in self.gates]
        if len(gate_ids) != len(set(gate_ids)) or set(gate_ids) != required_gate_ids:
            raise ValueError("all four research gates must be present exactly once")
        exclusion_names = [item.column_name for item in self.study_contract.excluded_by_design]
        if len(exclusion_names) != len(set(exclusion_names)):
            raise ValueError("study-design exclusions must be unique")
        metadata_fields = [item.field for item in self.study_contract.metadata_limits]
        if len(metadata_fields) != len(set(metadata_fields)):
            raise ValueError("metadata-limit fields must be unique")
        qc_codes = [item.code for item in self.qc.issues]
        if len(qc_codes) != len(set(qc_codes)):
            raise ValueError("QC issue codes must be unique")
        return self
