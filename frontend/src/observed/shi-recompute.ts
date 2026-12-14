// Client-side SHI recompute for the interactive evaluation tool. Given the de-identified
// per-field RAW measurement matrix (`/shi-fields-v0.1.json`), it scores every indicator
// with the current curve/thresholds, then recomputes the index, grades, and aggregates for
// any method choice (indicator set, per-indicator thresholds, weighting, integration, grade
// cuts). The math mirrors the analysis-engine primitives so the default method reproduces
// the published provisional SHI.

import { runPca } from './mds-analysis'
import { NIAS_WEIGHTS, type NiasChoices } from './nias-preset'
import { CASH_DEFAULT, cashScore, type CashChoices } from './cash-preset'
import { describeFit, scoreWithArm, scoreWithFit, type PerIndicatorFit } from './curve-fitting'
import { indicatorDisplayName } from './indicator-names'
import { bulkDensitySpec, groupedBulkDensityReferences, normalizeTexture, textureGroup, type BulkGroupReference, type TextureGroup, type TextureRecord } from './soil-texture'

export type CurveDirection = 'more' | 'less' | 'optimum'
export type BasisChoice = 'literature' | 'cohort'

export interface IndicatorSpec {
  lower: number
  upper: number
  optLow: number
  optHigh: number
  steps?: number[] // 20, 40, 60, 80, 100 point thresholds
  stepRanges?: Record<number, [number, number][]> // optimum-range intervals by score
  /**
   * 관측 분포 기준일 때만 붙는 분포 모수(저장하지 않고 점수 계산 때 scoringSpec이 붙인다).
   * 비선형 x₀ = 중앙값, CND μ·σ = 평균·표준편차 — 방법 논문 ③ 정의(2026-11-13 연구자 결정).
   * 없으면(문헌 기준) 상향·하향은 만점 기준 평탄 규칙(scoreLiteraturePlateau), 그 밖은 기준값 구간의 가운데·폭/4.
   */
  center?: ScoringCenter
  /**
   * 문헌 기준 상향·하향 지표 표시(저장하지 않고 scoringSpec이 붙인다). 붙으면 비선형·CND·AICc도
   * 만점 기준(상향 upper, 하향 lower)을 넘는 값은 만점으로 두고, 모자란 쪽만 감쇠한다(선형과 같은 만점 규칙).
   */
  literature?: boolean
}

export interface ScoringCenter {
  median: number
  mean: number
  sd: number
}

export interface EvidenceRef {
  authors: string | null
  year: number | null
  title: string | null
  venue: string | null
  doi: string | null
  url: string | null
  verification: string | null
}

export interface FieldIndicator {
  key: string
  displayName: string
  domain: string
  direction: CurveDirection
  defaultBasis: BasisChoice
  cohortSpec: IndicatorSpec
  literatureSpec: IndicatorSpec | null
  literatureNote: string | null
  evidence: EvidenceRef[]
  cohortMin: number
  cohortMax: number
  cohortP5: number
  cohortP95: number
  /** 기준 자료(완전사례) 분포 모수 — 관측 분포 기준 비선형·CND 점수의 중심(scoringSpec). */
  cohortMedian?: number
  cohortMean?: number
  cohortSd?: number
  /** 용적밀도는 포장 토성에 따라 행마다 기준을 바꾼다. */
  textureGroups?: Record<TextureGroup, BulkGroupReference>
}

/** 한 지표 열의 중앙값·평균·표본표준편차(n−1). */
export function distributionCenter(values: readonly number[]): ScoringCenter {
  const clean = values.filter(Number.isFinite)
  const n = clean.length
  if (n === 0) return { median: NaN, mean: NaN, sd: NaN }
  const sorted = [...clean].sort((a, b) => a - b)
  const median = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2
  const mean = clean.reduce((sum, v) => sum + v, 0) / n
  const sd = n > 1 ? Math.sqrt(clean.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (n - 1)) : 0
  return { median, mean, sd }
}

/**
 * 문헌 기준의 상향·하향 지표인가 — 이때 만점 기준(상향 upper·하향 lower)은 문헌값이라 어떤 점수 함수에서도
 * 만점이어야 한다. 최적범위형은 원래 평탄부로 처리하므로 해당하지 않는다.
 */
export function usesLiteratureThreshold(indicator: Pick<FieldIndicator, 'direction' | 'literatureSpec'>, basis: BasisChoice | undefined): boolean {
  return basis === 'literature' && indicator.direction !== 'optimum' && indicator.literatureSpec !== null && indicator.literatureSpec !== undefined
}

/**
 * 점수 계산에 쓰는 기준값: 관측 분포 기준이면 그 지표의 분포 모수를 붙인다. 저장된 설정(specs)에는 넣지 않으므로
 * 예전 저장본도 다시 열면 같은 정의로 계산된다. 한 포장 진단처럼 rawValues가 한 줄이어도 지표의 기준 분포 값을 쓴다.
 */
export function hasUsableNrcsTexture(texture: TextureRecord | null | undefined): texture is TextureRecord {
  return Boolean(texture && !(texture.texture === 'clay' && texture.clay === null))
}

export function scoringSpec(indicator: FieldIndicator, basis: BasisChoice | undefined, spec: IndicatorSpec, texture?: TextureRecord | null): IndicatorSpec {
  if (indicator.key === 'bulk_density' && indicator.textureGroups) {
    // 토성을 모르는 입력은 전체 관측분포로 대체한다. 점토 함량이 없는 식토는
    // 세부 NRCS 경계를 구분할 수 없어 역시 전체 분포로 대체한다.
    if (!texture || (texture.texture === 'clay' && texture.clay === null)) {
      const { center: _center, literature: _literature, ...plain } = indicator.cohortSpec
      return { ...plain, center: { median: indicator.cohortMedian!, mean: indicator.cohortMean!, sd: indicator.cohortSd! } }
    }
    if (basis === 'literature') return { ...bulkDensitySpec(texture.texture, texture.clay), literature: true }
    const group = indicator.textureGroups[textureGroup(texture.texture)]
    return { ...group.spec, center: { median: group.median, mean: group.mean, sd: group.sd } }
  }
  if (basis !== 'cohort') {
    const { center: _center, literature: _literature, ...plain } = spec
    return usesLiteratureThreshold(indicator, basis) ? { ...plain, literature: true } : plain
  }
  const { cohortMedian: median, cohortMean: mean, cohortSd: sd } = indicator
  if (median === undefined || mean === undefined || sd === undefined) return spec
  return { ...spec, center: { median, mean, sd } }
}

export interface ShiFields {
  fields: number
  regionsCount: number
  indicators: FieldIndicator[]
  weightingSchemes: Record<string, number[]>
  gradeCutsDefault: number[]
  regions: string[]
  rawValues: number[][]
  /** 선택적 토성 맥락(측정 지표/PCA 입력 아님), rawValues 행 순서. */
  textures?: (TextureRecord | null)[]
  referenceMean: number
  methodNote: string
  contentSha256: string
  sourceSha256: string
  // 관측 기준분포 버전 — 관측 기준 점수화가 고정된 코호트 분포의 판본.
  // 구버전 아티팩트에는 없으므로 null 허용.
  referenceVersion: string | null
}

