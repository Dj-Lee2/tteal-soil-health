// Client-side analysis for the MDS (Minimum Data Set) selection page. Given the de-identified
// per-indicator value columns, it runs, in the browser: standardized-PCA on the correlation
// matrix (Jacobi eigendecomposition), configurable component retention (Kaiser, Kaiser+5%,
// Horn parallel analysis, cumulative variance, manual), optional Kaiser-normalized varimax,
// configurable representative selection per component (max loading, Andrews, Andrews Σ|r|,
// Yemefack norm value, loading threshold), PCA adequacy (KMO/Bartlett), post-selection
// redundancy checks (|r|, VIF), robust multivariate outlier screening (OGK), a correlation
// network with eigenvector/degree/betweenness centrality, a method-consensus table and
// cluster-bootstrap selection stability. All numbers are computed from the observed values.

import {
  chiSquareQuantile,
  chiSquareSf,
  correlationPValue,
  linearQuantile,
  seededNormal,
  seededRandom,
  wilsonInterval,
} from './stat-dist'

export interface AnalysisIndicator {
  key: string
  displayName: string
  domain: string
}

export type CorrMethod = 'pearson' | 'spearman'
// Kaiser는 재현 가능한 기본값이고, 나머지는 연구자가 대안 시나리오를 명시적으로 비교할 때 쓴다.
export type RetentionRule = 'kaiser' | 'kaiser5' | 'parallel' | 'cumulative' | 'manual'
export type SelectionRule = 'top' | 'andrews' | 'andrews_sum' | 'norm' | 'threshold'
export type RotationRule = 'none' | 'varimax'

export const RETENTION_RULES: readonly RetentionRule[] = ['kaiser', 'kaiser5', 'parallel', 'cumulative', 'manual']
export const SELECTION_RULES: readonly SelectionRule[] = ['top', 'andrews', 'andrews_sum', 'norm', 'threshold']
export const ROTATION_RULES: readonly RotationRule[] = ['none', 'varimax']

export interface PcaOptions {
  corr: CorrMethod
  retention: RetentionRule
  manualComponents: number
  selection: SelectionRule
  loadingThreshold: number // 'threshold' 기준, 'norm'에서는 성분 묶음 기준 |loading|
  redundancyR: number // 'andrews'·'andrews_sum'·'norm'에서 두 후보를 중복으로 보는 |r|
  cumulativeTarget: number // 'cumulative' 목표 누적 설명분산(0~1)
  rotation: RotationRule
}

export const DEFAULT_PCA_OPTIONS: PcaOptions = {
  corr: 'pearson',
  retention: 'kaiser',
  manualComponents: 6,
  selection: 'top',
  loadingThreshold: 0.5,
  redundancyR: 0.7,
  cumulativeTarget: 0.8,
  rotation: 'none',
}

/**
 * 화면 기본값 — 저장된 설정이 없는 새 프로젝트만 쓴다. 성분 유지는 병렬분석 95%(분석 엔진·방법 문서와 같은 기본).
 * Kaiser는 잡음 자료에서도 성분을 많이 남긴다(무작위 21지표 n=814: Kaiser 10개, 병렬분석 0개).
 * 함수 기본값(DEFAULT_PCA_OPTIONS)은 예전과 같은 Kaiser로 둔다 — 저장된 설정·기록을 읽을 때 기준이 바뀌지 않게.
 */
export const SCREEN_DEFAULT_PCA_OPTIONS: PcaOptions = { ...DEFAULT_PCA_OPTIONS, retention: 'parallel' }

/** Horn 병렬분석 설정 — 분석 엔진(`analysis_engine`) release 설정과 같은 반복 수·백분위·seed. */
export const PARALLEL_ANALYSIS = { iterations: 1000, seed: 20260817, percentile: 0.95 } as const

/** 화면·기록에 쓰는 성분 유지 규칙 이름. */
export function retentionShortLabel(opts: Pick<PcaOptions, 'retention' | 'cumulativeTarget'>): string {
  switch (opts.retention) {
    case 'kaiser': return 'Kaiser'
    case 'kaiser5': return 'Kaiser+5%'
    case 'parallel': return '병렬분석'
    case 'cumulative': return `누적 ${Math.round(opts.cumulativeTarget * 100)}%`
    case 'manual': return '직접'
  }
}

/** 'PCA-MDS · Kaiser 6성분' 식 방법 이름(예전 Kaiser·직접 지정 이름은 그대로 나온다). */
export function pcaMethodLabel(opts: Pick<PcaOptions, 'retention' | 'cumulativeTarget' | 'rotation'>, retained: number): string {
  return `PCA-MDS · ${retentionShortLabel(opts)} ${retained}성분${opts.rotation === 'varimax' && retained >= 2 ? ' · Varimax' : ''}`
}

export function componentLabel(rotation: RotationRule, component: number): string {
  return `${rotation === 'varimax' ? 'RC' : 'PC'}${component + 1}`
}

function validateColumns(columns: number[][]): void {
  if (columns.length === 0) return
  const rowCount = columns[0].length
  if (rowCount < 2) throw new Error('상관·PCA 계산에는 행이 2개 이상 필요합니다.')
  if (columns.some((column) => column.length !== rowCount)) {
    throw new Error('모든 지표 열의 행 수가 같아야 합니다.')
  }
  if (columns.some((column) => column.some((value) => !Number.isFinite(value)))) {
    throw new Error('상관·PCA 입력에는 유한한 숫자만 사용할 수 있습니다.')
  }
  if (columns.some((column) => column.every((value) => value === column[0]))) {
    throw new Error('상관·PCA 입력에는 전처리 후에도 변이가 있는 지표만 사용할 수 있습니다.')
  }
}

function compensatedSum(values: number[]): number {
  let sum = 0
  let correction = 0
  for (const value of values) {
    const next = sum + value
    correction += Math.abs(sum) >= Math.abs(value)
      ? (sum - next) + value
      : (value - next) + sum
    sum = next
  }
  return sum + correction
}

function centeredScaled(values: number[]): number[] | null {
  const origin = values[0]
  const deltas = values.map((value) => value - origin)
  let scale = 0
  for (const delta of deltas) scale = Math.max(scale, Math.abs(delta))
  if (scale === 0) return null
  if (!Number.isFinite(scale)) {
    throw new Error('상관계수 중심화 범위가 유한한 값으로 계산되지 않았습니다.')
  }
  const normalized = deltas.map((delta) => delta / scale)
  const mean = compensatedSum(normalized) / normalized.length
  return normalized.map((value) => value - mean)
}

function pearson(a: number[], b: number[]): number {
  const centeredA = centeredScaled(a)
  const centeredB = centeredScaled(b)
  if (!centeredA || !centeredB) return 0
  const products = centeredA.map((value, index) => value * centeredB[index])
  const squaresA = centeredA.map((value) => value * value)
  const squaresB = centeredB.map((value) => value * value)
  const cov = compensatedSum(products)
  const va = compensatedSum(squaresA)
  const vb = compensatedSum(squaresB)
  if (va === 0 || vb === 0) return 0
  const value = cov / Math.sqrt(va * vb)
  if (!Number.isFinite(value)) throw new Error('상관계수가 유한한 값으로 계산되지 않았습니다.')
  return Math.max(-1, Math.min(1, value))
}

// Average ranks (ties share the mean rank) — the basis for Spearman correlation.
function averageRanks(values: number[]): number[] {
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
  return ranks
}

export function correlationMatrix(columns: number[][], method: CorrMethod = 'pearson'): number[][] {
  validateColumns(columns)
  const cols = method === 'spearman' ? columns.map(averageRanks) : columns
  const p = cols.length
  const c: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0))
  for (let i = 0; i < p; i += 1) {
    c[i][i] = 1
    for (let j = i + 1; j < p; j += 1) {
      const r = pearson(cols[i], cols[j])
      c[i][j] = r
      c[j][i] = r
    }
  }
  return c
}

