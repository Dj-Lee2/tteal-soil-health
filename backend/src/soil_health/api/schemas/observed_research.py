"""Strict aggregate-only contract for the local observed upland research workspace."""

from datetime import timedelta
from typing import Annotated, Literal, Self

from pydantic import AwareDatetime, ConfigDict, Field, model_validator

from soil_health.api.schemas.common import StrictApiModel

Sha256 = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
Domain = Literal["physical", "chemical", "biological"]
EvidenceTier = Literal[
    "A_domain_robust_candidate",
    "B_sensitivity_or_geography_candidate",
    "C_not_shortlisted_by_current_statistics",
]
OBSERVED_INDICATOR_CATALOG: dict[str, tuple[str, Domain]] = {
    "urease_activity": ("URE", "biological"),
    "microbial_biomass_nitrogen": ("미생물체 질소", "biological"),
    "exchangeable_ca": ("치환성 칼슘", "chemical"),
    "total_nitrogen": ("총질소", "chemical"),
    "exchangeable_na": ("치환성 나트륨", "chemical"),
    "water_stable_aggregates": ("내수성입단율", "physical"),
    "bulk_density": ("용적밀도", "physical"),
    "beta_glucosidase_activity": ("β-Glu", "biological"),
    "dehydrogenase_activity": ("DHA", "biological"),
    "ec": ("EC", "chemical"),
    "ph": ("pH", "chemical"),
    "organic_matter": ("유기물", "chemical"),
    "microbial_biomass_carbon": ("미생물체 탄소", "biological"),
    "ap_activity": ("AP", "biological"),
    "soil_respiration": ("토양호흡", "biological"),
    "exchangeable_mg": ("치환성 마그네슘", "chemical"),
    "exchangeable_k": ("치환성 칼륨", "chemical"),
    "available_phosphorus": ("유효인산", "chemical"),
    "cation_exchange_capacity": ("양이온교환용량", "chemical"),
    "soil_hardness": ("경도", "physical"),
    "water_holding_capacity": ("수분보유력", "physical"),
}


class ObservedStrictModel(StrictApiModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False, frozen=True)


class ObservedProject(ObservedStrictModel):
    project_id: str = Field(min_length=1, max_length=100, pattern=r"^[a-z0-9][a-z0-9-]+$")
    name: str = Field(min_length=1, max_length=160)
    description: str = Field(min_length=1, max_length=500)
    claim_type: Literal["exploratory_indicator_selection"]
    validation_level: Literal["exploratory"]


class ObservedSourceBoundary(ObservedStrictModel):
    synthetic: Literal[False]
    source_sha256: Sha256 = Field(pattern=r"^[a-f0-9]{64}$")
    source_modified: Literal[False]
    external_upload_performed: Literal[False]
    row_level_measurements_included: Literal[False]


class StudyDesignExclusion(ObservedStrictModel):
    column_name: str = Field(min_length=1, max_length=100)
    reason: str = Field(min_length=1, max_length=500)
    treated_as_missing: Literal[False]


class MetadataLimit(ObservedStrictModel):
    field: str = Field(min_length=1, max_length=100)
    status: Literal[
        "available",
        "partial_unharmonized",
        "partial_unreviewed",
        "not_available",
        "provisional",
        "unconfirmed",
    ]
    detail: str = Field(min_length=1, max_length=500)


class ObservedStudyContract(ObservedStrictModel):
    analysis_unit_label: str = Field(min_length=1, max_length=200)
    independent_unit_confirmed: Literal[True]
    external_sample_registry_available: Literal[False]
    same_measurement_method_all_rows: Literal[True]
    specific_method_names_available: bool
    excluded_by_design: list[StudyDesignExclusion] = Field(min_length=1, max_length=20)
    metadata_limits: list[MetadataLimit] = Field(max_length=30)