export type WeightingKey = 'fixed' | 'equal' | 'domain_balanced' | 'commonality' | 'variance_ratio' | 'repca' | 'entropy' | 'critic'
export type PcaWeightingKey = 'commonality' | 'variance_ratio'
/**
 * 자료만으로 계산하는 객관 가중 — 고른 지표가 바뀌면 다시 계산된다.
 * 엔트로피·CRITIC은 지표 점수 행렬에서, PCA 가중은 고른 지표의 측정값에서 구한다.
 */
export type ObjectiveWeightingKey = 'entropy' | 'critic' | 'repca'
export function isObjectiveWeighting(weighting: WeightingKey): weighting is ObjectiveWeightingKey {
  return weighting === 'entropy' || weighting === 'critic' || weighting === 'repca'
}
export type WeightOverrideMap = Partial<Record<PcaWeightingKey, number[]>>
export type IntegrationKey = 'additive' | 'nemerow' | 'area'

export interface ShiSettings {
  included: boolean[]
  weighting: WeightingKey
  integration: IntegrationKey
  gradeCuts: number[] // four internal cuts, strictly increasing within (0, 100)
  basis: BasisChoice[] // per-indicator basis (literature vs observed-cohort), aligned to indicators
  specs: IndicatorSpec[] // per-indicator adjustable thresholds, aligned to indicators
  curve?: CurveFamily // scoring function family (default 'linear')
  aiccFits?: (PerIndicatorFit | null)[] // per-indicator best-fit CDF, used when the curve is 'aicc'
  curveOverrides?: (CurveFamily | null)[] // per-indicator curve override; null follows `curve`
  weightOverrides?: WeightOverrideMap // exact PCA-selection sources, aligned to all SHI indicators
  weightingSemanticsVersion?: 'selected-set-v2'
  preset?: 'nias-v1' | 'cash-v2' | 'nias-absolute'
  niasChoices?: NiasChoices
  cashChoices?: CashChoices
  previousSettings?: ShiSettings
}

// The curve actually used for one indicator: its card-level override, else the global family.
export function effectiveCurve(settings: ShiSettings, index: number): CurveFamily {
  return settings.curveOverrides?.[index] ?? settings.curve ?? 'linear'
}
export function effectiveDirection(indicator: FieldIndicator, settings: ShiSettings): CurveDirection {
  return (settings.preset === 'nias-v1' || settings.preset === 'nias-absolute') && indicator.key === 'exchangeable_k' && settings.niasChoices?.potassium !== 'optimum'
    ? 'more' : indicator.direction
}

export function basisLabel(basis: BasisChoice): string {
  return basis === 'literature' ? '문헌 기준' : '관측 분포 기준'
}

export function specForBasis(indicator: FieldIndicator, basis: BasisChoice): IndicatorSpec {
  if (basis === 'literature' && indicator.literatureSpec) return { ...indicator.literatureSpec }
  return { ...indicator.cohortSpec }
}

export interface ShiStats {
  n: number
  mean: number
  median: number
  p25: number
  p75: number
  min: number
  max: number
}

export interface RegionResult {
  region: string
  n: number
  mean: number // 화면 표시용(소수 첫째 자리 반올림)
  meanExact: number // 반올림 전 — 민감도 SI 계산용(11-13)
}

export interface IndicatorResult {
  key: string
  displayName: string
  domain: string
  direction: CurveDirection
  included: boolean
  meanScore: number
}

export interface ShiResult {
  overall: ShiStats
  grades: { label: string; count: number; lower: number; upper: number }[]
  regional: RegionResult[]
  indicators: IndicatorResult[]
  includedCount: number
  gradeCuts: number[]
  indices: number[] // per-field SHI (0-100), field-aligned — used for R² vs TDS
  /** 고른 지표 순서의 정규화 가중치(합 1). 통합이 단순가법이 아니면 참고값. */
  weights: number[]
}

export const GRADE_LABELS = ['매우 낮음', '낮음', '보통', '높음', '매우 높음'] as const
export const NIAS_GRADE_LABELS = ['불량', '미흡', '보통', '양호', '매우 양호'] as const
export function gradeLabels(settings?: ShiSettings): readonly string[] {
  if (settings?.preset === 'cash-v2') return settings.cashChoices?.grades === 'site' ? GRADE_LABELS : NIAS_GRADE_LABELS
  return (settings?.preset === 'nias-v1' || settings?.preset === 'nias-absolute') && settings.niasChoices?.grades !== 'site' ? NIAS_GRADE_LABELS : GRADE_LABELS
}
export const DEFAULT_GRADE_CUTS = [20, 40, 60, 80]

function clip01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

// 점수 함수 계열(논문 ③): 선형 / 비선형(Yuan 시그모이드) / CND(누적정규분포) / AICc 자동선발(지표별 최적 CDF).
export type CurveFamily = 'step' | 'linear' | 'nonlinear' | 'cnd' | 'aicc'

// 표준정규 누적분포 Φ (Abramowitz–Stegun 26.2.17, |오차| < 7.5e-8). 분석 엔진 scoring.normal_cdf와 연산 순서가 같다.
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z))
  const d = 0.3989422804014327 * Math.exp(-0.5 * z * z)
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))))
  return z >= 0 ? 1 - p : p
}

function scoreLinear(value: number, direction: CurveDirection, spec: IndicatorSpec): number {
  const { lower, upper, optLow, optHigh } = spec
  if (direction === 'more') {
    if (lower >= upper) return value >= upper ? 1 : 0
    return clip01((value - lower) / (upper - lower))
  }
  if (direction === 'less') {
    if (lower >= upper) return value <= lower ? 1 : 0
    return clip01((upper - value) / (upper - lower))
  }
  if (value <= lower || value >= upper) return 0
  if (value >= optLow && value <= optHigh) return 1
  if (value < optLow) return optLow <= lower ? 1 : clip01((value - lower) / (optLow - lower))
  return optHigh >= upper ? 1 : clip01((upper - value) / (upper - optHigh))
}

// 최적범위형 공통(비선형·CND·AICc 대체): 구간 [optLow, optHigh]는 전부 만점(1)으로 평탄 처리,
// 바깥은 가까운 경계로부터의 거리 d에 대한 가우시안 감쇠 exp(−½·(d/w)²). w는 그 측 완충폭
// (lower~optLow 또는 optHigh~upper)의 절반 — 완충 경계에서 약 exp(−2)≈0.14. 완충폭이 0인
// 쪽은 선형 사다리꼴과 같은 규칙으로 만점을 유지한다. 평탄부 경계에서 미분 0이라 연속·매끄럽다.
function scoreOptimumPlateau(value: number, spec: IndicatorSpec): number {
  const { lower, upper, optLow, optHigh } = spec
  if (value >= optLow && value <= optHigh) return 1
  const side = value < optLow ? optLow - lower : upper - optHigh
  if (side <= 0) return 1
  const d = value < optLow ? optLow - value : value - optHigh
  const w = Math.max(side / 2, 1e-9)
  return clip01(Math.exp(-0.5 * (d / w) ** 2))
}

