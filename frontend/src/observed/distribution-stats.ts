// Client-side distribution stats + preprocessing for the distribution page. Given the
// de-identified per-indicator value arrays, it computes skewness/kurtosis and applies outlier
// handling (Winsorize, IQR) and variable transforms (log, Box-Cox, Yeo-Johnson, with the λ
// estimated by maximum likelihood) so the researcher can see how each method moves the shape.
// Skewness/kurtosis use the population-moment (Fisher-Pearson, bias=true) form — the scipy
// default — so the numbers match a researcher's expectation.

// Preprocessing is two independent stages. The default order is outlier handling first, then a
// variable transform. `transform_first` reverses it: the transform is fitted on the raw values and
// the outlier fence is computed on the transformed (more symmetric) scale — the usual practice for
// right-skewed soil chemistry, where a fence on the raw scale clips many ordinary high values.
import { invNormalCdf } from './stat-dist'
import { indicatorDisplayName } from './indicator-names'

export type PrepOrder = 'outlier_first' | 'transform_first'
export const PREP_ORDERS: readonly PrepOrder[] = ['outlier_first', 'transform_first']
export const PREP_ORDER_LABEL: Record<PrepOrder, string> = {
  outlier_first: '이상치 → 변환',
  transform_first: '변환 → 이상치',
}

export type OutlierMethod =
  | 'none'
  | 'trim1'
  | 'trim5'
  | 'winsor5'
  | 'winsor1'
  | 'iqr'
  | 'iqr3'
  | 'zscore'
  | 'mad'
export type TransformMethod =
  | 'none'
  | 'log'
  | 'log10'
  | 'sqrt'
  | 'cbrt'
  | 'boxcox'
  | 'yeojohnson'
  | 'rankit'

// Legacy single-method type kept for the moment-level helpers / older tests.
export type PreprocessMethod = 'none' | 'winsor' | 'iqr' | 'log' | 'boxcox' | 'yeojohnson'

export interface DistIndicator {
  key: string
  displayName: string
  domain: string
  mdsStatus: string | null
  values: number[]
}

export interface DistStats {
  n: number
  mean: number
  sd: number
  min: number
  max: number
  median: number
  skewness: number
  kurtosis: number
}

export interface PreprocessResult {
  values: number[]
  stats: DistStats
  note: string | null
}

export function quantile(sorted: number[], p: number): number {
  if (sorted.length === 0) return NaN
  const idx = (sorted.length - 1) * p
  const lo = Math.floor(idx)
  const hi = Math.min(lo + 1, sorted.length - 1)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo)
}

function moments(values: number[]): { mean: number; m2: number; m3: number; m4: number } {
  const n = values.length
  const mean = values.reduce((s, v) => s + v, 0) / n
  let m2 = 0
  let m3 = 0
  let m4 = 0
  for (const v of values) {
    const d = v - mean
    const d2 = d * d
    m2 += d2
    m3 += d2 * d
    m4 += d2 * d2
  }
  return { mean, m2: m2 / n, m3: m3 / n, m4: m4 / n }
}

export function skewness(values: number[]): number {
  if (values.length < 3) return NaN
  const { m2, m3 } = moments(values)
  if (m2 === 0) return 0
  return m3 / Math.pow(m2, 1.5)
}

export function kurtosis(values: number[]): number {
  if (values.length < 4) return NaN
  const { m2, m4 } = moments(values)
  if (m2 === 0) return 0
  return m4 / (m2 * m2) - 3
}

export function describe(values: number[]): DistStats {
  const sorted = [...values].sort((a, b) => a - b)
  const { mean, m2 } = moments(values)
  return {
    n: values.length,
    mean,
    sd: Math.sqrt(m2),
    min: sorted[0],
    max: sorted[sorted.length - 1],
    median: quantile(sorted, 0.5),
    skewness: skewness(values),
    kurtosis: kurtosis(values),
  }
}

export function histogram(values: number[], bins = 24): { counts: number[]; min: number; max: number; width: number } {
  const min = Math.min(...values)
  const max = Math.max(...values)
  const width = (max - min) / bins || 1
  const counts = new Array(bins).fill(0)
  for (const v of values) {
    let b = Math.floor((v - min) / width)
    if (b >= bins) b = bins - 1
    if (b < 0) b = 0
    counts[b] += 1
  }
  return { counts, min, max, width }
}

