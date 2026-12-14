export type ReferenceDomain = 'physical' | 'chemical' | 'biological' | 'texture'
export type MethodFamily =
  | 'mds_selection'
  | 'scoring'
  | 'weighting'
  | 'integration'
  | 'comparison_diagnostic'
  | 'validation'
export type MethodStatus = 'available' | 'exploratory_only' | 'insufficient_evidence' | 'blocked'
export type EvaluationStageId =
  | 'candidate_indicators'
  | 'representative_selection'
  | 'indicator_scoring'
  | 'weighting_integration'
  | 'model_validation'
export type EvaluationGateStatus = 'PASS' | 'CONDITIONAL' | 'BLOCKED'
export type IndicatorDisposition =
  | 'analysis_candidate'
  | 'excluded_redundancy'
  | 'excluded_by_study_design'
  | 'context_only'

export interface EvaluationReferenceSource {
  kind: 'reference_design_pdf'
  title: string
  sha256: string
  authorMetadata: string
  pages: number
  interpretationStatus: 'candidate_design_not_approved_evaluation_method'
  notes: string
}

export interface EvaluationBaseLink {
  snapshotSchemaVersion: 'observed-upland-site-snapshot-v0.1'
  sourceSha256: string
  claimType: 'exploratory_indicator_selection'
  candidateIndicatorCount: number
  indicatorDictionarySha256: string
}

export interface LineageStep {
  stepOrder: number
  label: string
  detail: string
  inputCount: number
  outputCount: number
}

export interface IndicatorCandidate {
  referenceLabel: string
  domain: ReferenceDomain
  disposition: IndicatorDisposition
  analysisIndicatorId: string | null
  rationale: string
}

export interface EvaluationIndicatorLineage {
  referenceCandidateCount: 22
  analysisCandidateCount: number
  steps: LineageStep[]
  indicators: IndicatorCandidate[]
}

export interface EvaluationMethod {
  methodId: string
  name: string
  family: MethodFamily
  status: MethodStatus
  summary: string
  formulaReference: string | null
  provenance: string
  caveats: string[]
}

export interface EvaluationStageGate {
  stageId: EvaluationStageId
  order: number
  label: string
  status: EvaluationGateStatus
  summary: string
  unlockRequirements: string[]
}

export interface EvaluationPublicationGate {
  status: 'locked'
  summary: string
  unlockRequirements: string[]
}

export type ScoringDomain = 'physical' | 'chemical' | 'biological'
export type ScoreDirection = 'more_is_better' | 'less_is_better' | 'optimum_range' | 'undetermined'
export type CurveShape = 'more' | 'less' | 'optimum' | 'undetermined'
export type ReferenceBasis = 'rda_naas_standard' | 'smaf' | 'literature' | 'undetermined'

export interface IndicatorScoringCandidate {
  indicatorId: string
  displayName: string
  domain: ScoringDomain
  directionCandidate: ScoreDirection
  curveShape: CurveShape
  referenceBasis: ReferenceBasis
  referenceLow: number | null
  referenceHigh: number | null
  unit: string | null
  sourceCitation: string
  status: 'pending_expert_review'
  confirmationRequired: true
  note: string | null
}

export interface ObservedEvaluationFramework {
  schemaVersion: 'observed-upland-evaluation-framework-v0.1'
  generatedAtUtc: string
  confidentiality: 'private_local_aggregate'
  claimType: 'exploratory_model_design'
  validationLevel: 'exploratory'
  referenceSource: EvaluationReferenceSource
  baseSnapshot: EvaluationBaseLink
  indicatorCandidates: EvaluationIndicatorLineage
  methods: EvaluationMethod[]
  stageGates: EvaluationStageGate[]
  publicationGate: EvaluationPublicationGate
  indicatorScoringCandidates: IndicatorScoringCandidate[]
  scientificBoundaries: string[]
  unsupportedUses: string[]
}