// 문헌 기준 상향·하향(비선형·CND·AICc): 만점 기준 T를 넘으면 만점, 모자란 쪽은 T로부터의 거리 d에 대한
// 가우시안 감쇠 exp(−½·(d/w)²), w = |T − 0점 기준|/2 — 최적범위형 평탄부(scoreOptimumPlateau)와 같은 규칙이라
// 0점 기준(코호트 p5·p95)에서 약 exp(−2)≈0.14. 선형은 지금처럼 T에서 만점·0점 기준에서 0점인 직선이다.
// 2026-11-17 연구자 결정: '유기물 20 이상 만점'이 함수에 따라 67점(비선형)·15점(AICc)이 되던 문제.
function literatureThreshold(direction: CurveDirection, spec: IndicatorSpec): { full: number; zero: number } {
  return direction === 'more' ? { full: spec.upper, zero: spec.lower } : { full: spec.lower, zero: spec.upper }
}
function scoreLiteraturePlateau(value: number, direction: CurveDirection, spec: IndicatorSpec): number {
  const { full, zero } = literatureThreshold(direction, spec)
  const d = direction === 'more' ? full - value : value - full
  if (d <= 0) return 1
  const side = Math.abs(full - zero)
  if (side <= 0) return 0
  const w = side / 2
  return clip01(Math.exp(-0.5 * (d / w) ** 2))
}
function literaturePlateauFormula(direction: CurveDirection, spec: IndicatorSpec): string {
  const { full, zero } = literatureThreshold(direction, spec)
  const w = fmtNum(Math.abs(full - zero) / 2)
  const T = fmtNum(full)
  return direction === 'more'
    ? `s = 1 (x ≥ ${T});  x < ${T}: exp( −½·((${T} − x)/${w})² )`
    : `s = 1 (x ≤ ${T});  x > ${T}: exp( −½·((x − ${T})/${w})² )`
}

// 비선형: Yuan 시그모이드 S = 1/(1+(x/x₀)^∓2.5). x₀(변곡점) = 관측 분포 기준이면 기준 자료의 중앙값(논문 ③),
// 문헌 기준이면 기준값 구간의 가운데. 최적범위형은 만점 평탄부 + 가우시안 감쇠(scoreOptimumPlateau).
function nonlinearX0(spec: IndicatorSpec): number {
  const median = spec.center?.median
  return median !== undefined && Number.isFinite(median) ? median : (spec.lower + spec.upper) / 2
}
function cndParams(spec: IndicatorSpec): { mu: number; sigma: number } {
  const c = spec.center
  if (c && Number.isFinite(c.mean) && Number.isFinite(c.sd) && c.sd > 0) return { mu: c.mean, sigma: c.sd }
  return { mu: (spec.lower + spec.upper) / 2, sigma: Math.max((spec.upper - spec.lower) / 4, 1e-9) }
}
function scoreNonlinear(value: number, direction: CurveDirection, spec: IndicatorSpec): number {
  if (direction === 'optimum') return scoreOptimumPlateau(value, spec)
  const x0 = nonlinearX0(spec)
  if (x0 <= 0 || value <= 0) return scoreLinear(value, direction, spec) // 양수 아닌 값은 선형 대체
  const b = direction === 'more' ? -2.5 : 2.5
  return clip01(1 / (1 + Math.pow(value / x0, b)))
}

// CND: S = Φ((x−μ)/σ). μ·σ = 관측 분포 기준이면 기준 자료의 평균·표준편차(논문 ③ '분포 모수'),
// 문헌 기준이면 기준값 구간의 가운데·폭/4(≈±2σ). 최적범위형은 만점 평탄부 + 가우시안 감쇠(scoreOptimumPlateau).
function scoreCnd(value: number, direction: CurveDirection, spec: IndicatorSpec): number {
  if (direction === 'optimum') return scoreOptimumPlateau(value, spec)
  const { mu, sigma } = cndParams(spec)
  const phi = normalCdf((value - mu) / sigma)
  return clip01(direction === 'less' ? 1 - phi : phi)
}

// AICc 자동선발: 상향·하향은 지표별 최적 CDF로 점수화(상향=CDF, 하향=1−CDF). 최적범위형은
// 측별 선발 — 평탄부는 만점, 바깥 각 측은 경계거리 d에 적합된 그 측의 CDF H로
// (1−H(d))/(1−H(0)) 점수화하므로 아래·위가 서로 다른 함수일 수 있다. 측 적합이 없으면
// (표본 부족, 측별 선발 이전 저장본, 적합 실패) 그 측만 가우시안 감쇠로 대체한다.
function scoreAicc(value: number, direction: CurveDirection, spec: IndicatorSpec, fit: PerIndicatorFit | null | undefined): number {
  if (direction === 'optimum') {
    if (value >= spec.optLow && value <= spec.optHigh) return 1
    const below = value < spec.optLow
    const arm = below ? fit?.arms?.below : fit?.arms?.above
    const d = below ? spec.optLow - value : value - spec.optHigh
    const s = scoreWithArm(arm, d)
    return s === null ? scoreOptimumPlateau(value, spec) : s
  }
  const f = scoreWithFit(fit, value)
  if (f === null) return scoreCnd(value, direction, spec)
  return clip01(direction === 'less' ? 1 - f : f)
}

/** Step bands are inclusive; shared optimum boundaries receive the highest score. */
export function stepScore(value: number, direction: CurveDirection, spec: IndicatorSpec): number {
  if (!Number.isFinite(value)) return 0
  if (direction === 'optimum') {
    let score = 0
    for (const [points, ranges] of Object.entries(spec.stepRanges ?? {})) {
      if (ranges.some(([low, high]) => value >= low && value <= high)) score = Math.max(score, Number(points))
    }
    return score / 100
  }
  let score = 0
  spec.steps?.forEach((bound, index) => {
    if (direction === 'more' ? value >= bound : value <= bound) score = (index + 1) / 5
  })
  return score
}

export function stepBand(value: number, direction: CurveDirection, spec: IndicatorSpec): string {
  const score = stepScore(value, direction, spec) * 100
  if (!score) return '기준 범위 밖 → 0점'
  if (direction === 'optimum') {
    const ranges = spec.stepRanges?.[score] ?? []
    const interval = ranges.find(([low, high]) => value >= low && value <= high)
    return `${interval?.[0]}–${interval?.[1]} → ${score}점`
  }
  const threshold = spec.steps?.[score / 20 - 1]
  return `${direction === 'more' ? '≥' : '≤'}${threshold} → ${score}점`
}

// Port of soil_mds.evaluation.scoring, extended with nonlinear/CND families (논문 ③).
// For 'aicc', pass the indicator's fitted CDF handle; without it the score falls back to CND.
export function scoreValue(
  value: number,
  direction: CurveDirection,
  spec: IndicatorSpec,
  curve: CurveFamily = 'linear',
  fit?: PerIndicatorFit | null,
): number {
  if (curve === 'step') return stepScore(value, direction, spec)
  if (spec.literature && direction !== 'optimum' && curve !== 'linear') return scoreLiteraturePlateau(value, direction, spec)
  if (curve === 'nonlinear') return scoreNonlinear(value, direction, spec)
  if (curve === 'cnd') return scoreCnd(value, direction, spec)
  if (curve === 'aicc') return scoreAicc(value, direction, spec, fit)
  return scoreLinear(value, direction, spec)
}

