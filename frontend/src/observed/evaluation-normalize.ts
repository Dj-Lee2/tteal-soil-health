import type {
  EvaluationBaseLink,
  EvaluationIndicatorLineage,
  EvaluationMethod,
  EvaluationPublicationGate,
  EvaluationReferenceSource,
  EvaluationStageGate,
  EvaluationStageId,
  IndicatorCandidate,
  IndicatorScoringCandidate,
  LineageStep,
  MethodFamily,
  ObservedEvaluationFramework,
  ReferenceDomain,
} from './evaluation-types'
import { indicatorDisplayName } from './indicator-names'

type JsonObject = Record<string, unknown>

const SHA256_PATTERN = /^[a-f0-9]{64}$/
const REQUIRED_STAGE_IDS: readonly EvaluationStageId[] = [
  'candidate_indicators',
  'representative_selection',
  'indicator_scoring',
  'weighting_integration',
  'model_validation',
]
const REQUIRED_METHOD_FAMILIES: readonly MethodFamily[] = [
  'mds_selection',
  'scoring',
  'weighting',
  'integration',
  'comparison_diagnostic',
  'validation',
]

function contractError(label: string): never {
  throw new Error(`관측 평가 API 계약이 올바르지 않습니다: ${label}`)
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

function sha256Value(value: unknown, label: string): string {
  const parsed = stringValue(value, label)
  if (!SHA256_PATTERN.test(parsed)) contractError(label)
  return parsed
}

function integerValue(value: unknown, label: string, min = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value) || value < min) {
    contractError(label)
  }
  return value
}

function arrayValue<T>(value: unknown, parser: (item: unknown, index: number) => T, label: string): T[] {
  if (!Array.isArray(value)) contractError(label)
  return value.map(parser)
}

function stringArray(value: unknown, label: string, min = 0): string[] {
  const parsed = arrayValue(value, (item, index) => stringValue(item, `${label}[${index}]`), label)
  if (parsed.length < min) contractError(`${label} 최소 항목`)
  return parsed
}

function nullableString(value: unknown, label: string): string | null {
  if (value === null) return null
  return stringValue(value, label)
}

function nullableNumber(value: unknown, label: string): number | null {
  if (value === null) return null
  if (typeof value !== 'number' || !Number.isFinite(value)) contractError(label)
  return value
}

const DIRECTION_CURVE: Record<string, string> = {
  more_is_better: 'more',
  less_is_better: 'less',
  optimum_range: 'optimum',
  undetermined: 'undetermined',
}

function parseScoringCandidate(value: unknown, index: number): IndicatorScoringCandidate {
  const item = objectWithKeys(
    value,
    [
      'indicator_id',
      'display_name',
      'domain',
      'direction_candidate',
      'curve_shape',
      'reference_basis',
      'reference_low',
      'reference_high',
      'unit',
      'source_citation',
      'status',
      'confirmation_required',
      'note',
    ],
    `indicator_scoring_candidates[${index}]`,
  )
  const direction = literalString(
    item.direction_candidate,
    ['more_is_better', 'less_is_better', 'optimum_range', 'undetermined'],
    'scoring.direction_candidate',
  )
  const curveShape = literalString(
    item.curve_shape,
    ['more', 'less', 'optimum', 'undetermined'],
    'scoring.curve_shape',
  )
  if (DIRECTION_CURVE[direction] !== curveShape) contractError('scoring.curve_shape 방향 불일치')
  const referenceLow = nullableNumber(item.reference_low, 'scoring.reference_low')
  const referenceHigh = nullableNumber(item.reference_high, 'scoring.reference_high')
  if (referenceLow !== null && referenceHigh !== null && referenceLow > referenceHigh) {
    contractError('scoring reference 범위')
  }
  if (item.confirmation_required !== true) contractError('scoring.confirmation_required')
  return {
    indicatorId: stringValue(item.indicator_id, 'scoring.indicator_id'),
    displayName: indicatorDisplayName(stringValue(item.display_name, 'scoring.display_name')),
    domain: literalString(item.domain, ['physical', 'chemical', 'biological'], 'scoring.domain'),
    directionCandidate: direction,
    curveShape,
    referenceBasis: literalString(
      item.reference_basis,
      ['rda_naas_standard', 'smaf', 'literature', 'undetermined'],
      'scoring.reference_basis',
    ),
    referenceLow,
    referenceHigh,
    unit: nullableString(item.unit, 'scoring.unit'),
    sourceCitation: stringValue(item.source_citation, 'scoring.source_citation'),
    status: literalString(item.status, ['pending_expert_review'], 'scoring.status'),
    confirmationRequired: true,
    note: nullableString(item.note, 'scoring.note'),
  }
}