// Cyclic Jacobi eigendecomposition for a symmetric matrix. Returns eigenvalues (descending)
// and the matching eigenvectors (vectors[k][j] = j-th component of the k-th eigenvector).
export function jacobiEigen(matrix: number[][]): { values: number[]; vectors: number[][] } {
  const n = matrix.length
  const a = matrix.map((row) => [...row])
  const v: number[][] = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)))
  for (let sweep = 0; sweep < 100; sweep += 1) {
    let off = 0
    for (let i = 0; i < n; i += 1) for (let j = i + 1; j < n; j += 1) off += a[i][j] * a[i][j]
    if (off < 1e-16) break
    for (let p = 0; p < n; p += 1) {
      for (let q = p + 1; q < n; q += 1) {
        if (Math.abs(a[p][q]) < 1e-18) continue
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q])
        const t = theta === 0 ? 1 : Math.sign(theta) / (Math.abs(theta) + Math.sqrt(theta * theta + 1))
        const c = 1 / Math.sqrt(t * t + 1)
        const s = t * c
        for (let i = 0; i < n; i += 1) {
          const aip = a[i][p]
          const aiq = a[i][q]
          a[i][p] = c * aip - s * aiq
          a[i][q] = s * aip + c * aiq
        }
        for (let i = 0; i < n; i += 1) {
          const api = a[p][i]
          const aqi = a[q][i]
          a[p][i] = c * api - s * aqi
          a[q][i] = s * api + c * aqi
        }
        for (let i = 0; i < n; i += 1) {
          const vip = v[i][p]
          const viq = v[i][q]
          v[i][p] = c * vip - s * viq
          v[i][q] = s * vip + c * viq
        }
      }
    }
  }
  const raw = a.map((row, i) => row[i])
  const order = raw.map((_, i) => i).sort((x, y) => raw[y] - raw[x])
  return {
    values: order.map((k) => raw[k]),
    vectors: order.map((k) => v.map((row) => row[k])),
  }
}

// ── 병렬분석(Horn 1965, 95백분위 Glorfeld 1995) ─────────────────────────────

const parallelCache = new Map<string, number[]>()

function parallelCacheKey(rows: number, indicators: number, settings: { iterations: number; seed: number; percentile: number }): string {
  return `${rows}:${indicators}:${settings.iterations}:${settings.seed}:${settings.percentile}`
}

/** 이미 구한 병렬분석 임계값(기본 설정). 없으면 null — 계산하지 않는다. */
export function peekParallelThresholds(rows: number, indicators: number): number[] | null {
  const cached = parallelCache.get(parallelCacheKey(rows, indicators, PARALLEL_ANALYSIS))
  return cached ? [...cached] : null
}

/** 다른 스레드(Web Worker)에서 같은 함수로 구한 값을 캐시에 넣는다. */
export function primeParallelThresholds(rows: number, indicators: number, thresholds: readonly number[]): void {
  if (thresholds.length !== indicators || !thresholds.every(Number.isFinite)) return
  parallelCache.set(parallelCacheKey(rows, indicators, PARALLEL_ANALYSIS), [...thresholds])
}

/**
 * 같은 행×지표 크기의 독립 표준정규 자료로 상관행렬 고유값을 반복 계산해 성분별 95백분위를 돌려준다.
 * seed가 같으면 같은 값이 나오고(mulberry32 + Marsaglia 극좌표법), 인접 백분위가 뒤집히지 않게
 * 누적 최솟값으로 단조 감소를 맞춘다(분석 엔진 `horn_parallel_analysis`와 같은 규칙).
 */
export function parallelAnalysisThresholds(
  rows: number,
  indicators: number,
  settings: { iterations: number; seed: number; percentile: number } = PARALLEL_ANALYSIS,
): number[] {
  if (!Number.isInteger(rows) || rows < 3 || !Number.isInteger(indicators) || indicators < 1) {
    throw new Error('병렬분석에는 행 3개 이상, 지표 1개 이상이 필요합니다.')
  }
  const key = parallelCacheKey(rows, indicators, settings)
  const cached = parallelCache.get(key)
  if (cached) return [...cached]
  const normal = seededNormal(seededRandom(settings.seed))
  const sims = Array.from({ length: indicators }, () => new Float64Array(settings.iterations))
  const z = Array.from({ length: indicators }, () => new Float64Array(rows))
  const corr: number[][] = Array.from({ length: indicators }, () => new Array<number>(indicators).fill(0))
  for (let it = 0; it < settings.iterations; it += 1) {
    for (let j = 0; j < indicators; j += 1) {
      const col = z[j]
      let mean = 0
      for (let i = 0; i < rows; i += 1) {
        col[i] = normal()
        mean += col[i]
      }
      mean /= rows
      let ss = 0
      for (let i = 0; i < rows; i += 1) {
        col[i] -= mean
        ss += col[i] * col[i]
      }
      const sd = Math.sqrt(ss / (rows - 1)) || 1
      for (let i = 0; i < rows; i += 1) col[i] /= sd
    }
    for (let a = 0; a < indicators; a += 1) {
      corr[a][a] = 1
      for (let b = a + 1; b < indicators; b += 1) {
        const ca = z[a]
        const cb = z[b]
        let dot = 0
        for (let i = 0; i < rows; i += 1) dot += ca[i] * cb[i]
        const r = dot / (rows - 1)
        corr[a][b] = r
        corr[b][a] = r
      }
    }
    const values = indicators === 1 ? [1] : jacobiEigen(corr).values
    for (let k = 0; k < indicators; k += 1) sims[k][it] = values[k]
  }
  const thresholds = sims.map((column) => linearQuantile(Array.from(column).sort((x, y) => x - y), settings.percentile))
  for (let k = 1; k < thresholds.length; k += 1) thresholds[k] = Math.min(thresholds[k], thresholds[k - 1])
  parallelCache.set(key, thresholds)
  return [...thresholds]
}

// ── Varimax(Kaiser 1958) ─────────────────────────────────────────────────────

export interface VarimaxResult {
  loadings: number[][] // [indicator][component], 회전 후 SS 내림차순·최대 |적재| 양수
  sumSquares: number[] // 회전축별 적재량 제곱합
  iterations: number
  converged: boolean
}

/** 대칭 양의 준정부호 행렬의 역제곱근 — 고유분해로 계산한다(varimax 극분해용). */
function inverseSqrtSymmetric(matrix: number[][]): number[][] {
  const k = matrix.length
  const { values, vectors } = jacobiEigen(matrix)
  const floor = Math.max(...values.map(Math.abs), 1) * 1e-14
  const out: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0))
  for (let e = 0; e < k; e += 1) {
    const scale = 1 / Math.sqrt(Math.max(values[e], floor))
    const vec = vectors[e]
    for (let i = 0; i < k; i += 1) for (let j = 0; j < k; j += 1) out[i][j] += vec[i] * vec[j] * scale
  }
  return out
}

function matMul(a: number[][], b: number[][]): number[][] {
  const inner = b.length
  const cols = b[0]?.length ?? 0
  return a.map((row) => {
    const out = new Array<number>(cols).fill(0)
    for (let m = 0; m < inner; m += 1) {
      const value = row[m]
      if (value === 0) continue
      const bRow = b[m]
      for (let c = 0; c < cols; c += 1) out[c] += value * bRow[c]
    }
    return out
  })
}

function transpose(a: number[][]): number[][] {
  return (a[0] ?? []).map((_, c) => a.map((row) => row[c]))
}

/**
 * Kaiser 정규화 직교 varimax(γ=1). 분석 엔진 `fit_varimax`와 같은 반복식: B = Wᵀ(Λ³ − ΛD/p),
 * 회전 = B의 극분해 직교인자 B(BᵀB)^{-1/2}, 목적함수 = B의 특이값 합. 회전 전후 공통성은 같다.
 */
