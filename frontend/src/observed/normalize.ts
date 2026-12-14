import type {
  EvidenceTier,
  IndicatorEvidence,
  MetadataLimit,
  ObservedAnalysisSummary,
  ObservedBootstrap,
  ObservedCohort,
  ObservedDomain,
  ObservedDownloads,
  ObservedPrimaryAnalysis,
  ObservedProject,
  ObservedQcSummary,
  ObservedResearchSnapshot,
  ObservedSensitivity,
  ObservedSourceBoundary,
  ObservedStudyContract,
  QcIssue,
  RegionalComparison,
  RegionalEffect,
  ResearchGate,
  StudyDesignExclusion,
} from './types'
import { indicatorDisplayName } from './indicator-names'

type JsonObject = Record<string, unknown>

const OBSERVED_DOMAINS: readonly ObservedDomain[] = ['physical', 'chemical', 'biological']
const EXPECTED_GATE_IDS = new Set([
  'shi_scoring',
  'management_comparison',
  'external_validation',
  'operational_publication',
])

function contractError(label: string): never {
  throw new Error(`관측 연구 API 계약이 올바르지 않습니다: ${label}`)
}

function objectWithKeys(value: unknown, keys: readonly string[], label: string): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) contractError(label)
  const record = value as JsonObject
  const expected = new Set(keys)
  const actual = Object.keys(record)
  if (actual.length !== expected.size || actual.some((key) => !expected.has(key))) {
    contractError(`${label} 필드`)
  }
  return record
}

function stringValue(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) contractError(label)
  return value
}

function literalString<T extends string>(value: unknown, allowed: readonly T[], label: string): T {
  const parsed = stringValue(value, label)
  if (!allowed.includes(parsed as T)) contractError(label)
  return parsed as T
}

function booleanValue(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') contractError(label)
  return value
}

function literalBoolean<T extends boolean>(value: unknown, expected: T, label: string): T {
  if (value !== expected) contractError(label)
  return expected
}

function numberValue(value: unknown, label: string, min = 0, max = Number.POSITIVE_INFINITY): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    contractError(label)
  }
  return value
}

function integerValue(value: unknown, label: string, min = 0): number {
  const parsed = numberValue(value, label, min)
  if (!Number.isInteger(parsed)) contractError(label)
  return parsed
}

// 논 스냅샷은 시군 집계(localities)와 영역 진단 빈도를 null로 낸다 — null은 명시적으로 허용한다.
function nullableInteger(value: unknown, label: string, min = 0): number | null {
  return value === null ? null : integerValue(value, label, min)
}

function nullableNumber(value: unknown, label: string, min = 0, max = Number.POSITIVE_INFINITY): number | null {
  return value === null ? null : numberValue(value, label, min, max)
}

function arrayValue<T>(value: unknown, parser: (item: unknown, index: number) => T, label: string): T[] {
  if (!Array.isArray(value)) contractError(label)
  return value.map(parser)
}

function stringArray(value: unknown, label: string): string[] {
  return arrayValue(value, (item, index) => stringValue(item, `${label}[${index}]`), label)
}

function parseProject(value: unknown): ObservedProject {
  const item = objectWithKeys(
    value,
    ['project_id', 'name', 'description', 'claim_type', 'validation_level'],
    'project',
  )
  return {
    projectId: stringValue(item.project_id, 'project.project_id'),
    name: stringValue(item.name, 'project.name'),
    description: stringValue(item.description, 'project.description'),
    claimType: literalString(item.claim_type, ['exploratory_indicator_selection'], 'project.claim_type'),
    validationLevel: literalString(item.validation_level, ['exploratory'], 'project.validation_level'),
  }
}

function parseSource(value: unknown): ObservedSourceBoundary {
  const item = objectWithKeys(
    value,
    [
      'synthetic',
      'source_sha256',
      'source_modified',
      'external_upload_performed',
      'row_level_measurements_included',
    ],
    'source',
  )
  const sourceSha256 = stringValue(item.source_sha256, 'source.source_sha256')
  if (!/^[a-f0-9]{64}$/.test(sourceSha256)) contractError('source.source_sha256')
  return {
    synthetic: literalBoolean(item.synthetic, false, 'source.synthetic'),
    sourceSha256,
    sourceModified: literalBoolean(item.source_modified, false, 'source.source_modified'),
    externalUploadPerformed: literalBoolean(
      item.external_upload_performed,
      false,
      'source.external_upload_performed',
    ),
    rowLevelMeasurementsIncluded: literalBoolean(
      item.row_level_measurements_included,
      false,
      'source.row_level_measurements_included',
    ),
  }
}