function parseReferenceSource(value: unknown): EvaluationReferenceSource {
  const item = objectWithKeys(
    value,
    ['kind', 'title', 'sha256', 'author_metadata', 'pages', 'interpretation_status', 'notes'],
    'reference_source',
  )
  return {
    kind: literalString(item.kind, ['reference_design_pdf'], 'reference_source.kind'),
    title: stringValue(item.title, 'reference_source.title'),
    sha256: sha256Value(item.sha256, 'reference_source.sha256'),
    authorMetadata: stringValue(item.author_metadata, 'reference_source.author_metadata'),
    pages: integerValue(item.pages, 'reference_source.pages', 1),
    interpretationStatus: literalString(
      item.interpretation_status,
      ['candidate_design_not_approved_evaluation_method'],
      'reference_source.interpretation_status',
    ),
    notes: stringValue(item.notes, 'reference_source.notes'),
  }
}

function parseBaseLink(value: unknown): EvaluationBaseLink {
  const item = objectWithKeys(
    value,
    [
      'snapshot_schema_version',
      'source_sha256',
      'claim_type',
      'candidate_indicator_count',
      'indicator_dictionary_sha256',
    ],
    'base_snapshot',
  )
  return {
    snapshotSchemaVersion: literalString(
      item.snapshot_schema_version,
      ['observed-upland-site-snapshot-v0.1'],
      'base_snapshot.snapshot_schema_version',
    ),
    sourceSha256: sha256Value(item.source_sha256, 'base_snapshot.source_sha256'),
    claimType: literalString(
      item.claim_type,
      ['exploratory_indicator_selection'],
      'base_snapshot.claim_type',
    ),
    candidateIndicatorCount: integerValue(
      item.candidate_indicator_count,
      'base_snapshot.candidate_indicator_count',
      1,
    ),
    indicatorDictionarySha256: sha256Value(
      item.indicator_dictionary_sha256,
      'base_snapshot.indicator_dictionary_sha256',
    ),
  }
}

function parseLineageStep(value: unknown, index: number): LineageStep {
  const item = objectWithKeys(
    value,
    ['step_order', 'label', 'detail', 'input_count', 'output_count'],
    `indicator_candidates.steps[${index}]`,
  )
  const step: LineageStep = {
    stepOrder: integerValue(item.step_order, 'steps.step_order', 1),
    label: stringValue(item.label, 'steps.label'),
    detail: stringValue(item.detail, 'steps.detail'),
    inputCount: integerValue(item.input_count, 'steps.input_count'),
    outputCount: integerValue(item.output_count, 'steps.output_count'),
  }
  if (step.outputCount > step.inputCount) contractError('steps 후보 수 증가')
  return step
}

function parseDomain(value: unknown, label: string): ReferenceDomain {
  return literalString(value, ['physical', 'chemical', 'biological', 'texture'], label)
}

function parseIndicatorCandidate(value: unknown, index: number): IndicatorCandidate {
  const item = objectWithKeys(
    value,
    ['reference_label', 'domain', 'disposition', 'analysis_indicator_id', 'rationale'],
    `indicator_candidates.indicators[${index}]`,
  )
  const disposition = literalString(
    item.disposition,
    ['analysis_candidate', 'excluded_redundancy', 'excluded_by_study_design', 'context_only'],
    'indicators.disposition',
  )
  const analysisIndicatorId = nullableString(item.analysis_indicator_id, 'indicators.analysis_indicator_id')
  if (disposition === 'analysis_candidate') {
    if (analysisIndicatorId === null) contractError('indicators.analysis_indicator_id 필수')
  } else if (analysisIndicatorId !== null) {
    contractError('indicators.analysis_indicator_id 비허용')
  }
  return {
    referenceLabel: stringValue(item.reference_label, 'indicators.reference_label'),
    domain: parseDomain(item.domain, 'indicators.domain'),
    disposition,
    analysisIndicatorId,
    rationale: stringValue(item.rationale, 'indicators.rationale'),
  }
}