export function varimax(loadings: number[][], maxIterations = 5000, tolerance = 1e-8): VarimaxResult {
  const p = loadings.length
  const k = loadings[0]?.length ?? 0
  const alignAndSort = (matrix: number[][]): { loadings: number[][]; sumSquares: number[] } => {
    const ss = Array.from({ length: k }, (_, c) => matrix.reduce((sum, row) => sum + row[c] * row[c], 0))
    const order = ss.map((_, c) => c).sort((x, y) => (ss[y] - ss[x]) || (x - y))
    const sorted = matrix.map((row) => order.map((c) => row[c]))
    for (let c = 0; c < k; c += 1) {
      let anchor = 0
      for (let i = 1; i < p; i += 1) if (Math.abs(sorted[i][c]) > Math.abs(sorted[anchor][c])) anchor = i
      if (sorted[anchor][c] < 0) for (let i = 0; i < p; i += 1) sorted[i][c] = -sorted[i][c]
    }
    return { loadings: sorted, sumSquares: order.map((c) => ss[c]) }
  }
  if (k <= 1 || p === 0) return { ...alignAndSort(loadings.map((row) => [...row])), iterations: 0, converged: true }
  const w = loadings.map((row) => {
    const norm = Math.sqrt(row.reduce((sum, value) => sum + value * value, 0)) || 1
    return row.map((value) => value / norm)
  })
  const wt = transpose(w)
  let rotation: number[][] = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => (i === j ? 1 : 0)))
  let best = rotation
  let bestObjective = -Infinity
  let previous: number | null = null
  let converged = false
  let iterations = 0
  for (let iter = 1; iter <= maxIterations; iter += 1) {
    iterations = iter
    const rotated = matMul(w, rotation)
    const energy = Array.from({ length: k }, (_, c) => rotated.reduce((sum, row) => sum + row[c] * row[c], 0))
    const target = rotated.map((row) => row.map((value, c) => value * value * value - (value * energy[c]) / p))
    const b = matMul(wt, target)
    const btb = matMul(transpose(b), b)
    const objective = jacobiEigen(btb).values.reduce((sum, value) => sum + Math.sqrt(Math.max(0, value)), 0)
    rotation = matMul(b, inverseSqrtSymmetric(btb))
    if (objective > bestObjective) {
      bestObjective = objective
      best = rotation.map((row) => [...row])
    }
    if (previous !== null && objective - previous <= tolerance * Math.max(1, Math.abs(previous))) {
      converged = true
      break
    }
    previous = objective
  }
  return { ...alignAndSort(matMul(loadings, best)), iterations, converged }
}

// ── PCA-MDS ───────────────────────────────────────────────────────────────────

export interface SelectedIndicator {
  index: number // indicator index
  component: number // retained component (0-based) it represents
  loading: number // that indicator's loading on the component (rotated when varimax)
}

export interface PcaResult {
  eigenvalues: number[]
  varianceRatio: number[]
  cumulative: number[]
  loadings: number[][] // loadings[indicator][component], 회전 전 전체 성분
  retained: number
  selected: SelectedIndicator[]
  retentionReason: string
  /** 병렬분석 95백분위 임계값(성분 유지가 병렬분석일 때만). */
  parallelThresholds: number[] | null
  /** 기준(Kaiser·병렬분석)을 넘는 성분이 없어 PC1만 남긴 경우. */
  weakStructure: boolean
  rotation: RotationRule
  /** 대표 선발에 쓴 유지 성분 적재량 [indicator][retained component] — varimax면 회전 후. */
  componentLoadings: number[][]
  /** 유지 성분(회전축)별 설명분산 비율 — 분산비율 가중의 출처. */
  componentVarianceRatio: number[]
  /** Norm 값 √Σₖ uᵢₖ²λₖ(유지 성분, u = 고유벡터) = 유지 성분 적재량 벡터 길이. */
  norms: number[]
}

export interface SelectedPcaWeightSources {
  commonality: number[]
  varianceRatio: number[]
}

/**
 * PCA-derived weight sources aligned to `pca.selected`.
 *
 * Commonality is calculated over the components retained by the current scenario (rotation does
 * not change it). Variance ratio follows the methodology contract exactly: each representative
 * receives the explained variance of the component (or rotated axis) it was selected to represent.
 */
export function selectedPcaWeightSources(pca: PcaResult): SelectedPcaWeightSources {
  return {
    commonality: pca.selected.map((selected) => {
      let value = 0
      for (let component = 0; component < pca.retained; component += 1) {
        const loading = pca.componentLoadings[selected.index]?.[component] ?? 0
        value += loading * loading
      }
      return value
    }),
    varianceRatio: pca.selected.map((selected) => pca.componentVarianceRatio[selected.component] ?? 0),
  }
}

interface RetentionDecision {
  count: number
  reason: string
  thresholds: number[] | null
  weak: boolean
}

function decideRetention(
  values: number[],
  varianceRatio: number[],
  cumulative: number[],
  opts: PcaOptions,
  rows: number,
  providedThresholds?: readonly number[],
): RetentionDecision {
  const p = values.length
  if (opts.retention === 'manual') {
    const count = opts.manualComponents
    if (!Number.isInteger(count) || count < 1 || count > p) {
      throw new Error(`직접 지정 성분 수는 1~${p} 사이의 정수여야 합니다.`)
    }
    return { count, reason: `직접 지정 (${count}개)`, thresholds: null, weak: false }
  }
  if (opts.retention === 'cumulative') {
    const target = opts.cumulativeTarget
    if (!(target > 0 && target <= 1)) throw new Error('누적 설명분산 목표는 0과 1 사이여야 합니다.')
    let count = cumulative.findIndex((value) => value >= target - 1e-12) + 1
    if (count <= 0) count = p
    return { count, reason: `누적 설명분산 ${Math.round(target * 100)}% (${count}개)`, thresholds: null, weak: false }
  }
  if (opts.retention === 'parallel') {
    const thresholds = providedThresholds && providedThresholds.length === p
      ? [...providedThresholds]
      : parallelAnalysisThresholds(rows, p)
    let count = 0
    while (count < p && values[count] > thresholds[count]) count += 1
    const weak = count === 0
    const kept = Math.max(1, count)
    return { count: kept, reason: weak ? '병렬분석 95% (넘는 성분 없음 — PC1만 표시)' : `병렬분석 95% (${kept}개)`, thresholds, weak }
  }
  if (opts.retention === 'kaiser5') {
    let count = 0
    while (count < p && values[count] > 1 && varianceRatio[count] >= 0.05) count += 1
    const weak = count === 0
    const kept = Math.max(1, count)
    return { count: kept, reason: `Kaiser λ>1·설명 5% 이상 (${kept}개)`, thresholds: null, weak }
  }
  // Kaiser(1960): 고유값이 1을 초과하는 성분만 유지. 하나도 없으면 PC1을 최소한으로 남긴다.
  const over = values.filter((v) => v > 1).length
  const count = Math.max(1, over)
  return { count, reason: `Kaiser λ>1 (${count}개)`, thresholds: null, weak: over === 0 }
}

function selectForComponent(
  k: number,
  loadings: number[][],
  corr: number[][],
  taken: Set<number>,
  opts: PcaOptions,
): SelectedIndicator[] {
  const p = loadings.length
  const absLoad = (j: number) => Math.abs(loadings[j][k])
  const out: SelectedIndicator[] = []

  if (opts.selection === 'threshold') {
    for (let j = 0; j < p; j += 1) {
      if (!taken.has(j) && absLoad(j) >= opts.loadingThreshold) out.push({ index: j, component: k, loading: loadings[j][k] })
    }
    return out
  }

  // top + andrews 계열은 이 성분의 최대 적재 지표에서 출발한다.
  let max = 0
  for (let j = 0; j < p; j += 1) max = Math.max(max, absLoad(j))
  if (max === 0) return out

  if (opts.selection === 'top') {
    let best = -1
    for (let j = 0; j < p; j += 1) if (!taken.has(j) && (best < 0 || absLoad(j) > absLoad(best))) best = j
    if (best >= 0) out.push({ index: best, component: k, loading: loadings[best][k] })
    return out
  }

  // Andrews (SMAF): "highly weighted" = within 90% of the max |loading| on this PC. Among them,
  // keep one, then keep another only if it is NOT redundant (|r| < redundancyR) with everything
  // already kept — i.e. uncorrelated high-loaders survive. 'andrews' visits candidates by |loading|;
  // 'andrews_sum' visits them by the sum of |r| with the other candidates (Andrews et al. 2002: among
  // correlated high-loaders, the one with the highest correlation sum best represents the group).
  const pool: number[] = []
  for (let j = 0; j < p; j += 1) if (absLoad(j) >= 0.9 * max && !taken.has(j)) pool.push(j)
  if (opts.selection === 'andrews_sum') {
    const sumR = new Map(pool.map((j) => [j, pool.reduce((sum, m) => (m === j ? sum : sum + Math.abs(corr[j][m])), 0)]))
    pool.sort((x, y) => (sumR.get(y)! - sumR.get(x)!) || (absLoad(y) - absLoad(x)) || (x - y))
  } else {
    pool.sort((x, y) => (absLoad(y) - absLoad(x)) || (x - y))
  }
  const kept: number[] = []
  for (const j of pool) {
    const redundant = kept.some((m) => Math.abs(corr[j][m]) >= opts.redundancyR)
    if (!redundant) kept.push(j)
  }
  for (const j of kept) out.push({ index: j, component: k, loading: loadings[j][k] })
  return out
}

