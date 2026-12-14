// 내 포장 진단(논문 리뷰 3단계 a) — 사용자가 입력한 지표값을, 현재 작업 중 평가체계
// (포함 지표·점수함수·기준·가중·통합식) 그대로 0–100 점수로 바꿔 제약요인을 지목한다.
//
// 새 임계값·점수식을 만들지 않는다. 점수화는 shi-recompute의 scoreValue/computeShi를 그대로
// 재사용하므로, ③/④에서 평가체계를 바꾸면 진단도 같은 규칙으로 다시 계산된다. 결측 입력은
// 허용하고, 입력이 있는 선택 지표만으로 재가중해 "부분 진단"으로 표시한다. 백분위는 같은
// 방법으로 계산한 기준분포(코호트 SHI) 안에서의 위치이며, 외부 타당화·수량 예측이 아니다.

import type { TextureRecord } from './soil-texture'
import { CASH_DEFAULT, cashScore } from './cash-preset'
import { NIAS_WEIGHTS, weakScore } from './nias-preset'
import {
  computeShi,
  domainScore,
  effectiveCurve,
  effectiveDirection,
  hasUsableNrcsTexture,
  scoreValue,
  scoringSpec,
  gradeLabels,
  type BasisChoice,
  type CurveDirection,
  type IndicatorSpec,
  type ShiFields,
  type ShiSettings,
} from './shi-recompute'

// 방향 진단: 상향형은 낮으면 부족, 하향형은 높으면 과다, 최적범위형은 아래/위/범위안.
export type ConstraintDirection = 'low' | 'high' | 'in_range'

export interface IndicatorDiagnosis {
  key: string
  displayName: string
  domain: string
  direction: CurveDirection
  value: number // 입력 원값
  score: number // 0–100
  weak: boolean // 평가체계의 취약 기준(반올림 전 점수로 판정)
  rawPercentile: number // 해당 지표 원값의 기준 자료 내 중간 순위(점수와 별개)
  spec: IndicatorSpec // 사용한 기준(설정값)
  basis: BasisChoice
  directionDiagnosis: ConstraintDirection
}

export interface DomainScore {
  domain: string
  indicatorCount: number // 이 영역에서 진단에 쓴 지표 수(선택 ∩ 입력)
  // 영역 점수(0–100): 단순가법이면 영역 안 재정규화 가중 평균(내 SHI = Σ weight·mine), 그 밖에는 균등 평균(참고).
  // 이 영역에 쓴 지표가 없으면 null.
  mine: number | null
  reference: number | null // 같은 지표들의 기준분포(코호트) 평균 점수를 같은 방식·같은 가중으로 평균한 값
  weight: number | null // 이 영역 지표 가중치의 합(전체 1) — 단순가법에서 SHI 기여 비중
  decomposable: boolean // 단순가법이라 SHI가 영역 점수로 정확히 분해되는지
}

export interface FieldDiagnosis {
  shi: number // 입력값 기반 내 SHI (0–100)
  percentile: number // 기준분포 내 위치(같은 방법으로 계산) 0–100
  gradeLabel: string
  gradeRank: number
  gradeCuts: number[]
  referenceMean: number // 같은 부분집합으로 계산한 코호트 평균 SHI
  referenceN: number
  referenceIndices: number[] // 기준분포 SHI(같은 부분집합·같은 방법, 포장 순서) — 분포 그림용
  inputCount: number // 값을 입력한 지표 수(선택 여부 무관)
  selectedCount: number // 현재 평가체계의 선택 지표 수
  usedCount: number // 진단에 실제 쓴 지표 수(선택 ∩ 입력)
  ignoredInputCount: number // 입력했지만 선택 지표가 아니라 제외된 수
  partial: boolean // 선택 지표를 다 채우지 못한 부분 진단인지
  perIndicator: IndicatorDiagnosis[] // 진단에 쓴 지표별 상세
  constraints: IndicatorDiagnosis[] // 취약 기준에 드는 지표 중 점수 낮은 순 상위 3개
  referenceIndicators: IndicatorDiagnosis[] // 그 밖의 지표 중 점수 낮은 순 3개(관리 후보 없음)
  domains: DomainScore[] // 영역별 점수(물리성·화학성·생물성 순)
}

// 영역 표시 순서. 데이터에 다른 영역이 있으면 이 셋 뒤에 나온 순서대로 붙인다.
export const DOMAIN_ORDER = ['physical', 'chemical', 'biological']

function round(value: number, digits: number): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