const DIR_KO: Record<CurveDirection, string> = { more: '상향', less: '하향', optimum: '최적범위' }

export function curveName(direction: CurveDirection, curve: CurveFamily = 'linear', fit?: PerIndicatorFit | null, literature = false): string {
  if (curve === 'step') return `${DIR_KO[direction]} 계단형`
  if (literature && direction !== 'optimum' && curve !== 'linear') {
    return `${DIR_KO[direction]} 문헌 만점 평탄${curve === 'aicc' ? ' (AICc 적합 안 씀)' : ''}`
  }
  if (curve === 'aicc') {
    if (direction === 'optimum') {
      const below = describeFit(fit?.arms?.below)
      const above = describeFit(fit?.arms?.above)
      if (below || above) {
        return `최적범위 AICc 측별선발 · 아래 ${below?.label ?? '가우시안 대체'} / 위 ${above?.label ?? '가우시안 대체'}`
      }
      return `최적범위 AICc 자동선발 · 가우시안 대체`
    }
    const desc = describeFit(fit)
    return `${DIR_KO[direction]} AICc 자동선발${desc ? ` · ${desc.label}` : ''}`
  }
  const fam = curve === 'nonlinear' ? '비선형 시그모이드' : curve === 'cnd' ? 'CND' : '선형'
  return `${DIR_KO[direction]} ${fam}`
}

function fmtNum(n: number): string {
  return String(Math.round(n * 1000) / 1000)
}

// 최적범위형 공통 함수식(비선형·CND·AICc 대체): 만점 평탄부 + 경계 거리 가우시안 감쇠.
function optimumFormula(spec: IndicatorSpec): string {
  const a = fmtNum(spec.optLow)
  const b = fmtNum(spec.optHigh)
  const wl = fmtNum(Math.max((spec.optLow - spec.lower) / 2, 0))
  const wr = fmtNum(Math.max((spec.upper - spec.optHigh) / 2, 0))
  return `s = 1 (${a} ≤ x ≤ ${b});  바깥 exp( −½·(d/w)² ), w 좌 ${wl} · 우 ${wr}`
}

// Rewrite a fitted family formula so the variable reads as the boundary distance d
// (the arm fit's x IS the distance). Word-boundary guard keeps 'exp'/'clip' intact.
function armFormula(fit: PerIndicatorFit | null | undefined): string | null {
  const desc = describeFit(fit)
  if (!desc) return null
  return desc.formula.replace(/(^|[^A-Za-z])x(?![A-Za-z])/g, '$1d')
}

export function curveFormula(direction: CurveDirection, spec: IndicatorSpec, curve: CurveFamily = 'linear', fit?: PerIndicatorFit | null): string {
  const L = fmtNum(spec.lower)
  const U = fmtNum(spec.upper)
  if (curve === 'step') return direction === 'optimum'
    ? Object.entries(spec.stepRanges ?? {}).map(([points, ranges]) => `${ranges.map(([a, b]) => `${a}–${b}`).join(', ')} → ${points}점`).join('; ') + '; 범위 밖 0점 (공유 경계는 높은 점수)'
    : (spec.steps ?? []).map((bound, i) => `${direction === 'more' ? '≥' : '≤'}${bound} → ${(i + 1) * 20}점`).join('; ') + '; 범위 밖 0점'
  if (spec.literature && direction !== 'optimum' && curve !== 'linear') return literaturePlateauFormula(direction, spec)
  if (curve === 'aicc') {
    if (direction === 'optimum') {
      const below = armFormula(fit?.arms?.below)
      const above = armFormula(fit?.arms?.above)
      if (!below && !above) return `${optimumFormula(spec)}  (대체)`
      const a = fmtNum(spec.optLow)
      const b = fmtNum(spec.optHigh)
      const wl = fmtNum(Math.max((spec.optLow - spec.lower) / 2, 0))
      const wr = fmtNum(Math.max((spec.upper - spec.optHigh) / 2, 0))
      const side = (f: string | null, w: string) => (f ? `(1−H(d))/(1−H(0)), H = ${f}` : `exp(−½·(d/${w})²) (대체)`)
      return `s = 1 (${a} ≤ x ≤ ${b});  d = 경계거리 · 아래 s = ${side(below, wl)} · 위 s = ${side(above, wr)}`
    }
    const desc = describeFit(fit)
    if (!desc) {
      const { mu, sigma } = cndParams(spec)
      return `s = ${direction === 'less' ? '1 − ' : ''}Φ( (x − ${fmtNum(mu)}) / ${fmtNum(sigma)} )  (CND 대체)`
    }
    return `s = ${direction === 'less' ? '1 − ' : ''}${desc.formula}`
  }
  if (curve === 'nonlinear') {
    if (direction === 'optimum') return optimumFormula(spec)
    const x0 = fmtNum(nonlinearX0(spec))
    return `s = 1 / (1 + (x/${x0})^${direction === 'more' ? '−2.5' : '2.5'})${spec.center ? ', x₀ = 기준 자료 중앙값' : ''}`
  }
  if (curve === 'cnd') {
    if (direction === 'optimum') return optimumFormula(spec)
    const { mu, sigma } = cndParams(spec)
    return `s = ${direction === 'less' ? '1 − ' : ''}Φ( (x − ${fmtNum(mu)}) / ${fmtNum(sigma)} )${spec.center ? ', μ·σ = 기준 자료 평균·표준편차' : ''}`
  }
  if (direction === 'more') return `s = min(1, max(0, (x − ${L}) / (${U} − ${L})))`
  if (direction === 'less') return `s = min(1, max(0, (${U} − x) / (${U} − ${L})))`
  const a = fmtNum(spec.optLow)
  const b = fmtNum(spec.optHigh)
  return `s = 1 (${a} ≤ x ≤ ${b});  x < ${a}: max(0, (x − ${L})/(${a} − ${L}));  x > ${b}: max(0, (${U} − x)/(${U} − ${b}))`
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return NaN
  const idx = (sorted.length - 1) * p
  const lo = Math.floor(idx)
  const hi = Math.min(lo + 1, sorted.length - 1)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo)
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function statsOf(values: number[]): ShiStats {
  const ordered = [...values].sort((a, b) => a - b)
  const mean = ordered.reduce((sum, v) => sum + v, 0) / ordered.length
  return {
    n: ordered.length,
    mean: round(mean, 2),
    median: round(percentile(ordered, 0.5), 2),
    p25: round(percentile(ordered, 0.25), 2),
    p75: round(percentile(ordered, 0.75), 2),
    min: round(ordered[0], 2),
    max: round(ordered[ordered.length - 1], 2),
  }
}

export function sanitizeCuts(cuts: number[]): number[] {
  const clamped = cuts.map((c, i) => Math.min(99 - cuts.length + 1 + i, Math.max(1, Math.round(c))))
  for (let i = 1; i < clamped.length; i += 1) {
    if (clamped[i] <= clamped[i - 1]) clamped[i] = Math.min(99, clamped[i - 1] + 1)
  }
  return clamped
}