/**
 * Norm 값 선발(Yemefack et al. 2006): 각 지표를 |적재량|이 가장 큰 유지 성분에 묶고(그 |적재량|이
 * loadingThreshold 이상일 때만), 묶음마다 Norm이 최대 Norm의 90% 안에 드는 지표를 Norm 순으로 보며
 * 이미 남긴 지표와 |r| < redundancyR인 것만 남긴다.
 */
function selectByNorm(loadings: number[][], retained: number, corr: number[][], norms: number[], opts: PcaOptions): SelectedIndicator[] {
  const groups: number[][] = Array.from({ length: retained }, () => [])
  loadings.forEach((row, j) => {
    let best = -1
    let bestAbs = 0
    for (let k = 0; k < retained; k += 1) {
      const value = Math.abs(row[k])
      if (value > bestAbs) {
        bestAbs = value
        best = k
      }
    }
    if (best >= 0 && bestAbs >= opts.loadingThreshold) groups[best].push(j)
  })
  const out: SelectedIndicator[] = []
  groups.forEach((group, k) => {
    if (group.length === 0) return
    const maxNorm = Math.max(...group.map((j) => norms[j]))
    const candidates = group.filter((j) => norms[j] >= 0.9 * maxNorm).sort((x, y) => (norms[y] - norms[x]) || (x - y))
    const kept: number[] = []
    for (const j of candidates) {
      if (kept.some((m) => Math.abs(corr[j][m]) >= opts.redundancyR)) continue
      kept.push(j)
    }
    for (const j of kept) out.push({ index: j, component: k, loading: loadings[j][k] })
  })
  return out
}

export interface PcaContext {
  /** 병렬분석 임계값을 미리 구해 두었으면 넘긴다(재표집에서 같은 임계값을 다시 쓸 때). */
  parallelThresholds?: readonly number[]
}

export function runPca(columns: number[][], options: Partial<PcaOptions> = {}, context: PcaContext = {}): PcaResult {
  if (columns.length === 0) throw new Error('PCA 계산에는 지표가 1개 이상 필요합니다.')
  const opts = { ...DEFAULT_PCA_OPTIONS, ...options }
  const p = columns.length
  const rows = columns[0].length
  const corr = correlationMatrix(columns, opts.corr)
  const { values, vectors } = jacobiEigen(corr)
  const total = values.reduce((s, v) => s + Math.max(0, v), 0) || p
  const varianceRatio = values.map((v) => Math.max(0, v) / total)
  const cumulative: number[] = []
  varianceRatio.reduce((acc, v, i) => {
    cumulative[i] = acc + v
    return cumulative[i]
  }, 0)
  const loadings: number[][] = Array.from({ length: p }, (_, j) =>
    values.map((lambda, k) => vectors[k][j] * Math.sqrt(Math.max(0, lambda))),
  )
  const retention = decideRetention(values, varianceRatio, cumulative, opts, rows, context.parallelThresholds)
  const retained = retention.count
  const unrotated = loadings.map((row) => row.slice(0, retained))
  const rotate = opts.rotation === 'varimax' && retained >= 2
  let componentLoadings = unrotated
  let componentVarianceRatio = varianceRatio.slice(0, retained)
  if (rotate) {
    const rotated = varimax(unrotated)
    componentLoadings = rotated.loadings
    componentVarianceRatio = rotated.sumSquares.map((ss) => ss / total)
  }
  const norms = unrotated.map((row) => Math.sqrt(row.reduce((sum, value) => sum + value * value, 0)))

  let selected: SelectedIndicator[]
  if (opts.selection === 'norm') {
    selected = selectByNorm(componentLoadings, retained, corr, norms, opts)
  } else {
    const taken = new Set<number>()
    selected = []
    for (let k = 0; k < retained; k += 1) {
      for (const s of selectForComponent(k, componentLoadings, corr, taken, opts)) {
        taken.add(s.index)
        selected.push(s)
      }
    }
  }
  const result: PcaResult = {
    eigenvalues: values,
    varianceRatio,
    cumulative,
    loadings,
    retained,
    selected,
    retentionReason: retention.reason,
    parallelThresholds: retention.thresholds,
    weakStructure: retention.weak,
    rotation: rotate ? 'varimax' : 'none',
    componentLoadings,
    componentVarianceRatio,
    norms,
  }
  const finite = [
    ...result.eigenvalues,
    ...result.varianceRatio,
    ...result.cumulative,
    ...result.loadings.flat(),
    ...result.componentLoadings.flat(),
    ...result.componentVarianceRatio,
    ...result.norms,
    ...result.selected.map((s) => s.loading),
  ].every(Number.isFinite)
  if (!finite) throw new Error('PCA 결과가 유한한 값으로 닫히지 않았습니다.')
  return result
}

// ── 행렬 도구·PCA 적합성·선발 집합 점검 ──────────────────────────────────────

/** 부분 피벗 Gauss–Jordan 역행렬과 log|det|. 특이하면 null. */
export function invertMatrix(matrix: number[][]): { inverse: number[][]; logAbsDet: number } | null {
  // 이 모듈은 상관·공분산 행렬(대칭 양정치)만 뒤집는다. 실제로는 특이한데 반올림 잡음 때문에 피벗만 통과하는
  // 행렬은 행렬식 부호가 음수이거나 역행렬 대각이 0 이하로 나온다 — 그런 경우도 특이로 본다.
  const n = matrix.length
  const a = matrix.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))])
  let logAbsDet = 0
  let detSign = 1
  const scale = Math.max(1, ...matrix.flat().map(Math.abs))
  for (let col = 0; col < n; col += 1) {
    let pivot = col
    for (let r = col + 1; r < n; r += 1) if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r
    const value = a[pivot][col]
    if (!(Math.abs(value) > 1e-12 * scale)) return null
    if (pivot !== col) {
      [a[pivot], a[col]] = [a[col], a[pivot]]
      detSign = -detSign
    }
    if (value < 0) detSign = -detSign
    logAbsDet += Math.log(Math.abs(value))
    const inv = 1 / value
    for (let j = 0; j < 2 * n; j += 1) a[col][j] *= inv
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue
      const factor = a[r][col]
      if (factor === 0) continue
      for (let j = 0; j < 2 * n; j += 1) a[r][j] -= factor * a[col][j]
    }
  }
  const inverse = a.map((row) => row.slice(n))
  if (detSign <= 0 || inverse.some((row, i) => !(row[i] > 0) || !Number.isFinite(row[i]))) return null
  return { inverse, logAbsDet }
}

export interface PcaAdequacy {
  /** Kaiser–Meyer–Olkin 전체 표본 적합도. 상관행렬이 특이하면 null. */
  kmo: number | null
  /** 지표별 MSA. */
  msa: number[] | null
  bartlettChi2: number | null
  bartlettDf: number
  bartlettP: number | null
  singular: boolean
}

/** KMO(Kaiser 1970·1974)와 Bartlett 구형성 검정(1950) — 상관행렬과 행 수만으로 계산한다. */
export function pcaAdequacy(corr: number[][], rows: number): PcaAdequacy {
  const p = corr.length
  const df = (p * (p - 1)) / 2
  const inverted = p >= 2 ? invertMatrix(corr) : null
  if (!inverted) return { kmo: null, msa: null, bartlettChi2: null, bartlettDf: df, bartlettP: null, singular: p >= 2 }
  const inv = inverted.inverse
  let r2 = 0
  let q2 = 0
  const rowR2 = new Array<number>(p).fill(0)
  const rowQ2 = new Array<number>(p).fill(0)
  for (let i = 0; i < p; i += 1) {
    for (let j = 0; j < p; j += 1) {
      if (i === j) continue
      const partial = -inv[i][j] / Math.sqrt(inv[i][i] * inv[j][j])
      const rr = corr[i][j] * corr[i][j]
      const qq = partial * partial
      r2 += rr
      q2 += qq
      rowR2[i] += rr
      rowQ2[i] += qq
    }
  }
  const kmo = r2 + q2 > 0 ? r2 / (r2 + q2) : null
  const msa = rowR2.map((value, i) => (value + rowQ2[i] > 0 ? value / (value + rowQ2[i]) : 0))
  const factor = rows - 1 - (2 * p + 5) / 6
  const chi2 = factor > 0 ? -factor * inverted.logAbsDet : null
  return {
    kmo,
    msa,
    bartlettChi2: chi2,
    bartlettDf: df,
    bartlettP: chi2 === null ? null : chiSquareSf(chi2, df),
    singular: false,
  }
}