// 기준분포 내 위치: 백분위 순위(중간 순위 정의) = (내 SHI보다 낮은 수 + 같은 수의 ½) / N × 100
// (2026-11-13 연구자 결정, 교과서 정의). x에 대해 단조 비감소라 점수가 오르면 백분위도 내려가지 않는다.
// 외부 타당화가 아닌 "코호트 내 상대 위치"다.
export function percentileWithin(reference: number[], value: number): number {
  if (reference.length === 0 || !Number.isFinite(value)) return NaN
  let below = 0
  let equal = 0
  for (const v of reference) {
    if (v < value) below += 1
    else if (v === value) equal += 1
  }
  return ((below + equal / 2) / reference.length) * 100
}

// 방향 진단은 방향·값·기준만으로 결정된다(새 임계값 없음).
export function diagnoseDirection(direction: CurveDirection, value: number, spec: IndicatorSpec): ConstraintDirection {
  if (direction === 'more') return 'low' // 상향형: 만점 미만이면 값이 낮은 것
  if (direction === 'less') return 'high' // 하향형: 만점 미만이면 값이 높은 것
  if (value < spec.optLow) return 'low'
  if (value > spec.optHigh) return 'high'
  return 'in_range'
}

/**
 * 입력값(지표 정렬, 결측은 null)을 현재 평가체계로 진단한다. 입력이 하나도 없으면 null.
 * 입력은 있으나 선택 지표와 겹치지 않으면(진단에 쓸 지표 0개) null.
 * PCA 가중치처럼 부분집합에서 가중합이 0이 되는 퇴화 조합은 computeShi가 그대로 throw한다.
 */