function parseIndicatorLineage(value: unknown): EvaluationIndicatorLineage {
  const item = objectWithKeys(
    value,
    ['reference_candidate_count', 'analysis_candidate_count', 'steps', 'indicators'],
    'indicator_candidates',
  )
  const referenceCandidateCount = integerValue(
    item.reference_candidate_count,
    'indicator_candidates.reference_candidate_count',
    1,
  )
  if (referenceCandidateCount !== 22) contractError('indicator_candidates.reference_candidate_count')
  const analysisCandidateCount = integerValue(
    item.analysis_candidate_count,
    'indicator_candidates.analysis_candidate_count',
    1,
  )
  const steps = arrayValue(item.steps, parseLineageStep, 'indicator_candidates.steps')
  if (steps.length === 0) contractError('indicator_candidates.steps 빈 배열')
  const indicators = arrayValue(item.indicators, parseIndicatorCandidate, 'indicator_candidates.indicators')

  const analysisItems = indicators.filter((entry) => entry.disposition === 'analysis_candidate')
  const redundancyItems = indicators.filter((entry) => entry.disposition === 'excluded_redundancy')
  const analysisIds = analysisItems.map((entry) => entry.analysisIndicatorId as string)
  const labels = indicators.map((entry) => entry.referenceLabel)
  if (new Set(labels).size !== labels.length) contractError('indicators 라벨 중복')
  if (new Set(analysisIds).size !== analysisIds.length) contractError('indicators 분석 후보 ID 중복')
  if (analysisItems.length !== analysisCandidateCount) contractError('indicators 분석 후보 수')
  if (analysisItems.length + redundancyItems.length !== referenceCandidateCount) {
    contractError('indicators 원 후보 합계')
  }

  const ordered = [...steps].sort((left, right) => left.stepOrder - right.stepOrder)
  if (ordered.some((step, index) => step.stepOrder !== index + 1)) {
    contractError('indicator_candidates.steps 순서')
  }
  if (ordered[0].inputCount !== referenceCandidateCount) contractError('steps 시작 수')
  if (ordered[ordered.length - 1].outputCount !== analysisCandidateCount) contractError('steps 종료 수')
  for (let index = 1; index < ordered.length; index += 1) {
    if (ordered[index].inputCount !== ordered[index - 1].outputCount) contractError('steps 연속성')
  }

  return { referenceCandidateCount: 22, analysisCandidateCount, steps, indicators }
}

function parseMethod(value: unknown, index: number): EvaluationMethod {
  const item = objectWithKeys(
    value,
    ['method_id', 'name', 'family', 'status', 'summary', 'formula_reference', 'provenance', 'caveats'],
    `methods[${index}]`,
  )
  return {
    methodId: stringValue(item.method_id, 'methods.method_id'),
    name: stringValue(item.name, 'methods.name'),
    family: literalString(item.family, REQUIRED_METHOD_FAMILIES, 'methods.family'),
    status: literalString(
      item.status,
      ['available', 'exploratory_only', 'insufficient_evidence', 'blocked'],
      'methods.status',
    ),
    summary: stringValue(item.summary, 'methods.summary'),
    formulaReference: nullableString(item.formula_reference, 'methods.formula_reference'),
    provenance: stringValue(item.provenance, 'methods.provenance'),
    caveats: stringArray(item.caveats, 'methods.caveats', 1),
  }
}

function parseStageGate(value: unknown, index: number): EvaluationStageGate {
  const item = objectWithKeys(
    value,
    ['stage_id', 'order', 'label', 'status', 'summary', 'unlock_requirements'],
    `stage_gates[${index}]`,
  )
  const status = literalString(item.status, ['PASS', 'CONDITIONAL', 'BLOCKED'], 'stage_gates.status')
  if (status === 'PASS') contractError('stage_gates PASS 금지')
  return {
    stageId: literalString(item.stage_id, REQUIRED_STAGE_IDS, 'stage_gates.stage_id'),
    order: integerValue(item.order, 'stage_gates.order', 1),
    label: stringValue(item.label, 'stage_gates.label'),
    status,
    summary: stringValue(item.summary, 'stage_gates.summary'),
    unlockRequirements: stringArray(item.unlock_requirements, 'stage_gates.unlock_requirements', 1),
  }
}

