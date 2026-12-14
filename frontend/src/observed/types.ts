export type ObservedDomain = 'physical' | 'chemical' | 'biological'
export type EvidenceTier =
  | 'A_domain_robust_candidate' // 밭: 영역별 원값·변환값 공통 안정
  | 'A_full_matrix_consensus_candidate' // 논: 영역진단 생략 — 전체행렬 변환·원값 공통 안정
  | 'B_sensitivity_or_geography_candidate'
  | 'C_not_shortlisted_by_current_statistics'

export interface ObservedProject {
  projectId: string
  name: string
  description: string
  claimType: 'exploratory_indicator_selection'
  validationLevel: 'exploratory'
}

export interface ObservedSourceBoundary {
  synthetic: false
  sourceSha256: string
  sourceModified: false
  externalUploadPerformed: false
  rowLevelMeasurementsIncluded: false
}

export interface StudyDesignExclusion {
  columnName: string
  reason: string
  treatedAsMissing: false
}

export type MetadataLimitStatus =
  | 'available'
  | 'partial_unharmonized'
  | 'partial_unreviewed'
  | 'not_available'
  | 'provisional'
  | 'unconfirmed'

export interface MetadataLimit {
  field: string
  status: MetadataLimitStatus
  detail: string
}

export interface ObservedStudyContract {
  analysisUnitLabel: string
  independentUnitConfirmed: true
  externalSampleRegistryAvailable: false
  sameMeasurementMethodAllRows: true
  specificMethodNamesAvailable: boolean
  excludedByDesign: StudyDesignExclusion[]
  metadataLimits: MetadataLimit[]
}

export interface ObservedCohort {
  totalSamples: number
  completeCaseSamples: number
  excludedCompleteCaseSamples: number
  regions: number
  // 논: 시군 집계를 비식별 계약상 공개하지 않아 null.
  localities: number | null
  candidateIndicators: number
  landUse: '밭' | '논'
  exactDuplicateRows: number
  stableSourceKeys: number
}

export interface QcIssue {
  code: string
  label: string
  count: number
  handling: string
  detail: string
}

export interface ObservedQcSummary {
  status: 'passed_with_review_flags'
  missingMeasurementCells: number
  missingMeasurementRows: number
  issues: QcIssue[]
}

export interface ObservedBootstrap {
  iterationsRequested: number
  iterationsCompleted: number
  iterationsFailed: number
  jaccardMedian: number
  domainInclusionFrequency: Record<ObservedDomain, number>
}

export interface ObservedPrimaryAnalysis {
  runId: string
  variant: 'skewness_triggered_transform'
  retainedComponentCount: number
  cumulativeVarianceRatio: number
  selectedIndicatorIds: string[]
  bootstrap: ObservedBootstrap
}

export interface ObservedSensitivity {
  sensitivityId: 'raw_values' | 'region_centered'
  label: string
  retainedComponentCount: number
  selectedIndicatorIds: string[]
  jaccardWithPrimary: number
}

export interface ObservedAnalysisSummary {
  protocolVersion: 'pca-mds-observed-pilot-v0.1'
  primary: ObservedPrimaryAnalysis
  sensitivities: ObservedSensitivity[]
  consensusIndicatorIds: string[]
}

export interface IndicatorEvidence {
  indicatorId: string
  displayName: string
  domain: ObservedDomain
  evidenceTier: EvidenceTier
  primarySelected: boolean
  primaryBootstrapFrequency: number
  rawSelected: boolean
  rawBootstrapFrequency: number
  // 논: 영역별 PCA 진단을 생략해 null(밭은 항상 값 존재).
  domainTransformedFrequency: number | null
  domainRawFrequency: number | null
  regionCenteredSelected: boolean
  regionCenteredFrequency: number
  leaveOneRegionSelectedCount: number
  regionalEpsilonSquared: number
  directionStatus: 'unverified_not_used_in_mds'
  scoreStatus: 'not_defined'
}

export interface RegionalEffect {
  indicatorId: string
  displayName: string
  epsilonSquared: number
  bhQ: number
}

export interface RegionalComparison {
  method: 'permutation_kruskal_wallis'
  permutations: number
  multipleTesting: 'benjamini_hochberg_fdr'
  testedIndicatorCount: number
  significantIndicatorCount: number
  effects: RegionalEffect[]
}

export interface ResearchGate {
  gateId: 'shi_scoring' | 'management_comparison' | 'external_validation' | 'operational_publication'
  label: string
  status: 'locked' | 'blocked' | 'pending'
  reason: string
  requirements: string[]
}

export interface ObservedDownloads {
  reportsAvailable: boolean
  managementTemplateAvailable: boolean
}

export interface ObservedResearchSnapshot {
  schemaVersion: 'observed-upland-site-snapshot-v0.1' | 'observed-paddy-site-snapshot-v0.1'
  generatedAtUtc: string
  confidentiality: 'private_local_aggregate'
  project: ObservedProject
  source: ObservedSourceBoundary
  studyContract: ObservedStudyContract
  cohort: ObservedCohort
  qc: ObservedQcSummary
  analysis: ObservedAnalysisSummary
  indicatorEvidence: IndicatorEvidence[]
  regionalComparison: RegionalComparison
  gates: ResearchGate[]
  downloads: ObservedDownloads
}