function popVar(values: number[]): number {
  return moments(values).m2
}

// Maximum-likelihood λ for Box-Cox / Yeo-Johnson: coarse grid to bracket, then golden section.
function argmaxLambda(loglik: (lambda: number) => number, lo = -5, hi = 5): number {
  let bestL = lo
  let bestV = -Infinity
  for (let l = lo; l <= hi + 1e-9; l += 0.5) {
    const v = loglik(l)
    if (Number.isFinite(v) && v > bestV) {
      bestV = v
      bestL = l
    }
  }
  let a = Math.max(lo, bestL - 0.5)
  let b = Math.min(hi, bestL + 0.5)
  const gr = (Math.sqrt(5) - 1) / 2
  let c = b - gr * (b - a)
  let d = a + gr * (b - a)
  for (let i = 0; i < 60; i += 1) {
    if (loglik(c) < loglik(d)) a = c
    else b = d
    c = b - gr * (b - a)
    d = a + gr * (b - a)
  }
  return (a + b) / 2
}

function boxcoxTransform(values: number[], lambda: number): number[] {
  if (Math.abs(lambda) < 1e-8) return values.map((x) => Math.log(x))
  return values.map((x) => (Math.pow(x, lambda) - 1) / lambda)
}

function boxcoxLambda(positive: number[]): number {
  const n = positive.length
  const sumLog = positive.reduce((s, x) => s + Math.log(x), 0)
  return argmaxLambda((lambda) => {
    const y = boxcoxTransform(positive, lambda)
    const variance = popVar(y)
    if (variance <= 0) return -Infinity
    return -(n / 2) * Math.log(variance) + (lambda - 1) * sumLog
  })
}

function yjTransform(values: number[], lambda: number): number[] {
  return values.map((x) => {
    if (x >= 0) {
      return Math.abs(lambda) < 1e-8 ? Math.log1p(x) : (Math.pow(x + 1, lambda) - 1) / lambda
    }
    return Math.abs(lambda - 2) < 1e-8
      ? -Math.log1p(-x)
      : -((Math.pow(-x + 1, 2 - lambda) - 1) / (2 - lambda))
  })
}

function yeoJohnsonLambda(values: number[]): number {
  const n = values.length
  const sumSignLog = values.reduce((s, x) => s + Math.sign(x) * Math.log(Math.abs(x) + 1), 0)
  return argmaxLambda((lambda) => {
    const y = yjTransform(values, lambda)
    const variance = popVar(y)
    if (variance <= 0) return -Infinity
    return -(n / 2) * Math.log(variance) + (lambda - 1) * sumSignLog
  })
}

const fmt = (v: number) => (Number.isInteger(v) ? String(v) : String(Math.round(v * 1000) / 1000))

function clipTo(raw: number[], lo: number, hi: number): number[] {
  return raw.map((x) => Math.min(hi, Math.max(lo, x)))
}

// Rank-based inverse-normal (Blom) transform — forces an (almost) exactly normal shape.
function rankitTransform(values: number[]): number[] {
  const n = values.length
  const order = values.map((v, i) => [v, i] as [number, number]).sort((x, y) => x[0] - y[0])
  const ranks = new Array<number>(n)
  let i = 0
  while (i < n) {
    let j = i
    while (j + 1 < n && order[j + 1][0] === order[i][0]) j += 1
    const avg = (i + j) / 2 + 1
    for (let k = i; k <= j; k += 1) ranks[order[k][1]] = avg
    i = j + 1
  }
  return ranks.map((r) => invNormalCdf((r - 0.375) / (n + 0.25)))
}