class ObservedCohort(ObservedStrictModel):
    total_samples: int = Field(ge=1)
    complete_case_samples: int = Field(ge=1)
    excluded_complete_case_samples: int = Field(ge=0)
    regions: int = Field(ge=1)
    localities: int = Field(ge=1)
    candidate_indicators: int = Field(ge=3)
    land_use: Literal["밭"]
    exact_duplicate_rows: int = Field(ge=0)
    stable_source_keys: int = Field(ge=1)

    @model_validator(mode="after")
    def validate_counts(self) -> Self:
        if self.complete_case_samples + self.excluded_complete_case_samples != self.total_samples:
            raise ValueError("complete-case cohort counts must sum to total_samples")
        if self.stable_source_keys != self.total_samples:
            raise ValueError("every sample must have one stable source key")
        if not 1 <= self.regions <= self.localities <= self.total_samples:
            raise ValueError("region and locality counts must fit inside the sample cohort")
        if self.exact_duplicate_rows > self.total_samples:
            raise ValueError("exact duplicate rows cannot exceed total samples")
        return self


class QcIssue(ObservedStrictModel):
    code: str = Field(min_length=1, max_length=100, pattern=r"^[a-z0-9_]+$")
    label: str = Field(min_length=1, max_length=160)
    count: int = Field(ge=0)
    handling: str = Field(min_length=1, max_length=160, pattern=r"^[a-z0-9_]+$")
    detail: str = Field(min_length=1, max_length=500)


class ObservedQcSummary(ObservedStrictModel):
    status: Literal["passed_with_review_flags"]
    missing_measurement_cells: int = Field(ge=0)
    missing_measurement_rows: int = Field(ge=0)
    issues: list[QcIssue] = Field(max_length=100)


class ObservedBootstrap(ObservedStrictModel):
    iterations_requested: int = Field(ge=1, le=100_000)
    iterations_completed: int = Field(ge=1, le=100_000)
    iterations_failed: int = Field(ge=0, le=100_000)
    jaccard_median: float = Field(ge=0, le=1)
    domain_inclusion_frequency: dict[Domain, float]

    @model_validator(mode="after")
    def validate_iterations(self) -> Self:
        if self.iterations_completed + self.iterations_failed != self.iterations_requested:
            raise ValueError("completed and failed bootstrap iterations must equal requested")
        if set(self.domain_inclusion_frequency) != {"physical", "chemical", "biological"}:
            raise ValueError("bootstrap domain frequencies must cover all three domains")
        if any(value < 0 or value > 1 for value in self.domain_inclusion_frequency.values()):
            raise ValueError("bootstrap domain frequencies must be proportions")
        return self


class ObservedPrimaryAnalysis(ObservedStrictModel):
    run_id: str = Field(min_length=1, max_length=100)
    variant: Literal["skewness_triggered_transform"]
    retained_component_count: int = Field(ge=1)
    cumulative_variance_ratio: float = Field(ge=0, le=1)
    selected_indicator_ids: list[str] = Field(min_length=1, max_length=100)
    bootstrap: ObservedBootstrap


class ObservedSensitivity(ObservedStrictModel):
    sensitivity_id: Literal["raw_values", "region_centered"]
    label: str = Field(min_length=1, max_length=160)
    retained_component_count: int = Field(ge=1)
    selected_indicator_ids: list[str] = Field(min_length=1, max_length=100)
    jaccard_with_primary: float = Field(ge=0, le=1)


class ObservedAnalysisSummary(ObservedStrictModel):
    protocol_version: Literal["pca-mds-observed-pilot-v0.1"]
    primary: ObservedPrimaryAnalysis
    sensitivities: list[ObservedSensitivity] = Field(min_length=2, max_length=2)
    consensus_indicator_ids: list[str] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def validate_sensitivity_ids(self) -> Self:
        if {item.sensitivity_id for item in self.sensitivities} != {
            "raw_values",
            "region_centered",
        }:
            raise ValueError("raw and region-centered sensitivities are both required")
        primary_ids = self.primary.selected_indicator_ids
        if len(primary_ids) != len(set(primary_ids)):
            raise ValueError("primary selected indicator IDs must be unique")
        for sensitivity in self.sensitivities:
            selected_ids = sensitivity.selected_indicator_ids
            if len(selected_ids) != len(set(selected_ids)):
                raise ValueError("sensitivity selected indicator IDs must be unique")
            primary_set = set(primary_ids)
            selected_set = set(selected_ids)
            union = primary_set | selected_set
            expected_jaccard = len(primary_set & selected_set) / len(union)
            if abs(sensitivity.jaccard_with_primary - expected_jaccard) > 1e-12:
                raise ValueError("sensitivity Jaccard must match the selected indicator sets")
        consensus_ids = self.consensus_indicator_ids
        if len(consensus_ids) != len(set(consensus_ids)):
            raise ValueError("consensus indicator IDs must be unique")
        raw_ids = next(
            item.selected_indicator_ids
            for item in self.sensitivities
            if item.sensitivity_id == "raw_values"
        )
        if set(consensus_ids) != set(primary_ids).intersection(raw_ids):
            raise ValueError("consensus IDs must equal the primary/raw selected-set intersection")
        return self