function parseExclusion(value: unknown, index: number): StudyDesignExclusion {
  const item = objectWithKeys(
    value,
    ['column_name', 'reason', 'treated_as_missing'],
    `study_contract.excluded_by_design[${index}]`,
  )
  return {
    columnName: stringValue(item.column_name, 'excluded_by_design.column_name'),
    reason: stringValue(item.reason, 'excluded_by_design.reason'),
    treatedAsMissing: literalBoolean(
      item.treated_as_missing,
      false,
      'excluded_by_design.treated_as_missing',
    ),
  }
}

function parseMetadataLimit(value: unknown, index: number): MetadataLimit {
  const item = objectWithKeys(
    value,
    ['field', 'status', 'detail'],
    `study_contract.metadata_limits[${index}]`,
  )
  return {
    field: stringValue(item.field, 'metadata_limits.field'),
    status: literalString(
      item.status,
      [
        'available',
        'partial_unharmonized',
        'partial_unreviewed',
        'not_available',
        'provisional',
        'unconfirmed',
      ],
      'metadata_limits.status',
    ),
    detail: stringValue(item.detail, 'metadata_limits.detail'),
  }
}

function parseStudyContract(value: unknown): ObservedStudyContract {
  const item = objectWithKeys(
    value,
    [
      'analysis_unit_label',
      'independent_unit_confirmed',
      'external_sample_registry_available',
      'same_measurement_method_all_rows',
      'specific_method_names_available',
      'excluded_by_design',
      'metadata_limits',
    ],
    'study_contract',
  )
  const excludedByDesign = arrayValue(item.excluded_by_design, parseExclusion, 'excluded_by_design')
  if (excludedByDesign.length === 0) contractError('excluded_by_design 빈 배열')
  return {
    analysisUnitLabel: stringValue(item.analysis_unit_label, 'study_contract.analysis_unit_label'),
    independentUnitConfirmed: literalBoolean(
      item.independent_unit_confirmed,
      true,
      'study_contract.independent_unit_confirmed',
    ),
    externalSampleRegistryAvailable: literalBoolean(
      item.external_sample_registry_available,
      false,
      'study_contract.external_sample_registry_available',
    ),
    sameMeasurementMethodAllRows: literalBoolean(
      item.same_measurement_method_all_rows,
      true,
      'study_contract.same_measurement_method_all_rows',
    ),
    specificMethodNamesAvailable: booleanValue(
      item.specific_method_names_available,
      'study_contract.specific_method_names_available',
    ),
    excludedByDesign,
    metadataLimits: arrayValue(item.metadata_limits, parseMetadataLimit, 'metadata_limits'),
  }
}

function parseCohort(value: unknown): ObservedCohort {
  const item = objectWithKeys(
    value,
    [
      'total_samples',
      'complete_case_samples',
      'excluded_complete_case_samples',
      'regions',
      'localities',
      'candidate_indicators',
      'land_use',
      'exact_duplicate_rows',
      'stable_source_keys',
    ],
    'cohort',
  )
  const cohort: ObservedCohort = {
    totalSamples: integerValue(item.total_samples, 'cohort.total_samples', 1),
    completeCaseSamples: integerValue(item.complete_case_samples, 'cohort.complete_case_samples', 1),
    excludedCompleteCaseSamples: integerValue(
      item.excluded_complete_case_samples,
      'cohort.excluded_complete_case_samples',
    ),
    regions: integerValue(item.regions, 'cohort.regions', 1),
    localities: nullableInteger(item.localities, 'cohort.localities', 1),
    candidateIndicators: integerValue(item.candidate_indicators, 'cohort.candidate_indicators', 1),
    landUse: literalString(item.land_use, ['밭', '논'], 'cohort.land_use'),
    exactDuplicateRows: integerValue(item.exact_duplicate_rows, 'cohort.exact_duplicate_rows'),
    stableSourceKeys: integerValue(item.stable_source_keys, 'cohort.stable_source_keys', 1),
  }
  if (cohort.completeCaseSamples + cohort.excludedCompleteCaseSamples !== cohort.totalSamples) {
    contractError('cohort 완전사례 합계')
  }
  if (cohort.stableSourceKeys !== cohort.totalSamples) contractError('cohort 안정 추적키 수')
  return cohort
}