// Stage 1 — outlier handling (clip the tails, keep n).
export function applyOutlier(raw: number[], method: OutlierMethod): { values: number[]; note: string | null } {
  if (method === 'none') return { values: raw, note: null }
  const sorted = [...raw].sort((a, b) => a - b)
  if (method === 'trim1' || method === 'trim5') {
    // trimming DROPS the extreme values (n shrinks), unlike winsorizing which clips them.
    const p = method === 'trim5' ? 0.05 : 0.01
    const lo = quantile(sorted, p)
    const hi = quantile(sorted, 1 - p)
    const kept = raw.filter((x) => x >= lo && x <= hi)
    const removed = raw.length - kept.length
    return { values: kept, note: `상하 ${p * 100}% 절사 (n ${raw.length}→${kept.length}, ${removed}개 제거)` }
  }
  if (method === 'winsor5' || method === 'winsor1') {
    const p = method === 'winsor5' ? 0.05 : 0.01
    const lo = quantile(sorted, p)
    const hi = quantile(sorted, 1 - p)
    return { values: clipTo(raw, lo, hi), note: `윈저 ${p * 100}% (${fmt(lo)} … ${fmt(hi)})` }
  }
  if (method === 'iqr' || method === 'iqr3') {
    const q1 = quantile(sorted, 0.25)
    const q3 = quantile(sorted, 0.75)
    const iqr = q3 - q1
    const k = method === 'iqr' ? 1.5 : 3
    const lo = q1 - k * iqr
    const hi = q3 + k * iqr
    return { values: clipTo(raw, lo, hi), note: `IQR ${k} (${fmt(lo)} … ${fmt(hi)})` }
  }
  if (method === 'zscore') {
    const { mean, m2 } = moments(raw)
    const sd = Math.sqrt(m2)
    const lo = mean - 3 * sd
    const hi = mean + 3 * sd
    return { values: clipTo(raw, lo, hi), note: `Z 3σ (${fmt(lo)} … ${fmt(hi)})` }
  }
  // mad — robust modified z-score fence, |Mz| > 3.5
  const median = quantile(sorted, 0.5)
  const absDev = raw.map((x) => Math.abs(x - median)).sort((a, b) => a - b)
  const mad = quantile(absDev, 0.5)
  const scale = mad > 0 ? mad / 0.6745 : Math.sqrt(moments(raw).m2) || 1
  const lo = median - 3.5 * scale
  const hi = median + 3.5 * scale
  return { values: clipTo(raw, lo, hi), note: `MAD 3.5 (${fmt(lo)} … ${fmt(hi)})` }
}

// Stage 2 — variable transform (reshape). Applied to the outlier-handled values.
export function applyTransform(input: number[], method: TransformMethod): { values: number[]; note: string | null } {
  if (method === 'none') return { values: input, note: null }
  const min = Math.min(...input)
  if (method === 'log' || method === 'log10') {
    const shift = min > 0 ? 0 : 1 - min
    const fn = method === 'log10' ? Math.log10 : Math.log
    const name = method === 'log10' ? 'log10' : 'log'
    return { values: input.map((x) => fn(x + shift)), note: shift > 0 ? `${name} (shift +${fmt(shift)})` : name }
  }
  if (method === 'sqrt') {
    const shift = min >= 0 ? 0 : -min
    return { values: input.map((x) => Math.sqrt(x + shift)), note: shift > 0 ? `√ (shift +${fmt(shift)})` : '√' }
  }
  if (method === 'cbrt') {
    return { values: input.map((x) => Math.cbrt(x)), note: '∛ (세제곱근)' }
  }
  if (method === 'boxcox') {
    const shift = min > 0 ? 0 : 1 - min
    const shifted = input.map((x) => x + shift)
    const lambda = boxcoxLambda(shifted)
    return {
      values: boxcoxTransform(shifted, lambda),
      note: `Box-Cox λ=${fmt(lambda)}${shift > 0 ? `, shift +${fmt(shift)}` : ''}`,
    }
  }
  if (method === 'yeojohnson') {
    const lambda = yeoJohnsonLambda(input)
    return { values: yjTransform(input, lambda), note: `Yeo-Johnson λ=${fmt(lambda)}` }
  }
  return { values: rankitTransform(input), note: '정규점수(순위 기반)' }
}