/** Kaiser(1974) KMO 해석 구간. */
/** KMO·Bartlett가 나쁘면 PCA 선발 결과를 근거로 쓰기 어렵다는 한 줄 경고(10-13 UX 점검 P4). 괜찮으면 null. */
export function pcaAdequacyWarning(adequacy: { singular?: boolean; kmo: number | null; bartlettP: number | null }): string | null {
  if (adequacy.singular) return null
  if (adequacy.bartlettP !== null && adequacy.bartlettP >= 0.05) {
    return `Bartlett 구형성 검정에서 상관행렬이 단위행렬과 유의하게 다르지 않아(p = ${adequacy.bartlettP.toFixed(3)}) PCA 기반 대표지표 선발의 근거가 약합니다. 선발 결과는 참고용으로만 보고, 전체 지표 또는 다른 선발 방법과 함께 검토하십시오.`
  }
  if (adequacy.kmo !== null && adequacy.kmo < 0.5) {
    return `KMO 표본 적합도가 ${adequacy.kmo.toFixed(2)}로 0.5 미만이어서 PCA 적용에 부적합한 자료입니다(Kaiser 1974). 선발 결과는 참고용으로만 보고, 전체 지표 또는 다른 선발 방법과 함께 검토하십시오.`
  }
  return null
}

export function kmoLabel(kmo: number): string {
  if (kmo >= 0.9) return '매우 좋음'
  if (kmo >= 0.8) return '좋음'
  if (kmo >= 0.7) return '보통'
  if (kmo >= 0.6) return '평범'
  if (kmo >= 0.5) return '낮음'
  return '부적합'
}

export interface SelectionDiagnostics {
  maxPair: { i: number; j: number; r: number } | null // 원래 지표 인덱스
  vif: number[] | null // `indices` 순서
  singular: boolean
}

/** 선발 지표끼리의 최대 |r|와 VIF(= 선발 지표 상관행렬 역행렬의 대각). */
export function selectionDiagnostics(corr: number[][], indices: readonly number[]): SelectionDiagnostics {
  if (indices.length < 2) return { maxPair: null, vif: indices.length === 1 ? [1] : [], singular: false }
  let maxPair: SelectionDiagnostics['maxPair'] = null
  for (let a = 0; a < indices.length; a += 1) {
    for (let b = a + 1; b < indices.length; b += 1) {
      const r = corr[indices[a]][indices[b]]
      if (!maxPair || Math.abs(r) > Math.abs(maxPair.r)) maxPair = { i: indices[a], j: indices[b], r }
    }
  }
  const sub = indices.map((i) => indices.map((j) => corr[i][j]))
  const inverted = invertMatrix(sub)
  return { maxPair, vif: inverted ? inverted.inverse.map((row, i) => row[i]) : null, singular: !inverted }
}

// ── 다변량 이상치(OGK 강건 마할라노비스) ─────────────────────────────────────

function median(values: ArrayLike<number>): number {
  const sorted = Float64Array.from(values).sort()
  const n = sorted.length
  if (n === 0) return NaN
  const mid = Math.floor(n / 2)
  return n % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/** 강건 척도: MAD×1.4826 → 0이면 IQR/1.349 → 0이면 표준편차. */
function robustScale(values: ArrayLike<number>): number {
  const center = median(values)
  const mad = median(Float64Array.from(values, (value) => Math.abs(value - center))) * 1.482602218505602
  if (mad > 0) return mad
  const sorted = Array.from(Float64Array.from(values).sort())
  const iqr = (linearQuantile(sorted, 0.75) - linearQuantile(sorted, 0.25)) / 1.349
  if (iqr > 0) return iqr
  let mean = 0
  for (let i = 0; i < values.length; i += 1) mean += values[i]
  mean /= values.length
  let ss = 0
  for (let i = 0; i < values.length; i += 1) ss += (values[i] - mean) ** 2
  return Math.sqrt(ss / Math.max(1, values.length - 1))
}

export interface RobustOutlierResult {
  /** 행별 제곱 강건 마할라노비스 거리(재가중 후). */
  squaredDistances: number[]
  /** χ²(p) 기준값. */
  cutoff: number
  quantile: number
  /** 기준을 넘는 행(0부터), 거리 큰 순. */
  flagged: number[]
  /** 극단 기준 χ²(p, 0.999)과 그것을 넘는 행 — 측정·입력 오류 확인용. */
  extremeCutoff: number
  extreme: number[]
  rows: number
  indicators: number
}

/**
 * Maronna & Zamar(2002) OGK(직교화 Gnanadesikan–Kettenring) 강건 공분산으로 행별 마할라노비스
 * 거리를 구하고, χ²(p) 중앙값으로 보정한 뒤 0.975 분위수 안의 행으로 한 번 재가중한다.
 * 행이 지표 수+2보다 적거나 척도가 0인 열이 있거나 행렬이 특이하면 null.
 */
export function robustOutliers(columns: number[][], quantile = 0.975): RobustOutlierResult | null {
  const p = columns.length
  const n = columns[0]?.length ?? 0
  if (p < 1 || n < p + 2) return null
  // 1) 열별 강건 표준화
  const standardized: Float64Array[] = []
  for (const column of columns) {
    const center = median(column)
    const scale = robustScale(column)
    if (!(scale > 0)) return null
    standardized.push(Float64Array.from(column, (value) => (value - center) / scale))
  }
  // 2) Gnanadesikan–Kettenring 쌍별 강건 공분산
  const u: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0))
  const plus = new Float64Array(n)
  const minus = new Float64Array(n)
  for (let j = 0; j < p; j += 1) {
    u[j][j] = 1
    for (let k = j + 1; k < p; k += 1) {
      for (let i = 0; i < n; i += 1) {
        plus[i] = standardized[j][i] + standardized[k][i]
        minus[i] = standardized[j][i] - standardized[k][i]
      }
      const sp = robustScale(plus)
      const sm = robustScale(minus)
      const value = (sp * sp - sm * sm) / 4
      u[j][k] = value
      u[k][j] = value
    }
  }
  // 3) 고유벡터 방향으로 투영해 강건 위치·척도 → 초기 거리
  const { vectors } = jacobiEigen(u)
  const projected = vectors.map((vec) => {
    const out = new Float64Array(n)
    for (let i = 0; i < n; i += 1) {
      let sum = 0
      for (let j = 0; j < p; j += 1) sum += standardized[j][i] * vec[j]
      out[i] = sum
    }
    return out
  })
  const locations = projected.map((column) => median(column))
  const scales = projected.map((column) => robustScale(column))
  if (scales.some((scale) => !(scale > 0))) return null
  const initial = new Array<number>(n).fill(0)
  for (let i = 0; i < n; i += 1) {
    let sum = 0
    for (let e = 0; e < p; e += 1) sum += ((projected[e][i] - locations[e]) / scales[e]) ** 2
    initial[i] = sum
  }
  const cutoff = chiSquareQuantile(1 - quantile, p)
  const correction = chiSquareQuantile(0.5, p) / (median(initial) || 1)
  const keep = initial.map((d2) => d2 * correction <= cutoff)
  let distances = initial.map((d2) => d2 * correction)
  // 4) 한 번 재가중: 남긴 행의 평균·공분산으로 다시 거리
  const keptRows = keep.reduce((count, flag) => count + (flag ? 1 : 0), 0)
  if (keptRows > p + 1) {
    const means = columns.map((column) => {
      let sum = 0
      for (let i = 0; i < n; i += 1) if (keep[i]) sum += column[i]
      return sum / keptRows
    })
    const cov: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0))
    for (let a = 0; a < p; a += 1) {
      for (let b = a; b < p; b += 1) {
        let sum = 0
        for (let i = 0; i < n; i += 1) if (keep[i]) sum += (columns[a][i] - means[a]) * (columns[b][i] - means[b])
        cov[a][b] = sum / (keptRows - 1)
        cov[b][a] = cov[a][b]
      }
    }
    const inverted = invertMatrix(cov)
    if (inverted) {
      const inv = inverted.inverse
      distances = distances.map((_, i) => {
        let sum = 0
        for (let a = 0; a < p; a += 1) {
          const da = columns[a][i] - means[a]
          for (let b = 0; b < p; b += 1) sum += da * inv[a][b] * (columns[b][i] - means[b])
        }
        return Math.max(0, sum)
      })
    }
  }
  const flagged = distances
    .map((d2, i) => [d2, i] as const)
    .filter(([d2]) => d2 > cutoff)
    .sort((x, y) => y[0] - x[0])
    .map(([, i]) => i)
  const extremeCutoff = chiSquareQuantile(0.001, p)
  const extreme = flagged.filter((i) => distances[i] > extremeCutoff)
  return { squaredDistances: distances, cutoff, quantile, flagged, extremeCutoff, extreme, rows: n, indicators: p }
}