/** 지수 하나의 등급 이름(computeShi의 등급 집계와 같은 규칙). */
export function gradeLabelOf(value: number, cuts: number[], settings?: ShiSettings): string {
  return gradeLabels(settings)[gradeIndex(value, sanitizeCuts(cuts), settings)]
}

function gradeIndex(value: number, cuts: number[], settings?: ShiSettings): number {
  const v = Math.min(100, Math.max(0, value))
  for (let i = 0; i < cuts.length; i += 1) {
    // 농과원 프리셋: 계단 점수의 가중합이 경계값과 부동소수점 오차만큼 어긋나면 경계값으로 보고 위 등급에 넣는다(모든 경계 동일).
    if (v < cuts[i] && !((settings?.preset === 'nias-v1' || settings?.preset === 'nias-absolute') && cuts[i] - v < 1e-9)) return i
  }
  return cuts.length
}

export function defaultBasisChoices(data: ShiFields): BasisChoice[] {
  return data.indicators.map((ind) => ind.defaultBasis)
}

export function defaultSpecs(data: ShiFields): IndicatorSpec[] {
  return data.indicators.map((ind) => specForBasis(ind, ind.defaultBasis))
}

function fieldIndex(scores: number[], weights: number[], integration: IntegrationKey): number {
  if (integration === 'nemerow') {
    // 논문 SQIn = √((P̄² + Pmin²)/2) × (n−1)/n
    const n = scores.length
    const mean = scores.reduce((s, v) => s + v, 0) / n
    const worst = Math.min(...scores)
    const factor = n > 1 ? (n - 1) / n : 1
    return Math.sqrt((mean * mean + worst * worst) / 2) * factor * 100
  }
  if (integration === 'area') {
    // 레이더 면적법(논문 SHI-Area = ½·sin(2π/n)·ΣSᵢSᵢ₊₁)을 '모두 1점일 때 면적'으로 나눠 0–100으로 둔다.
    // 그대로 쓰면 이웃 지표 곱이라 배열 순서만 바꿔도 포장 지수가 중앙값 11점 바뀐다(11-13 점검). 순서에 기대지 않게
    // 가능한 모든 배열의 평균 면적을 쓴다: E[ΣSᵢSᵢ₊₁]/n = ((ΣS)² − ΣS²) / (n(n−1))  (2026-11-13 연구자 결정).
    const n = scores.length
    if (n < 2) return (scores[0] ?? 0) ** 2 * 100
    let sum = 0
    let squares = 0
    for (const s of scores) {
      sum += s
      squares += s * s
    }
    return ((sum * sum - squares) / (n * (n - 1))) * 100
  }
  let weighted = 0
  let total = 0
  for (let k = 0; k < scores.length; k += 1) {
    weighted += scores[k] * weights[k]
    total += weights[k]
  }
  return (weighted / total) * 100
}

/**
 * Returns weights aligned to the included-indicator order and normalized to one.
 * Domain balancing must be recalculated after indicator selection; slicing the full-candidate
 * vector would make a domain's share depend on how many of its indicators were retained.
 */
export function normalizedIncludedWeights(
  data: ShiFields,
  included: boolean[],
  weighting: WeightingKey,
  override?: number[],
): number[] {
  const indices = data.indicators.flatMap((_, index) => included[index] ? [index] : [])
  if (indices.length === 0) return []

  if (weighting === 'fixed') {
    const raw = indices.map((i) => NIAS_WEIGHTS[data.indicators[i].key] ?? 0)
    const total = raw.reduce((sum, value) => sum + value, 0)
    if (total <= 0) throw new Error('고정 가중치 지표가 없습니다.')
    return raw.map((value) => value / total)
  }
  if (weighting === 'domain_balanced') {
    const counts = new Map<string, number>()
    for (const index of indices) {
      const domain = data.indicators[index].domain
      counts.set(domain, (counts.get(domain) ?? 0) + 1)
    }
    const domainShare = 1 / counts.size
    return indices.map((index) => domainShare / (counts.get(data.indicators[index].domain) ?? 1))
  }

  if (weighting === 'commonality' || weighting === 'variance_ratio') {
    if (!override || override.length !== data.indicators.length) {
      throw new Error('PCA 가중치는 선발 정보의 가중치 보정값이 필요합니다.')
    }
    const raw = indices.map((index) => Math.max(0, override[index] ?? 0))
    const total = raw.reduce((sum, value) => sum + value, 0)
    if (!(total > 0)) throw new Error('PCA 가중치 합이 0보다 커야 합니다.')
    return raw.map((value) => value / total)
  }

  if (weighting === 'entropy' || weighting === 'critic' || weighting === 'repca') {
    throw new Error('엔트로피·CRITIC·PCA 가중은 자료로 계산합니다 — settingsIncludedWeights를 쓰세요.')
  }

  const scheme = data.weightingSchemes[weighting] ?? data.weightingSchemes.equal
  const raw = indices.map((index) => Math.max(0, scheme[index] ?? 0))
  const total = raw.reduce((sum, value) => sum + value, 0)
  if (total <= 0) return raw.map(() => 1 / raw.length)
  return raw.map((value) => value / total)
}

/**
 * 엔트로피 가중(Shannon) — 지표 점수 열마다 p_ij = s_ij/Σ_i s_ij, e_j = −Σ p ln p / ln n, w ∝ 1 − e_j.
 * 포장 사이 점수 차가 큰 지표가 큰 가중을 받는다. 열 합이 0이면 그 지표는 0, 모두 0이면 균등.
 */
export function entropyWeights(columns: readonly (readonly number[])[]): number[] {
  const m = columns.length
  if (m === 0) return []
  const divergence = columns.map((column) => {
    const n = column.length
    if (n < 2) return 0
    const total = column.reduce((sum, value) => sum + Math.max(0, value), 0)
    if (!(total > 0)) return 0
    let h = 0
    for (const value of column) {
      const p = Math.max(0, value) / total
      if (p > 0) h -= p * Math.log(p)
    }
    return Math.max(0, 1 - h / Math.log(n))
  })
  return normalizeOrEqual(divergence)
}

/**
 * CRITIC 가중(Diakoulaki 등 1995) — C_j = σ_j · Σ_k (1 − r_jk). 변이가 크고 다른 지표와 덜 겹치는 지표가
 * 큰 가중을 받는다. 변이가 없는 지표는 0(상관은 0으로 둠), 모두 0이면 균등.
 */
export function criticWeights(columns: readonly (readonly number[])[]): number[] {
  const m = columns.length
  if (m === 0) return []
  const stats = columns.map((column) => {
    const n = column.length
    const mean = column.reduce((sum, value) => sum + value, 0) / Math.max(1, n)
    const centered = column.map((value) => value - mean)
    const ss = centered.reduce((sum, value) => sum + value * value, 0)
    return { centered, ss, sd: n > 1 ? Math.sqrt(ss / (n - 1)) : 0 }
  })
  const info = stats.map((a, j) => {
    if (!(a.sd > 0)) return 0
    let conflict = 0
    for (let k = 0; k < m; k += 1) {
      if (k === j) continue
      const b = stats[k]
      let r = 0
      if (b.ss > 0) {
        let cross = 0
        for (let i = 0; i < a.centered.length; i += 1) cross += a.centered[i] * b.centered[i]
        r = Math.max(-1, Math.min(1, cross / Math.sqrt(a.ss * b.ss)))
      }
      conflict += 1 - r
    }
    return a.sd * conflict
  })
  return normalizeOrEqual(info)
}