export function diagnoseField(
  data: ShiFields,
  settings: ShiSettings,
  values: (number | null)[],
  texture: TextureRecord | null = null,
): FieldDiagnosis | null {
  const hasInput = data.indicators.map((_, i) => {
    const v = values[i]
    return v != null && Number.isFinite(v)
  })
  const inputCount = hasInput.filter(Boolean).length
  if (inputCount === 0) return null

  const selectedCount = settings.included.filter(Boolean).length
  const usedIncluded = settings.included.map((on, i) => on && hasInput[i])
  const usedCount = usedIncluded.filter(Boolean).length
  if (usedCount === 0) return null

  // 입력한 선택 지표만으로 재가중 — 같은 곡선·가중·통합식을 부분집합에 다시 적용한다.
  const restricted: ShiSettings = { ...settings, included: usedIncluded }

  // 기준분포: 같은 부분집합·같은 방법으로 계산한 코호트 SHI 분포.
  const cohort = computeShi(data, restricted)

  // 내 SHI: 같은 엔진을 한 줄짜리 원값 행렬에 돌려 통합·가중·곡선이 정확히 일치하게 한다.
  // 가중치는 기준분포에서 구한 값을 그대로 쓴다 — 엔트로피·CRITIC을 한 줄로 다시 구하면 균등이 된다.
  const row = data.indicators.map((_, i) => (hasInput[i] ? (values[i] as number) : Number.NaN))
  const fieldData: ShiFields = { ...data, rawValues: [row], regions: ['입력'], textures: [texture] }
  const field = computeShi(fieldData, restricted, { weights: cohort.weights })
  // 표시값도 반올림 전 지수에서 한 번만 반올림한다(overall.mean은 이미 소수 둘째 자리라 두 번 반올림하면 42.3499 → 42.4).
  const shi = field.indices[0]

  // Compare like precision: overall.mean is rounded for display, but cohort.indices
  // retains the raw SHI. Using the rounded mean breaks self ties and nearby ranks.
  const percentile = percentileWithin(cohort.indices, field.indices[0])
  const gradeRank = Math.max(0, field.grades.findIndex((g) => g.count > 0))

  const curves = data.indicators.map((_, i) => effectiveCurve(settings, i))
  const perIndicator: IndicatorDiagnosis[] = []
  const rawScore = new Map<number, number>() // 지표 index → 반올림 전 점수(0–100), 영역 평균용
  data.indicators.forEach((ind, i) => {
    if (!usedIncluded[i]) return
    const value = values[i] as number
    const spec = (settings.preset === 'nias-v1' || settings.preset === 'nias-absolute') && ind.key === 'bulk_density' && !(settings.niasChoices?.texture === 'nrcs' && hasUsableNrcsTexture(texture))
      ? settings.specs[i] : scoringSpec(ind, settings.basis[i], settings.specs[i], ind.key === 'bulk_density' ? texture : undefined)
    const curve = (settings.preset === 'nias-v1' || settings.preset === 'nias-absolute') && ind.key === 'bulk_density' && settings.niasChoices?.texture === 'nrcs' && hasUsableNrcsTexture(texture) ? 'linear' : curves[i]
    // CASH v2: computeShi와 같은 고정 분포 모수·문헌 선형 점수(포장 토성군 반영)를 쓴다.
    const score01 = settings.preset === 'cash-v2' && ind.key in NIAS_WEIGHTS
      ? cashScore(ind, value, settings.cashChoices ?? CASH_DEFAULT, texture)
      : scoreValue(value, effectiveDirection(ind, settings), spec, curve, settings.aiccFits?.[i])
    rawScore.set(i, score01 * 100)
    perIndicator.push({
      key: ind.key,
      displayName: ind.displayName,
      domain: ind.domain,
      direction: effectiveDirection(ind, settings),
      value,
      score: round(score01 * 100, 1),
      weak: settings.preset === 'nias-v1' || settings.preset === 'nias-absolute'
        ? weakScore(score01 * 100, settings.niasChoices) : score01 * 100 < (settings.preset === 'cash-v2' ? 40 : settings.gradeCuts[1]),
      rawPercentile: percentileWithin(data.rawValues.map((row) => row[i]).filter(Number.isFinite), value),
      spec,
      basis: settings.preset !== 'cash-v2' && ind.key === 'bulk_density' && ind.textureGroups && (!texture || (texture.texture === 'clay' && texture.clay === null)) ? 'cohort' : settings.basis[i],
      directionDiagnosis: diagnoseDirection(effectiveDirection(ind, settings), value, spec),
    })
  })

  // 취약은 평가체계의 기존 기준으로만 판정한다. 그 밖의 낮은 점수는 참고 목록으로 분리한다.
  const byScore = (a: IndicatorDiagnosis, b: IndicatorDiagnosis) => a.score - b.score || a.key.localeCompare(b.key)
  const constraints = perIndicator.filter((d) => d.weak).sort(byScore).slice(0, 3)
  const referenceIndicators = perIndicator.filter((d) => !d.weak).sort(byScore).slice(0, 3)

  // 영역별 점수: 진단에 쓴 지표만, 영역 안에서 균등 평균. 기준분포 쪽은 같은 지표의 코호트 평균
  // 점수(computeShi가 같은 곡선·기준으로 낸 meanScore)를 같은 방식으로 평균한다 — 새 기준·가중 없음.
  const domainKeys = [
    ...DOMAIN_ORDER.filter((d) => data.indicators.some((ind) => ind.domain === d)),
    ...[...new Set(data.indicators.map((ind) => ind.domain))].filter((d) => !DOMAIN_ORDER.includes(d)),
  ]
  // 가중치는 기준분포에서 구한 값(cohort.weights, 진단에 쓴 지표 순서)을 그대로 쓴다.
  const usedIdx = data.indicators.flatMap((_, i) => (usedIncluded[i] ? [i] : []))
  const weightOf = new Map(usedIdx.map((i, k) => [i, cohort.weights[k]]))
  const decomposable = settings.integration === 'additive'
  const mineItems = usedIdx.map((i) => ({ domain: data.indicators[i].domain, score: rawScore.get(i) as number, weight: weightOf.get(i) ?? 0 }))
  const refItems = usedIdx.map((i) => ({ domain: data.indicators[i].domain, score: cohort.indicators[i].meanScore * 100, weight: weightOf.get(i) ?? 0 }))
  const domains: DomainScore[] = domainKeys.map((domain) => {
    const idx = usedIdx.filter((i) => data.indicators[i].domain === domain)
    if (idx.length === 0) return { domain, indicatorCount: 0, mine: null, reference: null, weight: null, decomposable }
    const mine = domainScore(mineItems, domain, settings.integration)
    const ref = domainScore(refItems, domain, settings.integration)
    return {
      domain,
      indicatorCount: idx.length,
      mine: mine.score === null ? null : round(mine.score, 1),
      reference: ref.score === null ? null : round(ref.score, 1),
      weight: mine.weight,
      decomposable,
    }
  })

  return {
    shi: round(shi, 1),
    percentile: round(percentile, 1),
    gradeLabel: gradeLabels(settings)[gradeRank] ?? '',
    gradeRank,
    gradeCuts: cohort.gradeCuts,
    referenceMean: cohort.overall.mean,
    referenceN: cohort.overall.n,
    referenceIndices: cohort.indices,
    inputCount,
    selectedCount,
    usedCount,
    ignoredInputCount: inputCount - usedCount,
    partial: usedCount < selectedCount,
    perIndicator,
    constraints,
    referenceIndicators,
    domains,
  }
}

// 관측 기준분포의 지표별 중앙값 — 기준분포와 같은 원값 행렬에서 직접 읽는다(새 값 생성 아님).
// "예시값 채우기"가 이 값으로 입력칸을 채워 50백분위 지점에서 얼마나 벗어났는지 보게 한다.
export function cohortMedians(data: ShiFields): number[] {
  return data.indicators.map((_, i) => {
    const column = data.rawValues.map((row) => row[i]).filter((v) => Number.isFinite(v))
    if (column.length === 0) return Number.NaN
    column.sort((a, b) => a - b)
    const mid = (column.length - 1) / 2
    const lo = Math.floor(mid)
    const hi = Math.ceil(mid)
    return (column[lo] + column[hi]) / 2
  })
}