function parseQcIssue(value: unknown, index: number): QcIssue {
  const item = objectWithKeys(value, ['code', 'label', 'count', 'handling', 'detail'], `qc.issues[${index}]`)
  return {
    code: stringValue(item.code, 'qc.issues.code'),
    label: stringValue(item.label, 'qc.issues.label'),
    count: integerValue(item.count, 'qc.issues.count'),
    handling: stringValue(item.handling, 'qc.issues.handling'),
    detail: stringValue(item.detail, 'qc.issues.detail'),
  }
}

function parseQc(value: unknown): ObservedQcSummary {
  const item = objectWithKeys(
    value,
    ['status', 'missing_measurement_cells', 'missing_measurement_rows', 'issues'],
    'qc',
  )
  return {
    status: literalString(item.status, ['passed_with_review_flags'], 'qc.status'),
    missingMeasurementCells: integerValue(item.missing_measurement_cells, 'qc.missing_measurement_cells'),
    missingMeasurementRows: integerValue(item.missing_measurement_rows, 'qc.missing_measurement_rows'),
    issues: arrayValue(item.issues, parseQcIssue, 'qc.issues'),
  }
}

function parseDomainFrequencies(value: unknown): Record<ObservedDomain, number> {
  const item = objectWithKeys(value, ['physical', 'chemical', 'biological'], 'domain_inclusion_frequency')
  return {
    physical: numberValue(item.physical, 'domain_inclusion_frequency.physical', 0, 1),
    chemical: numberValue(item.chemical, 'domain_inclusion_frequency.chemical', 0, 1),
    biological: numberValue(item.biological, 'domain_inclusion_frequency.biological', 0, 1),
  }
}

function parseBootstrap(value: unknown): ObservedBootstrap {
  const item = objectWithKeys(
    value,
    [
      'iterations_requested',
      'iterations_completed',
      'iterations_failed',
      'jaccard_median',
      'domain_inclusion_frequency',
    ],
    'analysis.primary.bootstrap',
  )
  const bootstrap: ObservedBootstrap = {
    iterationsRequested: integerValue(item.iterations_requested, 'bootstrap.iterations_requested', 1),
    iterationsCompleted: integerValue(item.iterations_completed, 'bootstrap.iterations_completed'),
    iterationsFailed: integerValue(item.iterations_failed, 'bootstrap.iterations_failed'),
    jaccardMedian: numberValue(item.jaccard_median, 'bootstrap.jaccard_median', 0, 1),
    domainInclusionFrequency: parseDomainFrequencies(item.domain_inclusion_frequency),
  }
  if (bootstrap.iterationsCompleted + bootstrap.iterationsFailed !== bootstrap.iterationsRequested) {
    contractError('bootstrap 반복 횟수 합계')
  }
  return bootstrap
}

function parsePrimary(value: unknown): ObservedPrimaryAnalysis {
  const item = objectWithKeys(
    value,
    [
      'run_id',
      'variant',
      'retained_component_count',
      'cumulative_variance_ratio',
      'selected_indicator_ids',
      'bootstrap',
    ],
    'analysis.primary',
  )
  return {
    runId: stringValue(item.run_id, 'analysis.primary.run_id'),
    variant: literalString(item.variant, ['skewness_triggered_transform'], 'analysis.primary.variant'),
    retainedComponentCount: integerValue(
      item.retained_component_count,
      'analysis.primary.retained_component_count',
      1,
    ),
    cumulativeVarianceRatio: numberValue(
      item.cumulative_variance_ratio,
      'analysis.primary.cumulative_variance_ratio',
      0,
      1,
    ),
    selectedIndicatorIds: stringArray(
      item.selected_indicator_ids,
      'analysis.primary.selected_indicator_ids',
    ),
    bootstrap: parseBootstrap(item.bootstrap),
  }
}