function normalizeOrEqual(raw: number[]): number[] {
  const clean = raw.map((value) => (Number.isFinite(value) && value > 0 ? value : 0))
  const total = clean.reduce((sum, value) => sum + value, 0)
  return total > 0 ? clean.map((value) => value / total) : clean.map(() => 1 / clean.length)
}

/** 포장 × 지표 점수(0~1) — 지표별 기준·곡선을 그대로 쓴다. */
export function scoreMatrix(data: ShiFields, settings: ShiSettings): number[][] {
  if (settings.preset === 'cash-v2') {
    // CASH v2: 10개 지표는 고정 분포 모수·문헌 선형 점수(cash-preset), 나머지(미선택) 지표는 저장된 설정 그대로.
    const choices = settings.cashChoices ?? CASH_DEFAULT
    return data.rawValues.map((row, f) => data.indicators.map((ind, i) => ind.key in NIAS_WEIGHTS
      ? cashScore(ind, row[i], choices, data.textures?.[f])
      : scoreValue(row[i], ind.direction, scoringSpec(ind, settings.basis[i], settings.specs[i]), effectiveCurve(settings, i), settings.aiccFits?.[i])))
  }
  const curves = data.indicators.map((_, i) => effectiveCurve(settings, i))
  const dirs = data.indicators.map((ind) => effectiveDirection(ind, settings))
  const specs = data.indicators.map((ind, i) => (settings.preset === 'nias-v1' || settings.preset === 'nias-absolute') && ind.key === 'bulk_density' ? settings.specs[i] : scoringSpec(ind, settings.basis[i], settings.specs[i]))
  return data.rawValues.map((row, f) =>
    data.indicators.map((ind, i) => scoreValue(row[i], dirs[i], ind.key === 'bulk_density' && ind.textureGroups && (!settings.preset || settings.preset === 'cash-v2' || (settings.preset === 'nias-v1' || settings.preset === 'nias-absolute') && settings.niasChoices?.texture === 'nrcs' && hasUsableNrcsTexture(data.textures?.[f]))
      ? scoringSpec(ind, settings.basis[i], settings.specs[i], data.textures?.[f]) : specs[i], (settings.preset === 'nias-v1' || settings.preset === 'nias-absolute') && ind.key === 'bulk_density' && settings.niasChoices?.texture === 'nrcs' && hasUsableNrcsTexture(data.textures?.[f]) ? 'linear' : curves[i], settings.aiccFits?.[i])))
}

/** 설정이 실제로 쓰는 가중치(고른 지표 순서, 합 1). 엔트로피·CRITIC은 고른 지표의 점수 행렬로 구한다. */
/**
 * 영역 점수(0–100 또는 0–1 그대로). 단순가법이면 그 영역 지표의 가중치를 영역 안에서 다시 합 1로 맞춘 가중 평균이다 —
 * 그러면 SHI = Σ_d W_d · D_d (W_d = 영역 지표 가중치 합)로 정확히 분해된다. Nemerow·면적법은 지표 점수를 비선형으로
 * 묶어 영역으로 나눌 수 없으므로 영역 안 균등 평균(참고값)을 낸다(2026-11-13 연구자 결정). 지표가 없으면 null.
 */
export function domainScore(
  items: readonly { domain: string; score: number; weight: number }[],
  domain: string,
  integration: IntegrationKey,
): { score: number | null; weight: number | null } {
  const picked = items.filter((item) => item.domain === domain && Number.isFinite(item.score))
  if (picked.length === 0) return { score: null, weight: null }
  const total = items.reduce((sum, item) => sum + (Number.isFinite(item.weight) ? item.weight : 0), 0)
  const inDomain = picked.reduce((sum, item) => sum + item.weight, 0)
  if (integration !== 'additive' || !(inDomain > 0)) {
    return { score: picked.reduce((sum, item) => sum + item.score, 0) / picked.length, weight: total > 0 ? inDomain / total : null }
  }
  return { score: picked.reduce((sum, item) => sum + item.weight * item.score, 0) / inDomain, weight: total > 0 ? inDomain / total : null }
}

export interface RePcaComponent {
  /** 설명분산 비율(고른 지표 전체 분산 대비, 0–1) */
  varianceRatio: number
  eigenvalue: number
  /** 이 주성분에 가장 크게 적재된 지표(데이터 지표 순서 index) */
  members: number[]
  /** 이 주성분 지표 하나의 가중(합 1 기준) */
  weightPerIndicator: number
}

export interface RePcaWeighting {
  /** 고른 지표 순서의 가중(합 1) */
  weights: number[]
  components: RePcaComponent[]
  /** 유지한 주성분의 누적 설명분산 비율 */
  cumulative: number
}

/**
 * PCA 가중(선발 지표 재PCA 설명분산, Andrews et al. 2002; Masto et al. 2008) — 선발된 지표만으로 주성분분석을 다시 해
 * (Pearson 상관 = 표준화, 고유값 > 1 유지, 회전 없음) 각 지표를 적재량 절댓값이 가장 큰 유지 주성분에 배정하고,
 * 그 주성분의 설명분산 비율을 지표 가중으로 준 뒤 합이 1이 되게 나눈다: w_i = λ_c(i) / Σ_j λ_c(j).
 * 유지 성분이 하나뿐이거나 지표가 2개 미만이면 균등이 된다. 측정값으로 계산하므로 점수 기준·곡선과 무관하다.
 */
export function rePcaWeighting(data: ShiFields, included: readonly boolean[]): RePcaWeighting {
  const idx = data.indicators.flatMap((_, i) => (included[i] ? [i] : []))
  if (idx.length < 2) return { weights: idx.map(() => 1 / Math.max(1, idx.length)), components: [], cumulative: 1 }
  const columns = idx.map((i) => data.rawValues.map((row) => row[i]))
  const pca = runPca(columns, { corr: 'pearson', retention: 'kaiser', rotation: 'none', selection: 'top' })
  const m = Math.max(1, pca.retained)
  const p = idx.length
  const assign = idx.map((_, k) => {
    let best = 0
    for (let c = 1; c < m; c += 1) {
      if (Math.abs(pca.loadings[k][c]) > Math.abs(pca.loadings[k][best])) best = c
    }
    return best
  })
  const raw = assign.map((c) => pca.eigenvalues[c])
  const total = raw.reduce((sum, v) => sum + v, 0)
  const weights = total > 0 ? raw.map((v) => v / total) : idx.map(() => 1 / p)
  const components: RePcaComponent[] = Array.from({ length: m }, (_, c) => ({
    varianceRatio: pca.eigenvalues[c] / p,
    eigenvalue: pca.eigenvalues[c],
    members: idx.filter((_, k) => assign[k] === c),
    weightPerIndicator: total > 0 ? pca.eigenvalues[c] / total : 1 / p,
  }))
  const cumulative = pca.eigenvalues.slice(0, m).reduce((sum, v) => sum + v, 0) / p
  return { weights, components, cumulative }
}