// Gaussian KDE for a smooth density overlay (Silverman bandwidth). Returns density on a grid.
export function kde(values: number[], points = 64): { x: number; y: number }[] {
  if (values.length === 0) return []
  const sorted = [...values].sort((a, b) => a - b)
  const n = sorted.length
  const sd = Math.sqrt(moments(values).m2)
  const iqr = quantile(sorted, 0.75) - quantile(sorted, 0.25)
  const spreadCandidates = [sd, iqr / 1.349].filter((v) => v > 0)
  const spread = spreadCandidates.length ? Math.min(...spreadCandidates) : 1
  const h = spread * 0.9 * Math.pow(n, -0.2) || 1
  const min = sorted[0]
  const max = sorted[n - 1]
  const norm = 1 / (n * h * Math.sqrt(2 * Math.PI))
  const grid: { x: number; y: number }[] = []
  for (let i = 0; i < points; i += 1) {
    const x = min + ((max - min) * i) / (points - 1 || 1)
    let sum = 0
    for (const v of values) {
      const u = (x - v) / h
      sum += Math.exp(-0.5 * u * u)
    }
    grid.push({ x, y: sum * norm })
  }
  return grid
}

export interface PipelineResult {
  values: number[]
  stats: DistStats
  outlierNote: string | null
  transformNote: string | null
}

// Two-stage pipeline. Default: outlier handling first, then transform. With `transform_first`
// the fence (IQR·MAD·Z·윈저) is applied on the transformed scale.
export function preprocessPipeline(
  raw: number[],
  outlier: OutlierMethod,
  transform: TransformMethod,
  order: PrepOrder = 'outlier_first',
): PipelineResult {
  if (order === 'transform_first' && outlier !== 'none' && transform !== 'none') {
    const shaped = applyTransform(raw, transform)
    const cleaned = applyOutlier(shaped.values, outlier)
    return {
      values: cleaned.values,
      stats: describe(cleaned.values),
      outlierNote: cleaned.note ? `${cleaned.note} — 변환 척도` : null,
      transformNote: shaped.note,
    }
  }
  const cleaned = applyOutlier(raw, outlier)
  const shaped = applyTransform(cleaned.values, transform)
  return { values: shaped.values, stats: describe(shaped.values), outlierNote: cleaned.note, transformNote: shaped.note }
}

// Backwards-compatible single-method helper (used by unit tests / moment checks).
export function preprocess(raw: number[], method: PreprocessMethod): PreprocessResult {
  if (method === 'winsor' || method === 'iqr') {
    const r = preprocessPipeline(raw, method === 'winsor' ? 'winsor5' : 'iqr', 'none')
    return { values: r.values, stats: r.stats, note: r.outlierNote }
  }
  if (method === 'log' || method === 'boxcox' || method === 'yeojohnson') {
    const r = preprocessPipeline(raw, 'none', method)
    return { values: r.values, stats: r.stats, note: r.transformNote }
  }
  return { values: raw, stats: describe(raw), note: null }
}

// Recommend the outlier + transform (+ order) combo that makes the indicator closest to normal.
// Score = skewness^2 + kurtosis^2/4 (the Jarque-Bera core; smaller = more normal). Only n-preserving
// methods are searched (trimming changes n, so its score is not comparable), and log10 is skipped
// because it is a constant multiple of log (identical shape and identical PCA input after z-scoring).
export const OUTLIER_METHODS: OutlierMethod[] = ['none', 'trim1', 'trim5', 'winsor5', 'winsor1', 'iqr', 'iqr3', 'zscore', 'mad']
export const TRANSFORM_METHODS: TransformMethod[] = ['none', 'log', 'log10', 'sqrt', 'cbrt', 'boxcox', 'yeojohnson', 'rankit']
/** 화면에서 고르는 이상치 처리 — 절사는 n이 줄어 2단계에서 어차피 윈저로 바뀌므로 새로 고르지 않는다(예전 선택은 그대로 읽는다). */
export const OUTLIER_CHOICES: OutlierMethod[] = ['none', 'winsor1', 'winsor5', 'iqr', 'iqr3', 'zscore', 'mad']
/** 화면에서 고르는 변수변환 — log10은 log의 상수배라 결과가 같아 뺐다(예전 선택은 그대로 읽는다). */
export const TRANSFORM_CHOICES: TransformMethod[] = ['none', 'log', 'sqrt', 'cbrt', 'boxcox', 'yeojohnson', 'rankit']