// ── 상관 네트워크 ─────────────────────────────────────────────────────────────

export interface CorrelationPair {
  i: number
  j: number
  r: number
  p: number
}

export interface CorrelationCluster {
  members: number[]
  representative: number // 군집 대표(나머지는 중복 후보)
}

/** 간선 = |r| ≥ 임계 그리고 양측 p < 0.05(표본이 작을 때 우연 간선을 막는다). */
export const EDGE_ALPHA = 0.05

function networkEdges(corr: number[][], threshold: number, rows: number): { pairs: CorrelationPair[]; nonsignificant: number } {
  const pairs: CorrelationPair[] = []
  let nonsignificant = 0
  for (let i = 0; i < corr.length; i += 1) {
    for (let j = i + 1; j < corr.length; j += 1) {
      const r = corr[i][j]
      if (Math.abs(r) < threshold) continue
      const p = correlationPValue(r, rows)
      if (p < EDGE_ALPHA) pairs.push({ i, j, r, p })
      else nonsignificant += 1
    }
  }
  pairs.sort((x, y) => (Math.abs(y.r) - Math.abs(x.r)) || (x.i - y.i) || (x.j - y.j))
  return { pairs, nonsignificant }
}

// Connected components of the edge graph — each component with ≥2 members is a redundant group.
function connectedGroups(count: number, pairs: CorrelationPair[]): number[][] {
  const parent = Array.from({ length: count }, (_, i) => i)
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])))
  for (const { i, j } of pairs) parent[find(i)] = find(j)
  const groups = new Map<number, number[]>()
  for (let i = 0; i < count; i += 1) {
    const root = find(i)
    const g = groups.get(root) ?? []
    g.push(i)
    groups.set(root, g)
  }
  return [...groups.values()].filter((members) => members.length >= 2)
}

/**
 * Correlation network: all significant indicator pairs with |r| >= threshold, strongest first, plus
 * the redundant clusters implied by that threshold. Each cluster's representative is the member with
 * the highest mean |r| to the other members (the one that best stands in for the group). This is
 * unit-free — the former "largest variance" rule depended on the raw measurement unit.
 */
export function correlationNetwork(
  columns: number[][],
  threshold: number,
  method: CorrMethod = 'pearson',
  eligible?: readonly boolean[],
): { corr: number[][]; pairs: CorrelationPair[]; clusters: CorrelationCluster[]; nonsignificant: number } {
  const corr = correlationMatrix(columns, method)
  const rows = columns[0]?.length ?? 0
  const { pairs, nonsignificant } = networkEdges(corr, threshold, rows)
  const clusters = connectedGroups(columns.length, pairs).map((members) => {
    const meanAbs = (m: number) => members.reduce((sum, other) => (other === m ? sum : sum + Math.abs(corr[m][other])), 0) / (members.length - 1)
    // eligible(대표 자격 — 예: SHI 후보)을 주면 자격 있는 멤버 중에서 고른다. 두 멤버 묶음은 평균 |r|이 같아
    // 입력 순서로 정해지므로, 자격 없는 지표(사전 제외 공극률)가 대표가 되어 묶음 전체가 SHI에서 빠지는 것을 막는다.
    const pool = eligible && members.some((m) => eligible[m]) ? members.filter((m) => eligible[m]) : members
    let representative = pool[0]
    for (const m of pool) if (meanAbs(m) > meanAbs(representative) + 1e-12) representative = m
    return { members, representative }
  })
  return { corr, pairs, clusters, nonsignificant }
}

/**
 * 상관 네트워크 선발: 연결된 묶음(군집)마다 대표 하나 + 어느 간선에도 닿지 않은 지표. 묶음의 나머지는 뺀다.
 * NA와 같은 간선(|r| ≥ 임계·p < 0.05)을 쓰지만 묶음을 모듈로 다시 나누지 않고, 대표는 평균 |r| 최대 지표다.
 * 선발 순서는 입력 순서.
 */
export function correlationNetworkSelection(
  columns: number[][],
  threshold: number,
  method: CorrMethod = 'pearson',
  eligible?: readonly boolean[],
): ReturnType<typeof correlationNetwork> & { selected: number[] } {
  const net = correlationNetwork(columns, threshold, method, eligible)
  const dropped = new Set(net.clusters.flatMap((cluster) => cluster.members.filter((member) => member !== cluster.representative)))
  const selected = columns.map((_, index) => index).filter((index) => !dropped.has(index))
  return { ...net, selected }
}

// ── ② MDS 확장: RMDS(영역층화 PCA) ────────────────────────────────────────────
// 도메인(물리·화학·생물)별로 PCA를 독립 수행하고 대표지표를 합칩니다. 각 대표의
// `component`는 해당 도메인 내부 주성분 번호이며, `index`는 전역 지표 인덱스입니다.
export interface RmdsDomain {
  domain: string
  indices: number[] // 전역 지표 인덱스(입력 순서)
  pca: PcaResult | null // 지표가 2개 미만이면 PCA 미정의(null)
  selected: SelectedIndicator[] // 대표지표(전역 인덱스)
}

export interface RmdsResult {
  domains: RmdsDomain[]
  selected: SelectedIndicator[] // 도메인 대표의 합집합(전역 인덱스)
}

export function runRmds(columns: number[][], domains: string[], options: Partial<PcaOptions> = {}): RmdsResult {
  const order: string[] = []
  const groups = new Map<string, number[]>()
  domains.forEach((d, i) => {
    if (!groups.has(d)) {
      groups.set(d, [])
      order.push(d)
    }
    groups.get(d)!.push(i)
  })
  const domainResults: RmdsDomain[] = []
  const selected: SelectedIndicator[] = []
  for (const domain of order) {
    const indices = groups.get(domain)!
    if (indices.length < 2) {
      // 단독 지표는 자기 자신을 대표로(관례상 적재 1).
      const sel = indices.map((gi) => ({ index: gi, component: 0, loading: 1 }))
      domainResults.push({ domain, indices, pca: null, selected: sel })
      selected.push(...sel)
      continue
    }
    const subCols = indices.map((gi) => columns[gi])
    // 직접 지정 성분 수는 영역 지표 수를 넘을 수 없다(물리성 4지표에 6성분이면 예외) — 영역마다 지표 수로 자른다.
    const domainOptions = options.retention === 'manual' && options.manualComponents !== undefined
      ? { ...options, manualComponents: Math.min(options.manualComponents, indices.length) }
      : options
    const pca = runPca(subCols, domainOptions)
    const sel = pca.selected.map((s) => ({ index: indices[s.index], component: s.component, loading: s.loading }))
    domainResults.push({ domain, indices, pca, selected: sel })
    selected.push(...sel)
  }
  return { domains: domainResults, selected }
}

// ── ② MDS 확장: NA(네트워크 중심성) ──────────────────────────────────────────
// |r| 네트워크의 지배 고유벡터를 거듭제곱법으로 구합니다. 대각을 selfWeight로 두는데,
// 기본 1은 인접행렬에 항등행렬을 더한 것(A+I)과 같습니다 — 고유벡터는 그대로이고 고유값만
// +1 이동해, 이분 그래프(±λ 대칭)에서도 진동 없이 Perron 벡터로 수렴합니다. 비음수 시작·
// 비음수 인접이라 결과는 항상 비음수, 최댓값 1로 정규화합니다.
export function eigenvectorCentrality(corr: number[][], selfWeight = 1): number[] {
  const n = corr.length
  if (n === 0) return []
  const a = corr.map((row, i) => row.map((v, j) => (i === j ? selfWeight : Math.abs(v))))
  let x = new Array<number>(n).fill(1 / Math.sqrt(n))
  for (let iter = 0; iter < 300; iter += 1) {
    const y = new Array<number>(n).fill(0)
    for (let i = 0; i < n; i += 1) {
      let s = 0
      for (let j = 0; j < n; j += 1) s += a[i][j] * x[j]
      y[i] = s
    }
    const norm = Math.sqrt(y.reduce((s, v) => s + v * v, 0))
    if (norm === 0) return new Array<number>(n).fill(0)
    let diff = 0
    for (let i = 0; i < n; i += 1) {
      y[i] /= norm
      diff += Math.abs(y[i] - x[i])
    }
    x = y
    if (diff < 1e-12) break
  }
  const max = Math.max(...x)
  return max > 0 ? x.map((v) => v / max) : x
}