function parseSensitivity(value: unknown, index: number): ObservedSensitivity {
  const item = objectWithKeys(
    value,
    [
      'sensitivity_id',
      'label',
      'retained_component_count',
      'selected_indicator_ids',
      'jaccard_with_primary',
    ],
    `analysis.sensitivities[${index}]`,
  )
  return {
    sensitivityId: literalString(
      item.sensitivity_id,
      ['raw_values', 'region_centered'],
      'analysis.sensitivities.sensitivity_id',
    ),
    label: stringValue(item.label, 'analysis.sensitivities.label'),
    retainedComponentCount: integerValue(
      item.retained_component_count,
      'analysis.sensitivities.retained_component_count',
      1,
    ),
    selectedIndicatorIds: stringArray(
      item.selected_indicator_ids,
      'analysis.sensitivities.selected_indicator_ids',
    ),
    jaccardWithPrimary: numberValue(
      item.jaccard_with_primary,
      'analysis.sensitivities.jaccard_with_primary',
      0,
      1,
    ),
  }
}

function parseAnalysis(value: unknown): ObservedAnalysisSummary {
  const item = objectWithKeys(
    value,
    ['protocol_version', 'primary', 'sensitivities', 'consensus_indicator_ids'],
    'analysis',
  )
  const sensitivities = arrayValue(item.sensitivities, parseSensitivity, 'analysis.sensitivities')
  if (
    sensitivities.length !== 2
    || new Set(sensitivities.map((entry) => entry.sensitivityId)).size !== 2
  ) {
    contractError('analysis.sensitivities 필수 2종')
  }
  return {
    protocolVersion: literalString(
      item.protocol_version,
      ['pca-mds-observed-pilot-v0.1'],
      'analysis.protocol_version',
    ),
    primary: parsePrimary(item.primary),
    sensitivities,
    consensusIndicatorIds: stringArray(
      item.consensus_indicator_ids,
      'analysis.consensus_indicator_ids',
    ),
  }
}

function parseDomain(value: unknown, label: string): ObservedDomain {
  return literalString(value, ['physical', 'chemical', 'biological'], label)
}

function parseTier(value: unknown, label: string): EvidenceTier {
  return literalString(
    value,
    [
      'A_domain_robust_candidate',
      'A_full_matrix_consensus_candidate',
      'B_sensitivity_or_geography_candidate',
      'C_not_shortlisted_by_current_statistics',
    ],
    label,
  )
}

function parseIndicatorEvidence(value: unknown, index: number): IndicatorEvidence {
  const item = objectWithKeys(
    value,
    [
      'indicator_id',
      'display_name',
      'domain',
      'evidence_tier',
      'primary_selected',
      'primary_bootstrap_frequency',
      'raw_selected',
      'raw_bootstrap_frequency',
      'domain_transformed_frequency',
      'domain_raw_frequency',
      'region_centered_selected',
      'region_centered_frequency',
      'leave_one_region_selected_count',
      'regional_epsilon_squared',
      'direction_status',
      'score_status',
    ],
    `indicator_evidence[${index}]`,
  )
  return {
    indicatorId: stringValue(item.indicator_id, 'indicator_evidence.indicator_id'),
    displayName: indicatorDisplayName(stringValue(item.display_name, 'indicator_evidence.display_name')),
    domain: parseDomain(item.domain, 'indicator_evidence.domain'),
    evidenceTier: parseTier(item.evidence_tier, 'indicator_evidence.evidence_tier'),
    primarySelected: booleanValue(item.primary_selected, 'indicator_evidence.primary_selected'),
    primaryBootstrapFrequency: numberValue(
      item.primary_bootstrap_frequency,
      'indicator_evidence.primary_bootstrap_frequency',
      0,
      1,
    ),
    rawSelected: booleanValue(item.raw_selected, 'indicator_evidence.raw_selected'),
    rawBootstrapFrequency: numberValue(
      item.raw_bootstrap_frequency,
      'indicator_evidence.raw_bootstrap_frequency',
      0,
      1,
    ),
    domainTransformedFrequency: nullableNumber(
      item.domain_transformed_frequency,
      'indicator_evidence.domain_transformed_frequency',
      0,
      1,
    ),
    domainRawFrequency: nullableNumber(
      item.domain_raw_frequency,
      'indicator_evidence.domain_raw_frequency',
      0,
      1,
    ),
    regionCenteredSelected: booleanValue(
      item.region_centered_selected,
      'indicator_evidence.region_centered_selected',
    ),
    regionCenteredFrequency: numberValue(
      item.region_centered_frequency,
      'indicator_evidence.region_centered_frequency',
      0,
      1,
    ),
    leaveOneRegionSelectedCount: integerValue(
      item.leave_one_region_selected_count,
      'indicator_evidence.leave_one_region_selected_count',
    ),
    regionalEpsilonSquared: numberValue(
      item.regional_epsilon_squared,
      'indicator_evidence.regional_epsilon_squared',
      0,
      1,
    ),
    directionStatus: literalString(
      item.direction_status,
      ['unverified_not_used_in_mds'],
      'indicator_evidence.direction_status',
    ),
    scoreStatus: literalString(
      item.score_status,
      ['not_defined'],
      'indicator_evidence.score_status',
    ),
  }
}

