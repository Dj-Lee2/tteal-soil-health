import type {
  EvaluationGateStatus,
  IndicatorDisposition,
  IndicatorScoringCandidate,
  MethodFamily,
  MethodStatus,
  ReferenceBasis,
  ScoreDirection,
  ReferenceDomain,
} from './evaluation-types'

type BadgeTone = 'neutral' | 'green' | 'amber' | 'red' | 'navy'

// 도구 안내의 지원 범위와 같은 세 말(사용 가능·탐색용·준비 중)로 보인다(10-13 UX 점검 R1).
// 연구 단계의 세부 상태(근거 부족·보조용)는 설명 줄에 남긴다. 검증 방법 중 결과를 내지 않는 것만 '준비 중'.
type MethodStage = 'ready' | 'explore' | 'pending'

function methodStage(status: MethodStatus, family?: MethodFamily): MethodStage {
  if (status === 'available') return 'ready'
  if (family === 'validation' && status !== 'exploratory_only') return 'pending'
  return 'explore'
}

export function methodStatusLabel(status: MethodStatus, family?: MethodFamily): string {
  const stage = methodStage(status, family)
  return stage === 'ready' ? '사용 가능' : stage === 'pending' ? '준비 중' : '탐색용'
}

export function methodStatusTone(status: MethodStatus, family?: MethodFamily): BadgeTone {
  const stage = methodStage(status, family)
  return stage === 'ready' ? 'navy' : stage === 'pending' ? 'neutral' : 'amber'
}

export function methodStatusHint(status: MethodStatus, family?: MethodFamily): string {
  if (methodStage(status, family) === 'pending') return '아직 결과를 내지 않습니다.'
  if (status === 'available') return '수식이 투명해 직접 검산할 수 있는 기본 방법입니다.'
  if (status === 'exploratory_only') return '방법을 바꿔 보는 비교값입니다. 확정 기준이 아닙니다.'
  if (status === 'insufficient_evidence') return '명세·출처·모수 확인 전이라 비교값으로만 씁니다.'
  return '지표 배열 순서 의존성 등 수학적 성질 때문에 비교·시각화 목적으로만 씁니다.'
}

export function methodFamilyLabel(family: MethodFamily): string {
  const labels: Record<MethodFamily, string> = {
    mds_selection: '대표지표 선발',
    scoring: '지표 점수화',
    weighting: '가중치',
    integration: '지수 통합',
    comparison_diagnostic: '비교 진단',
    validation: '검증',
  }
  return labels[family]
}

export function dispositionLabel(disposition: IndicatorDisposition): string {
  if (disposition === 'analysis_candidate') return '분석 후보'
  if (disposition === 'excluded_redundancy') return '중복 제외'
  if (disposition === 'excluded_by_study_design') return '설계 제외'
  return '맥락 변수'
}

export function dispositionTone(disposition: IndicatorDisposition): BadgeTone {
  if (disposition === 'analysis_candidate') return 'navy'
  if (disposition === 'excluded_redundancy') return 'amber'
  return 'neutral'
}

export function referenceDomainLabel(domain: ReferenceDomain): string {
  if (domain === 'physical') return '물리성'
  if (domain === 'chemical') return '화학성'
  if (domain === 'biological') return '생물성'
  return '토성(맥락)'
}

export function evaluationGateStatusLabel(status: EvaluationGateStatus): string {
  if (status === 'PASS') return '통과'
  if (status === 'CONDITIONAL') return '조건부'
  return '확정 전'
}

export function evaluationGateStatusTone(status: EvaluationGateStatus): BadgeTone {
  if (status === 'PASS') return 'green'
  if (status === 'CONDITIONAL') return 'amber'
  return 'neutral'
}

export function directionLabel(direction: ScoreDirection): string {
  if (direction === 'more_is_better') return '상향형'
  if (direction === 'less_is_better') return '하향형'
  if (direction === 'optimum_range') return '최적범위형'
  return '방향 미정'
}

export function directionTone(direction: ScoreDirection): BadgeTone {
  return direction === 'undetermined' ? 'neutral' : 'navy'
}

export function referenceBasisLabel(basis: ReferenceBasis): string {
  if (basis === 'rda_naas_standard') return 'RDA·NAAS 표준'
  if (basis === 'smaf') return 'SMAF'
  if (basis === 'literature') return '문헌'
  return '미확정'
}

export function formatReferenceRange(candidate: IndicatorScoringCandidate): string {
  const { referenceLow, referenceHigh, unit } = candidate
  const suffix = unit ? ` ${unit}` : ''
  if (referenceLow === null && referenceHigh === null) return '기준값 미확정'
  if (referenceLow === null) return `≤ ${referenceHigh}${suffix}`
  if (referenceHigh === null) return `≥ ${referenceLow}${suffix}`
  return `${referenceLow}–${referenceHigh}${suffix}`
}