/**
 * 네트워크 고유벡터 중심성(2026-11-13 연구자 결정): 연결 정도·매개 중심성·모듈과 같은 연결망(|r| ≥ 임계·p < 0.05 간선, 가중치 |r|)에서
 * 구한다. 예전에는 모든 지표 쌍의 |r|로 구해, 한 방법 안에서 중심성과 모듈이 서로 다른 연결망을 썼다.
 * 끊어진 연결망에서는 지배 고유벡터가 가장 큰 덩어리에만 값이 몰리므로 연결요소마다 따로 구해 각각 최댓값 1로 맞춘다
 * (대표는 모듈 안에서 고르고 모듈은 한 연결요소 안에 있으므로, 같은 요소 안 순위만 쓰인다). 간선이 없는 지표는 0.
 */
export function networkEigenvectorCentrality(count: number, pairs: readonly CorrelationPair[]): number[] {
  const out = new Array<number>(count).fill(0)
  const neighbors = adjacency(count, pairs as CorrelationPair[])
  const seen = new Array<boolean>(count).fill(false)
  for (let start = 0; start < count; start += 1) {
    if (seen[start] || neighbors[start].length === 0) continue
    const members: number[] = []
    const queue = [start]
    seen[start] = true
    for (let head = 0; head < queue.length; head += 1) {
      const v = queue[head]
      members.push(v)
      for (const w of neighbors[v]) if (!seen[w]) { seen[w] = true; queue.push(w) }
    }
    members.sort((a, b) => a - b)
    const position = new Map(members.map((m, k) => [m, k]))
    const sub: number[][] = members.map((_, i) => members.map((__, j) => (i === j ? 1 : 0)))
    for (const pair of pairs) {
      const a = position.get(pair.i)
      const b = position.get(pair.j)
      if (a === undefined || b === undefined) continue
      sub[a][b] = Math.abs(pair.r)
      sub[b][a] = Math.abs(pair.r)
    }
    eigenvectorCentrality(sub, 1).forEach((value, k) => { out[members[k]] = value })
  }
  return out
}

function adjacency(count: number, pairs: CorrelationPair[]): number[][] {
  const adj: number[][] = Array.from({ length: count }, () => [])
  for (const { i, j } of pairs) {
    adj[i].push(j)
    adj[j].push(i)
  }
  return adj
}

function maxNormalize(values: number[]): number[] {
  const max = Math.max(0, ...values)
  return max > 0 ? values.map((value) => value / max) : values.map(() => 0)
}

/** 연결 정도 중심성 — 임계·유의 간선 수(최댓값 1로 정규화). */
export function degreeCentrality(count: number, pairs: CorrelationPair[]): number[] {
  return maxNormalize(adjacency(count, pairs).map((neighbors) => neighbors.length))
}

/**
 * 가중 모듈성 최대화 군집(Clauset·Newman·Moore 2004 탐욕 병합, 가중치 = |r|). 모든 지표가 제 모듈에서
 * 시작해, 간선으로 이어진 두 모듈 중 모듈성 증가 ΔQ = 2(e_ij − a_i·a_j)가 가장 큰 쌍을 더 늘지 않을 때까지
 * 합친다(동률은 작은 번호 쌍). 간선이 없는 지표는 혼자 남는다. 연결요소와 달리 큰 덩어리를 밀도 높은 묶음으로 나눈다.
 */
export function modularityCommunities(count: number, pairs: readonly CorrelationPair[]): { communities: number[][]; modularity: number } {
  const total = pairs.reduce((sum, pair) => sum + Math.abs(pair.r), 0)
  if (count === 0) return { communities: [], modularity: 0 }
  if (total === 0) return { communities: Array.from({ length: count }, (_, i) => [i]), modularity: 0 }
  const twoM = 2 * total
  // e[a][b]: 모듈 a·b 사이 간선 가중치 합 / 2m(대칭, 각 방향 절반), a[i]: 모듈 차수 합 / 2m
  const e = new Map<number, Map<number, number>>()
  const degree = new Array<number>(count).fill(0)
  const link = (x: number, y: number, w: number) => {
    const row = e.get(x) ?? new Map<number, number>()
    row.set(y, (row.get(y) ?? 0) + w)
    e.set(x, row)
  }
  for (const pair of pairs) {
    const w = Math.abs(pair.r)
    link(pair.i, pair.j, w / twoM)
    link(pair.j, pair.i, w / twoM)
    degree[pair.i] += w
    degree[pair.j] += w
  }
  const a = new Map<number, number>(degree.map((d, i) => [i, d / twoM]))
  const members = new Map<number, number[]>(Array.from({ length: count }, (_, i) => [i, [i]]))
  let modularity = 0
  for (const ai of a.values()) modularity -= ai * ai
  for (;;) {
    let best: { x: number; y: number; dq: number } | null = null
    for (const [x, row] of e) {
      for (const [y, exy] of row) {
        if (y <= x) continue
        const dq = 2 * (exy - a.get(x)! * a.get(y)!)
        if (!best || dq > best.dq + 1e-15 || (Math.abs(dq - best.dq) <= 1e-15 && (x < best.x || (x === best.x && y < best.y)))) {
          best = { x, y, dq }
        }
      }
    }
    if (!best || best.dq <= 1e-12) break
    const { x, y, dq } = best
    modularity += dq
    // y를 x로 합친다
    const rowY = e.get(y) ?? new Map<number, number>()
    const rowX = e.get(x) ?? new Map<number, number>()
    for (const [z, w] of rowY) {
      if (z === x) continue
      rowX.set(z, (rowX.get(z) ?? 0) + w)
      const rowZ = e.get(z)!
      rowZ.set(x, (rowZ.get(x) ?? 0) + w)
      rowZ.delete(y)
    }
    rowX.delete(y)
    e.set(x, rowX)
    e.delete(y)
    a.set(x, a.get(x)! + a.get(y)!)
    a.delete(y)
    members.set(x, [...members.get(x)!, ...members.get(y)!])
    members.delete(y)
  }
  const communities = [...members.values()].map((group) => [...group].sort((p, q) => p - q)).sort((p, q) => p[0] - q[0])
  return { communities, modularity }
}

/** 매개 중심성 — Brandes(2001) 무가중 그래프 알고리즘(최댓값 1로 정규화). */
export function betweennessCentrality(count: number, pairs: CorrelationPair[]): number[] {
  const adj = adjacency(count, pairs)
  const cb = new Array<number>(count).fill(0)
  for (let s = 0; s < count; s += 1) {
    const stack: number[] = []
    const predecessors: number[][] = Array.from({ length: count }, () => [])
    const sigma = new Array<number>(count).fill(0)
    const dist = new Array<number>(count).fill(-1)
    sigma[s] = 1
    dist[s] = 0
    const queue = [s]
    for (let head = 0; head < queue.length; head += 1) {
      const v = queue[head]
      stack.push(v)
      for (const w of adj[v]) {
        if (dist[w] < 0) {
          dist[w] = dist[v] + 1
          queue.push(w)
        }
        if (dist[w] === dist[v] + 1) {
          sigma[w] += sigma[v]
          predecessors[w].push(v)
        }
      }
    }
    const delta = new Array<number>(count).fill(0)
    while (stack.length) {
      const w = stack.pop()!
      for (const v of predecessors[w]) delta[v] += (sigma[v] / sigma[w]) * (1 + delta[w])
      if (w !== s) cb[w] += delta[w]
    }
  }
  return maxNormalize(cb.map((value) => value / 2))
}

export type CentralityKind = 'eigenvector' | 'degree' | 'betweenness'
export const CENTRALITY_KINDS: readonly CentralityKind[] = ['eigenvector', 'degree', 'betweenness']

export interface NetworkSelected {
  index: number
  centrality: number
}