function parseRegionalEffect(value: unknown, index: number): RegionalEffect {
  const item = objectWithKeys(
    value,
    ['indicator_id', 'display_name', 'epsilon_squared', 'bh_q'],
    `regional_comparison.effects[${index}]`,
  )
  return {
    indicatorId: stringValue(item.indicator_id, 'regional_effect.indicator_id'),
    displayName: indicatorDisplayName(stringValue(item.display_name, 'regional_effect.display_name')),
    epsilonSquared: numberValue(item.epsilon_squared, 'regional_effect.epsilon_squared', 0, 1),
    bhQ: numberValue(item.bh_q, 'regional_effect.bh_q', 0, 1),
  }
}

function parseRegionalComparison(value: unknown): RegionalComparison {
  const item = objectWithKeys(
    value,
    [
      'method',
      'permutations',
      'multiple_testing',
      'tested_indicator_count',
      'significant_indicator_count',
      'effects',
    ],
    'regional_comparison',
  )
  const regional: RegionalComparison = {
    method: literalString(item.method, ['permutation_kruskal_wallis'], 'regional_comparison.method'),
    permutations: integerValue(item.permutations, 'regional_comparison.permutations', 1),
    multipleTesting: literalString(
      item.multiple_testing,
      ['benjamini_hochberg_fdr'],
      'regional_comparison.multiple_testing',
    ),
    testedIndicatorCount: integerValue(
      item.tested_indicator_count,
      'regional_comparison.tested_indicator_count',
      1,
    ),
    significantIndicatorCount: integerValue(
      item.significant_indicator_count,
      'regional_comparison.significant_indicator_count',
    ),
    effects: arrayValue(item.effects, parseRegionalEffect, 'regional_comparison.effects'),
  }
  if (
    regional.significantIndicatorCount > regional.testedIndicatorCount
    || regional.effects.length > regional.testedIndicatorCount
  ) {
    contractError('regional_comparison 지표 수')
  }
  return regional
}

function parseGate(value: unknown, index: number): ResearchGate {
  const item = objectWithKeys(
    value,
    ['gate_id', 'label', 'status', 'reason', 'requirements'],
    `gates[${index}]`,
  )
  return {
    gateId: literalString(
      item.gate_id,
      ['shi_scoring', 'management_comparison', 'external_validation', 'operational_publication'],
      'gates.gate_id',
    ),
    label: stringValue(item.label, 'gates.label'),
    status: literalString(item.status, ['locked', 'blocked', 'pending'], 'gates.status'),
    reason: stringValue(item.reason, 'gates.reason'),
    requirements: stringArray(item.requirements, 'gates.requirements'),
  }
}

function parseDownloads(value: unknown): ObservedDownloads {
  const item = objectWithKeys(
    value,
    ['reports_available', 'management_template_available'],
    'downloads',
  )
  return {
    reportsAvailable: booleanValue(item.reports_available, 'downloads.reports_available'),
    managementTemplateAvailable: booleanValue(
      item.management_template_available,
      'downloads.management_template_available',
    ),
  }
}

function indicatorIdSet(ids: string[], allowedIds: Set<string>, label: string): Set<string> {
  const parsed = new Set(ids)
  if (
    ids.length === 0
    || parsed.size !== ids.length
    || ids.some((id) => !allowedIds.has(id))
  ) {
    contractError(label)
  }
  return parsed
}

function setsEqual(left: Set<string>, right: Set<string>): boolean {
  return left.size === right.size && [...left].every((value) => right.has(value))
}