class IndicatorEvidence(ObservedStrictModel):
    indicator_id: str = Field(min_length=1, max_length=100, pattern=r"^[a-z0-9_]+$")
    display_name: str = Field(min_length=1, max_length=160)
    domain: Domain
    evidence_tier: EvidenceTier
    primary_selected: bool
    primary_bootstrap_frequency: float = Field(ge=0, le=1)
    raw_selected: bool
    raw_bootstrap_frequency: float = Field(ge=0, le=1)
    domain_transformed_frequency: float = Field(ge=0, le=1)
    domain_raw_frequency: float = Field(ge=0, le=1)
    region_centered_selected: bool
    region_centered_frequency: float = Field(ge=0, le=1)
    leave_one_region_selected_count: int = Field(ge=0, le=100)
    regional_epsilon_squared: float = Field(ge=0, le=1)
    direction_status: Literal["unverified_not_used_in_mds"]
    score_status: Literal["not_defined"]


class RegionalEffect(ObservedStrictModel):
    indicator_id: str = Field(min_length=1, max_length=100, pattern=r"^[a-z0-9_]+$")
    display_name: str = Field(min_length=1, max_length=160)
    epsilon_squared: float = Field(ge=0, le=1)
    bh_q: float = Field(ge=0, le=1)


class RegionalComparison(ObservedStrictModel):
    method: Literal["permutation_kruskal_wallis"]
    permutations: int = Field(ge=99, le=1_000_000)
    multiple_testing: Literal["benjamini_hochberg_fdr"]
    tested_indicator_count: int = Field(ge=1)
    significant_indicator_count: int = Field(ge=0)
    effects: list[RegionalEffect] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def validate_test_counts(self) -> Self:
        if self.significant_indicator_count > self.tested_indicator_count:
            raise ValueError("significant indicator count cannot exceed tested count")
        if len(self.effects) != self.tested_indicator_count:
            raise ValueError("regional effect rows must equal the tested indicator count")
        effect_ids = [item.indicator_id for item in self.effects]
        if len(effect_ids) != len(set(effect_ids)):
            raise ValueError("regional effect indicator IDs must be unique")
        observed_significant = sum(item.bh_q <= 0.05 for item in self.effects)
        if observed_significant != self.significant_indicator_count:
            raise ValueError("significant indicator count must equal the q<=0.05 effect rows")
        return self


class ResearchGate(ObservedStrictModel):
    gate_id: Literal[
        "shi_scoring",
        "management_comparison",
        "external_validation",
        "operational_publication",
    ]
    label: str = Field(min_length=1, max_length=160)
    status: Literal["locked", "blocked", "pending"]
    reason: str = Field(min_length=1, max_length=500)
    requirements: list[str] = Field(min_length=1, max_length=30)


class ObservedDownloads(ObservedStrictModel):
    reports_available: bool = False
    management_template_available: bool = False


class ObservedResearchSnapshot(ObservedStrictModel):
    schema_version: Literal["observed-upland-site-snapshot-v0.1"]
    generated_at_utc: AwareDatetime
    confidentiality: Literal["private_local_aggregate"]
    project: ObservedProject
    source: ObservedSourceBoundary
    study_contract: ObservedStudyContract
    cohort: ObservedCohort
    qc: ObservedQcSummary
    analysis: ObservedAnalysisSummary
    indicator_evidence: list[IndicatorEvidence] = Field(min_length=1, max_length=100)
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
        if evidence_ids != set(OBSERVED_INDICATOR_CATALOG):
            raise ValueError("indicator evidence IDs must equal the approved project catalog")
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
            expected_name, expected_domain = OBSERVED_INDICATOR_CATALOG[indicator_id]
            if evidence.display_name != expected_name or evidence.domain != expected_domain:
                raise ValueError("indicator evidence labels and domains must match the catalog")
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