export interface NetworkMdsResult {
  corr: number[][]
  centralityKind: CentralityKind
  centrality: number[] // 고른 중심성(최댓값 1로 정규화)
  eigenvector: number[]
  degree: number[]
  betweenness: number[]
  pairs: CorrelationPair[]
  nonsignificant: number
  clusters: CorrelationCluster[] // 모듈성 군집(2개 이상), 대표 = 중심성 최대 멤버
  modularity: number
  selected: NetworkSelected[] // 모듈 대표 + 간선 없는 지표, 중심성 내림차순
}

// NA-MDS: |r|≥임계·유의 간선으로 네트워크를 만들고 가중 모듈성 최대화로 모듈을 나눈 뒤, 모듈마다 고른 중심성이
// 가장 큰 지표를 대표로 선발합니다(동률은 고유벡터 중심성, 그다음 입력 순서). 간선이 없는 지표는 자기 자신을 대표로 둡니다.
export function runNetworkMds(
  columns: number[][],
  threshold: number,
  method: CorrMethod = 'pearson',
  centralityKind: CentralityKind = 'eigenvector',
): NetworkMdsResult {
  const corr = correlationMatrix(columns, method)
  const n = columns.length
  const rows = columns[0]?.length ?? 0
  const { pairs, nonsignificant } = networkEdges(corr, threshold, rows)
  const eigenvector = networkEigenvectorCentrality(n, pairs)
  // 두 지표만 이어진 묶음은 연결망 안에서 중심성이 똑같다 — 그때는 전체 지표와의 |r| 고유벡터 중심성(예전 기준)으로 가르고,
  // 그것도 같으면 입력 순서. 입력 순서로 대표가 정해지면 열 순서만 바꿔도 대표가 바뀐다.
  const globalEigenvector = eigenvectorCentrality(corr)
  const degree = degreeCentrality(n, pairs)
  const betweenness = betweennessCentrality(n, pairs)
  const centrality = centralityKind === 'degree' ? degree : centralityKind === 'betweenness' ? betweenness : eigenvector
  const tieOrder = [centrality, eigenvector, globalEigenvector]
  const better = (a: number, b: number) => {
    for (const score of tieOrder) {
      if (score[a] > score[b] + 1e-12) return true
      if (score[b] > score[a] + 1e-12) return false
    }
    return a < b
  }
  const { communities, modularity } = modularityCommunities(n, pairs)
  const clustered = new Set<number>()
  const clusters: CorrelationCluster[] = communities.filter((members) => members.length >= 2).map((members) => {
    let rep = members[0]
    for (const m of members) {
      clustered.add(m)
      if (better(m, rep)) rep = m
    }
    return { members, representative: rep }
  })
  const selected: NetworkSelected[] = clusters.map((c) => ({ index: c.representative, centrality: centrality[c.representative] }))
  for (let i = 0; i < n; i += 1) if (!clustered.has(i)) selected.push({ index: i, centrality: centrality[i] })
  selected.sort((x, y) => (better(x.index, y.index) ? -1 : better(y.index, x.index) ? 1 : 0))
  return { corr, centralityKind, centrality, eigenvector, degree, betweenness, pairs, nonsignificant, clusters, modularity, selected }
}

// ── 방법 비교(합의) ───────────────────────────────────────────────────────────

export interface ConsensusMethod {
  label: string
  keys: ReadonlySet<string>
}

export interface ConsensusResult {
  rows: { key: string; picks: boolean[]; count: number }[]
  selected: string[]
  /** 방법 쌍별 Jaccard 겹침 [a][b]. */
  jaccard: number[][]
}

/** 여러 선발 방법의 결과를 지표×방법 격자로 모으고 minMethods개 이상이 고른 지표를 합의로 본다. */
export function consensusSelection(universe: readonly string[], methods: readonly ConsensusMethod[], minMethods: number): ConsensusResult {
  const rows = universe.map((key) => {
    const picks = methods.map((method) => method.keys.has(key))
    return { key, picks, count: picks.filter(Boolean).length }
  })
  const jaccard = methods.map((a) => methods.map((b) => {
    const union = new Set([...a.keys, ...b.keys])
    if (union.size === 0) return 0
    let both = 0
    for (const key of a.keys) if (b.keys.has(key)) both += 1
    return both / union.size
  }))
  return { rows, selected: rows.filter((row) => row.count >= minMethods).map((row) => row.key), jaccard }
}

// ── 선발 안정성(군집 재표집, 브라우저) ──────────────────────────────────────

export interface SelectionStabilityResult {
  iterations: number
  completed: number
  clusterCount: number
  largestCluster: number
  selectionFrequency: number[]
  selectionCiLow: number[]
  selectionCiHigh: number[]
  jaccardMedian: number
  jaccardP05: number
  retainedMedian: number
  warnings: string[]
}

export const BROWSER_STABILITY = { iterations: 1000, seed: 20260817 } as const

/**
 * 재표집 단위(군집)를 복원추출해 PCA-MDS 전 과정을 다시 돌린다(서버 `run_cluster_stability`와 같은 절차).
 * 병렬분석 임계값은 전체 자료로 한 번 구한 값을 다시 쓴다 — 행이 독립(군집 크기 1)이면 매 반복 행 수가
 * 같아 정확히 같은 임계값이다. 화면이 멈추지 않게 반복을 나눠 돌린다.
 */
export async function runSelectionStability(
  columns: number[][],
  clusterIndex: readonly number[],
  options: Partial<PcaOptions>,
  settings: { iterations?: number; seed?: number; signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
): Promise<SelectionStabilityResult> {
  const iterations = settings.iterations ?? BROWSER_STABILITY.iterations
  const rows = columns[0]?.length ?? 0
  if (clusterIndex.length !== rows) throw new Error('재표집 단위 수가 행 수와 다릅니다.')
  const reference = runPca(columns, options)
  const referenceKeys = new Set(reference.selected.map((s) => s.index))
  const members = new Map<number, number[]>()
  clusterIndex.forEach((cluster, row) => {
    const list = members.get(cluster) ?? []
    list.push(row)
    members.set(cluster, list)
  })
  const groups = [...members.values()]
  const random = seededRandom(settings.seed ?? BROWSER_STABILITY.seed)
  const hits = new Array<number>(columns.length).fill(0)
  const jaccards: number[] = []
  const retainedCounts: number[] = []
  let completed = 0
  const context: PcaContext = reference.parallelThresholds ? { parallelThresholds: reference.parallelThresholds } : {}
  for (let it = 0; it < iterations; it += 1) {
    if (settings.signal?.aborted) throw new DOMException('안정성 계산을 멈췄습니다.', 'AbortError')
    const picked: number[] = []
    for (let g = 0; g < groups.length; g += 1) picked.push(...groups[Math.floor(random() * groups.length)])
    const sample = columns.map((column) => picked.map((row) => column[row]))
    try {
      const outcome = runPca(sample, options, context)
      completed += 1
      const ids = new Set(outcome.selected.map((s) => s.index))
      for (const id of ids) hits[id] += 1
      retainedCounts.push(outcome.retained)
      let both = 0
      for (const id of ids) if (referenceKeys.has(id)) both += 1
      const union = new Set([...ids, ...referenceKeys]).size
      jaccards.push(union ? both / union : 0)
    } catch {
      // 재표집에서 상수열 등으로 계산이 안 되면 그 반복만 뺀다(아래 경고로 알린다).
    }
    if ((it + 1) % 20 === 0) {
      settings.onProgress?.(it + 1, iterations)
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }
  if (completed === 0) throw new Error('재표집이 한 번도 성공하지 못했습니다.')
  const warnings: string[] = []
  if (completed < iterations) warnings.push(`재표집 ${iterations - completed}회는 계산에 실패해 제외했습니다.`)
  const sortedJ = [...jaccards].sort((x, y) => x - y)
  const sortedR = [...retainedCounts].sort((x, y) => x - y)
  const intervals = hits.map((h) => wilsonInterval(h, completed))
  return {
    iterations,
    completed,
    clusterCount: groups.length,
    largestCluster: Math.max(...groups.map((g) => g.length)),
    selectionFrequency: hits.map((h) => h / completed),
    selectionCiLow: intervals.map(([low]) => low),
    selectionCiHigh: intervals.map(([, high]) => high),
    jaccardMedian: linearQuantile(sortedJ, 0.5),
    jaccardP05: linearQuantile(sortedJ, 0.05),
    retainedMedian: linearQuantile(sortedR, 0.5),
    warnings,
  }
}