function parsePublicationGate(value: unknown): EvaluationPublicationGate {
  const item = objectWithKeys(value, ['status', 'summary', 'unlock_requirements'], 'publication_gate')
  return {
    status: literalString(item.status, ['locked'], 'publication_gate.status'),
    summary: stringValue(item.summary, 'publication_gate.summary'),
    unlockRequirements: stringArray(item.unlock_requirements, 'publication_gate.unlock_requirements', 1),
  }
}

export function normalizeObservedEvaluation(value: unknown): ObservedEvaluationFramework {
  const root = objectWithKeys(
    value,
    [
      'schema_version',
      'generated_at_utc',
      'confidentiality',
      'claim_type',
      'validation_level',
      'reference_source',
      'base_snapshot',
      'indicator_candidates',
      'methods',
      'stage_gates',
      'publication_gate',
      'indicator_scoring_candidates',
      'scientific_boundaries',
      'unsupported_uses',
    ],
    'root',
  )
  const generatedAtUtc = stringValue(root.generated_at_utc, 'generated_at_utc')
  if (Number.isNaN(Date.parse(generatedAtUtc)) || !/(?:Z|\+00:00)$/.test(generatedAtUtc)) {
    contractError('generated_at_utc UTC')
  }
  const methods = arrayValue(root.methods, parseMethod, 'methods')
  if (methods.length < 6) contractError('methods 최소 항목')
  const methodIds = methods.map((method) => method.methodId)
  if (new Set(methodIds).size !== methodIds.length) contractError('methods ID 중복')
  const presentFamilies = new Set(methods.map((method) => method.family))
  if (presentFamilies.size !== REQUIRED_METHOD_FAMILIES.length) contractError('methods 계열 누락')

  const stageGates = arrayValue(root.stage_gates, parseStageGate, 'stage_gates')
  const stageIds = stageGates.map((gate) => gate.stageId)
  if (
    stageGates.length !== REQUIRED_STAGE_IDS.length
    || new Set(stageIds).size !== stageIds.length
    || REQUIRED_STAGE_IDS.some((id) => !stageIds.includes(id))
  ) {
    contractError('stage_gates 필수 5단계')
  }
  const orderedGates = [...stageGates].sort((left, right) => left.order - right.order)
  if (orderedGates.some((gate, index) => gate.order !== index + 1)) contractError('stage_gates 순서')
  if (orderedGates.some((gate, index) => gate.stageId !== REQUIRED_STAGE_IDS[index])) {
    contractError('stage_gates 표준 순서')
  }

  const scoringCandidates = arrayValue(
    root.indicator_scoring_candidates,
    parseScoringCandidate,
    'indicator_scoring_candidates',
  )
  const scoringIds = scoringCandidates.map((item) => item.indicatorId)
  if (scoringCandidates.length === 0 || new Set(scoringIds).size !== scoringIds.length) {
    contractError('indicator_scoring_candidates 고유 ID')
  }

  return {
    schemaVersion: literalString(
      root.schema_version,
      ['observed-upland-evaluation-framework-v0.1'],
      'schema_version',
    ),
    generatedAtUtc,
    confidentiality: literalString(root.confidentiality, ['private_local_aggregate'], 'confidentiality'),
    claimType: literalString(root.claim_type, ['exploratory_model_design'], 'claim_type'),
    validationLevel: literalString(root.validation_level, ['exploratory'], 'validation_level'),
    referenceSource: parseReferenceSource(root.reference_source),
    baseSnapshot: parseBaseLink(root.base_snapshot),
    indicatorCandidates: parseIndicatorLineage(root.indicator_candidates),
    methods,
    stageGates,
    publicationGate: parsePublicationGate(root.publication_gate),
    indicatorScoringCandidates: scoringCandidates,
    scientificBoundaries: stringArray(root.scientific_boundaries, 'scientific_boundaries', 1),
    unsupportedUses: stringArray(root.unsupported_uses, 'unsupported_uses', 1),
  }
}