export function normalityScore(stats: DistStats): number {
  return stats.skewness * stats.skewness + (stats.kurtosis * stats.kurtosis) / 4
}

export interface Recommendation {
  outlier: OutlierMethod
  transform: TransformMethod
  order: PrepOrder
  score: number
  baselineScore: number
}

/**
 * 지표마다 정규분포에 가장 가까워지는 이상치 처리·변환을 고른다.
 * 기본은 예전과 같이 '이상치 → 변환' 순서만 본다(추천 결과가 바뀌면 같은 자료의 PCA 입력이 달라진다).
 * `includeTransformFirst`를 켜면 '변환 → 이상치' 순서도 함께 비교한다.
 */
export function recommendPreprocess(raw: number[], { includeTransformFirst = false }: { includeTransformFirst?: boolean } = {}): Recommendation {
  const baselineScore = normalityScore(describe(raw))
  let best: Recommendation = { outlier: 'none', transform: 'none', order: 'outlier_first', score: baselineScore, baselineScore }
  const stagesOf = (r: Pick<Recommendation, 'outlier' | 'transform' | 'order'>) =>
    (r.outlier !== 'none' ? 1 : 0) + (r.transform !== 'none' ? 1 : 0) + (r.order === 'transform_first' ? 0.5 : 0)
  // 'rankit' trivially forces normality by discarding spacing, so it is excluded from the
  // auto-recommendation (still available as a manual choice).
  const recommendTransforms = TRANSFORM_CHOICES.filter((t) => t !== 'rankit')
  const orders: readonly PrepOrder[] = includeTransformFirst ? PREP_ORDERS : ['outlier_first']
  for (const order of orders) {
    for (const outlier of OUTLIER_CHOICES) {
      for (const transform of recommendTransforms) {
        // 한 단계만 쓰면 순서가 의미 없다 — 기본 순서로만 센다.
        if (order === 'transform_first' && (outlier === 'none' || transform === 'none')) continue
        const result = preprocessPipeline(raw, outlier, transform, order)
        const score = normalityScore(result.stats)
        const candidate = { outlier, transform, order }
        // prefer the lower score; on a near-tie prefer the simpler (fewer stages, default order) combo
        if (score < best.score - 1e-6 || (Math.abs(score - best.score) <= 1e-6 && stagesOf(candidate) < stagesOf(best))) {
          best = { ...candidate, score, baselineScore }
        }
      }
    }
  }
  return best
}

export const OUTLIER_LABEL: Record<OutlierMethod, string> = {
  none: '안 함',
  trim1: '절사 1%',
  trim5: '절사 5%',
  winsor5: '윈저 5%',
  winsor1: '윈저 1%',
  iqr: 'IQR 1.5',
  iqr3: 'IQR 3.0',
  zscore: 'Z 3σ',
  mad: 'MAD',
}
export const TRANSFORM_LABEL: Record<TransformMethod, string> = {
  none: '없음',
  log: 'log',
  log10: 'log10',
  sqrt: '√',
  cbrt: '∛',
  boxcox: 'Box-Cox',
  yeojohnson: 'Yeo-Johnson',
  rankit: '정규점수(rankit)',
}

export function normalizeDistribution(payload: unknown): DistIndicator[] {
  if (typeof payload !== 'object' || payload === null) throw new Error('분포 데이터 형식 오류')
  const p = payload as Record<string, unknown>
  const meta = p.indicators as Record<string, unknown>[]
  const values = p.values as number[][]
  return meta.map((ind, i) => ({
    key: String(ind.key),
    displayName: indicatorDisplayName(String(ind.display_name)),
    domain: String(ind.domain),
    mdsStatus: ind.mds_status ? String(ind.mds_status) : null,
    values: (values[i] ?? []).map(Number),
  }))
}

/** MDS/PCA 동시 투입에서 사전에 중복 제외로 표시된 지표를 제거한다. */
export function mdsCandidateIndicators(indicators: DistIndicator[]): DistIndicator[] {
  return indicators.filter((indicator) => indicator.mdsStatus === 'mds_candidate')
}