function selectedSetJaccard(left: Set<string>, right: Set<string>): number {
  const union = new Set([...left, ...right])
  if (union.size === 0) contractError('analysis 선택 지표 공집합')
  return [...left].filter((value) => right.has(value)).length / union.size
}

function validateSnapshotCrossContract(
  generatedAtUtc: string,
  cohort: ObservedCohort,
  qc: ObservedQcSummary,
  analysis: ObservedAnalysisSummary,
  indicatorEvidence: IndicatorEvidence[],
  regionalComparison: RegionalComparison,
  gates: ResearchGate[],
): void {
  if (
    Number.isNaN(Date.parse(generatedAtUtc))
    || !/(?:Z|\+00:00)$/.test(generatedAtUtc)
  ) {
    contractError('generated_at_utc UTC')
  }
  if (qc.missingMeasurementRows !== cohort.excludedCompleteCaseSamples) {
    contractError('qc 결측 행과 완전사례 제외 수')
  }
  if (
    qc.missingMeasurementCells < qc.missingMeasurementRows
    || qc.missingMeasurementCells > qc.missingMeasurementRows * cohort.candidateIndicators
  ) {
    contractError('qc 결측 셀 수')
  }

  const evidenceIds = new Set(indicatorEvidence.map((item) => item.indicatorId))
  if (
    indicatorEvidence.length !== cohort.candidateIndicators
    || evidenceIds.size !== indicatorEvidence.length
  ) {
    contractError('indicator_evidence 고유 ID 수')
  }
  for (const evidence of indicatorEvidence) {
    if (evidence.leaveOneRegionSelectedCount > cohort.regions) {
      contractError(`indicator_evidence 권역 민감도 횟수 ${evidence.indicatorId}`)
    }
  }

  const primaryIds = indicatorIdSet(
    analysis.primary.selectedIndicatorIds,
    evidenceIds,
    'analysis.primary.selected_indicator_ids',
  )
  if (analysis.primary.retainedComponentCount > cohort.candidateIndicators) {
    contractError('analysis.primary.retained_component_count')
  }
  const rawSensitivity = analysis.sensitivities.find((item) => item.sensitivityId === 'raw_values')
  const regionSensitivity = analysis.sensitivities.find((item) => item.sensitivityId === 'region_centered')
  if (!rawSensitivity || !regionSensitivity) contractError('analysis.sensitivities 필수 2종')
  const rawIds = indicatorIdSet(
    rawSensitivity.selectedIndicatorIds,
    evidenceIds,
    'analysis.raw selected_indicator_ids',
  )
  const regionIds = indicatorIdSet(
    regionSensitivity.selectedIndicatorIds,
    evidenceIds,
    'analysis.region_centered selected_indicator_ids',
  )
  for (const sensitivity of analysis.sensitivities) {
    if (sensitivity.retainedComponentCount > cohort.candidateIndicators) {
      contractError(`analysis.${sensitivity.sensitivityId}.retained_component_count`)
    }
    const selectedIds = sensitivity.sensitivityId === 'raw_values' ? rawIds : regionIds
    if (Math.abs(sensitivity.jaccardWithPrimary - selectedSetJaccard(primaryIds, selectedIds)) > 1e-12) {
      contractError(`analysis.${sensitivity.sensitivityId}.jaccard_with_primary`)
    }
  }
  const consensusIds = indicatorIdSet(
    analysis.consensusIndicatorIds,
    evidenceIds,
    'analysis.consensus_indicator_ids',
  )
  const expectedConsensus = new Set([...primaryIds].filter((id) => rawIds.has(id)))
  if (!setsEqual(consensusIds, expectedConsensus)) {
    contractError('analysis.consensus_indicator_ids 교집합')
  }

  for (const evidence of indicatorEvidence) {
    if (
      evidence.primarySelected !== primaryIds.has(evidence.indicatorId)
      || evidence.rawSelected !== rawIds.has(evidence.indicatorId)
      || evidence.regionCenteredSelected !== regionIds.has(evidence.indicatorId)
    ) {
      contractError(`indicator_evidence 선택 플래그 ${evidence.indicatorId}`)
    }
  }
  for (const domain of OBSERVED_DOMAINS) {
    const indicatorFrequencies = indicatorEvidence
      .filter((item) => item.domain === domain)
      .map((item) => item.primaryBootstrapFrequency)
    const domainFrequency = analysis.primary.bootstrap.domainInclusionFrequency[domain]
    if (indicatorFrequencies.length === 0) {
      if (domainFrequency !== 0) contractError(`bootstrap ${domain} 영역 포함빈도`)
      continue
    }
    const lowerBound = Math.max(...indicatorFrequencies)
    const upperBound = Math.min(1, indicatorFrequencies.reduce((sum, value) => sum + value, 0))
    if (domainFrequency + 1e-12 < lowerBound || domainFrequency - 1e-12 > upperBound) {
      contractError(`bootstrap ${domain} 영역 포함빈도`)
    }
  }

  const regionalIds = new Set(regionalComparison.effects.map((item) => item.indicatorId))
  const observedSignificant = regionalComparison.effects.filter((item) => item.bhQ <= 0.05).length
  if (
    regionalComparison.testedIndicatorCount !== cohort.candidateIndicators
    || regionalComparison.effects.length !== cohort.candidateIndicators
    || regionalIds.size !== regionalComparison.effects.length
    || !setsEqual(regionalIds, evidenceIds)
    || observedSignificant !== regionalComparison.significantIndicatorCount
  ) {
    contractError('regional_comparison 지표 계약')
  }
  const evidenceById = new Map(indicatorEvidence.map((item) => [item.indicatorId, item]))
  for (const effect of regionalComparison.effects) {
    const evidence = evidenceById.get(effect.indicatorId)
    if (
      !evidence
      || effect.displayName !== evidence.displayName
      || Math.abs(effect.epsilonSquared - evidence.regionalEpsilonSquared) > 1e-12
    ) {
      contractError(`regional_comparison 근거 일치 ${effect.indicatorId}`)
    }
  }

  const gateIds = new Set(gates.map((gate) => gate.gateId))
  if (gates.length !== EXPECTED_GATE_IDS.size || !setsEqual(gateIds, EXPECTED_GATE_IDS)) {
    contractError('gates 필수 계약')
  }
}