export function settingsIncludedWeights(data: ShiFields, settings: ShiSettings, scores?: number[][]): number[] {
  if (settings.weighting === 'repca') return rePcaWeighting(data, settings.included).weights
  if (isObjectiveWeighting(settings.weighting)) {
    const matrix = scores ?? scoreMatrix(data, settings)
    const columns = data.indicators.flatMap((_, i) => (settings.included[i] ? [matrix.map((row) => row[i])] : []))
    return settings.weighting === 'entropy' ? entropyWeights(columns) : criticWeights(columns)
  }
  const override = settings.weighting === 'commonality' || settings.weighting === 'variance_ratio'
    ? settings.weightOverrides?.[settings.weighting]
    : undefined
  return normalizedIncludedWeights(data, settings.included, settings.weighting, override)
}

/**
 * `options.weights`(고른 지표 순서)를 주면 가중치를 다시 구하지 않고 그대로 쓴다. 엔트로피·CRITIC은 자료에서
 * 가중을 구하므로, 한 포장만 계산할 때(내 포장 진단)는 기준 자료로 구한 가중을 넘겨야 같은 지수가 된다.
 */
export function computeShi(data: ShiFields, settings: ShiSettings, options: { weights?: readonly number[] } = {}): ShiResult {
  const includedIdx: number[] = []
  settings.included.forEach((on, i) => {
    if (on) includedIdx.push(i)
  })
  const cuts = sanitizeCuts(settings.gradeCuts)
  if (options.weights && options.weights.length !== includedIdx.length) {
    throw new Error('넘긴 가중치 수가 고른 지표 수와 다릅니다.')
  }
  const scores = settings.preset === 'cash-v2' || (!options.weights && (settings.weighting === 'entropy' || settings.weighting === 'critic')) ? scoreMatrix(data, settings) : undefined
  const includedWeights = options.weights ? [...options.weights] : settingsIncludedWeights(data, settings, scores)
  const dirs = data.indicators.map((ind) => effectiveDirection(ind, settings))

  const indices: number[] = []
  const labels = gradeLabels(settings)
  const gradeCounts = labels.map(() => 0)
  const regionSums = new Map<string, { sum: number; n: number }>()
  const perIndicatorSum = data.indicators.map(() => 0)

  const curves = data.indicators.map((_, i) => effectiveCurve(settings, i))
  const specs = data.indicators.map((ind, i) => (settings.preset === 'nias-v1' || settings.preset === 'nias-absolute') && ind.key === 'bulk_density' ? settings.specs[i] : scoringSpec(ind, settings.basis[i], settings.specs[i]))
  for (let f = 0; f < data.rawValues.length; f += 1) {
    const row = data.rawValues[f]
    const fullScores = scores ? scores[f] : data.indicators.map((ind, i) => scoreValue(row[i], dirs[i], ind.key === 'bulk_density' && ind.textureGroups && (!settings.preset || settings.preset === 'cash-v2' || (settings.preset === 'nias-v1' || settings.preset === 'nias-absolute') && settings.niasChoices?.texture === 'nrcs' && hasUsableNrcsTexture(data.textures?.[f]))
      ? scoringSpec(ind, settings.basis[i], settings.specs[i], data.textures?.[f]) : specs[i], (settings.preset === 'nias-v1' || settings.preset === 'nias-absolute') && ind.key === 'bulk_density' && settings.niasChoices?.texture === 'nrcs' && hasUsableNrcsTexture(data.textures?.[f]) ? 'linear' : curves[i], settings.aiccFits?.[i]))
    fullScores.forEach((s, i) => {
      perIndicatorSum[i] += s
    })
    const picked = includedIdx.map((i) => fullScores[i])
    const value = (settings.preset === 'nias-v1' || settings.preset === 'nias-absolute') && settings.integration === 'additive' && !options.weights
      ? (() => {
          let sum = 0
          for (const key of Object.keys(NIAS_WEIGHTS)) {
            const k = includedIdx.findIndex((index) => data.indicators[index].key === key)
            if (k >= 0) sum += picked[k] * 100 * NIAS_WEIGHTS[key]
          }
          const total = includedIdx.reduce((acc, index) => acc + (NIAS_WEIGHTS[data.indicators[index].key] ?? 0), 0)
          return Math.abs(total - 1) < 1e-12 ? sum : sum / total
        })()
      : fieldIndex(picked, includedWeights, settings.integration)
    indices.push(value)
    gradeCounts[gradeIndex(value, cuts, settings)] += 1
    const region = data.regions[f]
    const agg = regionSums.get(region) ?? { sum: 0, n: 0 }
    agg.sum += value
    agg.n += 1
    regionSums.set(region, agg)
  }

  const regional = [...regionSums.entries()]
    .map(([region, agg]) => ({ region, n: agg.n, mean: round(agg.sum / agg.n, 1), meanExact: agg.sum / agg.n }))
    .sort((a, b) => b.mean - a.mean)

  const gradeBounds = [0, ...cuts, 100]
  const grades = labels.map((label, i) => ({
    label,
    count: gradeCounts[i],
    lower: gradeBounds[i],
    upper: gradeBounds[i + 1],
  }))

  const rowCount = data.rawValues.length || 1
  const indicators: IndicatorResult[] = data.indicators.map((ind, i) => ({
    key: ind.key,
    displayName: ind.displayName,
    domain: ind.domain,
    direction: ind.direction,
    included: settings.included[i],
    meanScore: round(perIndicatorSum[i] / rowCount, 3),
  }))

  return { overall: statsOf(indices), grades, regional, indicators, includedCount: includedIdx.length, gradeCuts: cuts, indices, weights: includedWeights }
}

/**
 * 등급 분포 점검 — 포장이 한 등급에 몰리면 등급이 포장을 가르지 못한다.
 * 정규화 Shannon 균등도(0=한 등급에 다 몰림, 1=다섯 등급이 같은 수)와 가장 많은 등급의 몫을 본다.
 * 경고 기준: 한 등급이 60% 이상이거나 비어 있지 않은 등급이 2개 이하.
 */
export interface GradeSpread {
  evenness: number
  dominantLabel: string
  dominantShare: number
  occupied: number
  concentrated: boolean
}

export function gradeSpread(grades: readonly { label: string; count: number }[]): GradeSpread | null {
  const total = grades.reduce((sum, grade) => sum + grade.count, 0)
  if (total === 0 || grades.length < 2) return null
  let h = 0
  for (const grade of grades) {
    const p = grade.count / total
    if (p > 0) h -= p * Math.log(p)
  }
  const dominant = grades.reduce((best, grade) => (grade.count > best.count ? grade : best), grades[0])
  const occupied = grades.filter((grade) => grade.count > 0).length
  const dominantShare = dominant.count / total
  return {
    evenness: h / Math.log(grades.length),
    dominantLabel: dominant.label,
    dominantShare,
    occupied,
    concentrated: dominantShare >= 0.6 || occupied <= 2,
  }
}