export function normalizeObservedResearch(value: unknown): ObservedResearchSnapshot {
  const root = objectWithKeys(
    value,
    [
      'schema_version',
      'generated_at_utc',
      'confidentiality',
      'project',
      'source',
      'study_contract',
      'cohort',
      'qc',
      'analysis',
      'indicator_evidence',
      'regional_comparison',
      'gates',
      'downloads',
    ],
    'root',
  )
  const generatedAtUtc = stringValue(root.generated_at_utc, 'generated_at_utc')
  const indicatorEvidence = arrayValue(
    root.indicator_evidence,
    parseIndicatorEvidence,
    'indicator_evidence',
  )
  if (
    indicatorEvidence.length === 0
    || new Set(indicatorEvidence.map((item) => item.indicatorId)).size !== indicatorEvidence.length
  ) {
    contractError('indicator_evidence 고유 ID')
  }
  const gates = arrayValue(root.gates, parseGate, 'gates')
  if (gates.length === 0 || new Set(gates.map((gate) => gate.gateId)).size !== gates.length) {
    contractError('gates 고유 ID')
  }
  const cohort = parseCohort(root.cohort)
  const qc = parseQc(root.qc)
  const analysis = parseAnalysis(root.analysis)
  const regionalComparison = parseRegionalComparison(root.regional_comparison)
  const snapshot: ObservedResearchSnapshot = {
    schemaVersion: literalString(
      root.schema_version,
      ['observed-upland-site-snapshot-v0.1', 'observed-paddy-site-snapshot-v0.1'],
      'schema_version',
    ),
    generatedAtUtc,
    confidentiality: literalString(
      root.confidentiality,
      ['private_local_aggregate'],
      'confidentiality',
    ),
    project: parseProject(root.project),
    source: parseSource(root.source),
    studyContract: parseStudyContract(root.study_contract),
    cohort,
    qc,
    analysis,
    indicatorEvidence,
    regionalComparison,
    gates,
    downloads: parseDownloads(root.downloads),
  }
  validateSnapshotCrossContract(
    generatedAtUtc,
    cohort,
    qc,
    analysis,
    indicatorEvidence,
    regionalComparison,
    gates,
  )
  return snapshot
}