/**
 * 공개 산출물(shi-fields*.json)에 단위·근거가 빠진 문헌 기준의 보충. 산출물은 내용 해시가 저장한
 * 평가체계와 묶여 있어 고치지 않고 화면 쪽에서 채운다. 기준값 자체는 바꾸지 않는다.
 * 유효규산: 흙토람 '논토양 화학성 적정범위' 표의 Avail. SiO₂ 157 이상(단위 mg/kg) — 2026-12-01 원문 확인.
 */
const LITERATURE_SUPPLEMENT: Record<string, { note: (raw: unknown) => string | null; evidence: EvidenceRef[] }> = {
  available_silicate: {
    note: (raw) => (typeof raw === 'string' && raw.startsWith('목표 157') ? '목표 157 mg/kg 이상(흙토람 논토양 적정범위)' : null),
    evidence: [{
      authors: '농촌진흥청 국립농업과학원',
      year: null,
      title: '흙토람(토양환경정보시스템) 논토양 화학성 적정범위 — 유효규산(Avail. SiO₂) 157 mg/kg 이상',
      venue: 'Rural Development Administration / NIAS',
      doi: null,
      url: 'https://soil.rda.go.kr/soilact/composition.do',
      verification: 'verified',
    }],
  },
}

export function normalizeShiFields(payload: unknown): ShiFields {
  if (typeof payload !== 'object' || payload === null) throw new Error('SHI 필드 데이터 형식 오류')
  const p = payload as Record<string, unknown>
  const parseSpec = (raw: unknown): IndicatorSpec => {
    const s = (raw ?? {}) as Record<string, number>
    return { lower: Number(s.lower), upper: Number(s.upper), optLow: Number(s.optLow), optHigh: Number(s.optHigh) }
  }
  const indicators: FieldIndicator[] = (p.indicators as Record<string, unknown>[]).map((ind) => ({
    key: String(ind.key),
    displayName: indicatorDisplayName(String(ind.display_name)),
    domain: String(ind.domain),
    direction: String(ind.direction) as CurveDirection,
    defaultBasis: (ind.default_basis === 'literature' ? 'literature' : 'cohort') as BasisChoice,
    cohortSpec: parseSpec(ind.cohort_spec),
    literatureSpec: ind.literature_spec ? parseSpec(ind.literature_spec) : null,
    literatureNote: LITERATURE_SUPPLEMENT[String(ind.key)]?.note(ind.literature_note) ?? (ind.literature_note ? String(ind.literature_note) : null),
    evidence: Array.isArray(ind.evidence) && ind.evidence.length > 0
      ? (ind.evidence as EvidenceRef[])
      : ind.literature_spec ? LITERATURE_SUPPLEMENT[String(ind.key)]?.evidence ?? [] : [],
    cohortMin: Number(ind.cohort_min),
    cohortMax: Number(ind.cohort_max),
    cohortP5: Number(ind.cohort_p5),
    cohortP95: Number(ind.cohort_p95),
    cohortMedian: NaN,
    cohortMean: NaN,
    cohortSd: NaN,
  }))
  const gradeCutsDefault = (p.grade_bands_default as Record<string, number>[])
    .slice(0, -1)
    .map((band) => Number(band.upper))
  const cohort = (p.cohort as Record<string, number>) ?? {}
  const reference = (p.reference_default as Record<string, unknown>) ?? {}
  const rawValues = (p.raw_values as number[][]).map((row) => row.map(Number))
  const textures = Array.isArray(p.textures) ? p.textures.map((item) => {
    if (item == null) return null
    const entry = item as Record<string, unknown>
    const texture = normalizeTexture(entry.texture)
    const clay = entry.clay === null ? null : Number(entry.clay)
    if (!texture || (clay !== null && (!Number.isFinite(clay) || clay < 0 || clay > 100))) throw new Error('토성 자료 형식 오류')
    return { texture, clay }
  }) : undefined
  if (textures && textures.length !== rawValues.length) throw new Error('토성 행 수가 측정값과 일치하지 않습니다.')
  // 분포 모수는 아티팩트를 고치지 않고(해시 고정) 완전사례 원값에서 구한다.
  indicators.forEach((indicator, i) => {
    const center = distributionCenter(rawValues.map((row) => row[i]))
    indicator.cohortMedian = center.median
    indicator.cohortMean = center.mean
    indicator.cohortSd = center.sd
    if (indicator.key === 'bulk_density' && textures) {
      indicator.textureGroups = groupedBulkDensityReferences(rawValues.map((row) => row[i]), textures.map((item) => item?.texture ?? null))
    }
  })
  const weightingSchemes = { ...(p.weighting_schemes as Record<string, number[]>) }
  // PCA-derived weight vectors (논문 ④): commonality (Ci/ΣC) and variance-ratio (%Var_k/Σ%Var).
  try {
    const pca = pcaWeights(rawValues, indicators.length)
    weightingSchemes.commonality = pca.commonality
    weightingSchemes.variance_ratio = pca.variance_ratio
  } catch {
    // keep the artifact-provided schemes if PCA can't run
  }
  return {
    fields: Number(cohort.complete_case_fields ?? (p.regions as unknown[]).length),
    regionsCount: Number(cohort.regions ?? 0),
    indicators,
    weightingSchemes,
    gradeCutsDefault: gradeCutsDefault.length === 4 ? gradeCutsDefault : DEFAULT_GRADE_CUTS,
    regions: (p.regions as string[]).map(String),
    rawValues,
    ...(textures ? { textures } : {}),
    referenceMean: Number(reference.shi_mean ?? 0),
    methodNote: String(p.method_note ?? p.disclaimer ?? ''),
    contentSha256: String(p.content_sha256 ?? ''),
    sourceSha256: String(p.source_sha256 ?? ''),
    referenceVersion: typeof p.reference_version === 'string' && p.reference_version.trim() ? p.reference_version : null,
  }
}

// PCA-based indicator weights from the raw matrix (논문 ④ 가중치).
// commonality: Ci = Σ_k loading_ik² over retained PCs, normalized so ΣW=1.
// variance-ratio: each indicator takes its best-loading component's variance ratio, normalized.
export function pcaWeights(rawValues: number[][], indicatorCount: number): { commonality: number[]; variance_ratio: number[] } {
  const columns = Array.from({ length: indicatorCount }, (_, j) => rawValues.map((row) => row[j]))
  const pca = runPca(columns, { retention: 'kaiser', selection: 'top' })
  const retained = Math.max(1, pca.retained)
  const comm = Array.from({ length: indicatorCount }, (_, i) => {
    let c = 0
    for (let k = 0; k < retained; k += 1) c += pca.loadings[i][k] * pca.loadings[i][k]
    return c
  })
  const commSum = comm.reduce((s, v) => s + v, 0) || 1
  const vr = Array.from({ length: indicatorCount }, (_, i) => {
    let kStar = 0
    let best = -1
    for (let k = 0; k < retained; k += 1) {
      const a = Math.abs(pca.loadings[i][k])
      if (a > best) {
        best = a
        kStar = k
      }
    }
    return pca.varianceRatio[kStar]
  })
  const vrSum = vr.reduce((s, v) => s + v, 0) || 1
  return {
    commonality: comm.map((c) => c / commSum),
    variance_ratio: vr.map((v) => v / vrSum),
  }
}
