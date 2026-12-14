// 타당성 점검(6 건강성 평가 보조): 평가체계 사이의 순위·등급 일치, 측정 오차에 대한 등급 안정성,
// 가중 방식 민감도, 영역·PC1 기여, 선택적 외부 준거와의 순위 상관을 계산하는 순수 함수 모음.
// 새 점수 규칙은 없다 — 지수는 모두 computeShi가 낸 값이다. 이 결과는 내부 일치도·민감도 점검이며
// 외부 준거가 없는 한 예측 타당성이나 인과 효과를 말하지 않는다.
import { runPca } from './mds-analysis'
import { NIAS_WEIGHTS } from './nias-preset'
import { computeShi, gradeLabelOf, gradeLabels, scoreMatrix, type ShiFields, type ShiResult, type ShiSettings } from './shi-recompute'
import { seededNormal, seededRandom } from './stat-dist'
import type { LocalAuxiliaryCategorical, LocalAuxiliaryNumeric } from '../workspace/auxiliary'

export const GRADE_COUNT = 5
/** 외부 준거 순열 검정의 고정 시드와 순열 수. */
export const PERMUTATION_SEED = 2000
export const PERMUTATIONS = 2000
/** 외부 준거 상관을 계산하는 최소 표본 수 — 이보다 적으면 계산하지 않는다. */
export const MIN_EXTERNAL_N = 30
/** 작물 안 백분위를 매기는 작물 묶음 최소 표본 수 — 이보다 작은 작물의 포장은 뺀다. */
export const MIN_CROP_GROUP = 15
export const STABILITY_REPS = 200
export const STABILITY_CVS = [0.05, 0.1] as const
export const STABILITY_SEED = 2000

// ── 순위 상관 ──────────────────────────────────────────────────────────────

/** 1부터 센 순위, 동순위는 평균 순위(midrank). */
export function midranks(values: readonly number[]): number[] {
  const n = values.length
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => values[a] - values[b])
  const ranks = new Array<number>(n)
  for (let i = 0; i < n;) {
    let j = i
    while (j + 1 < n && values[order[j + 1]] === values[order[i]]) j += 1
    const rank = (i + j) / 2 + 1
    for (let k = i; k <= j; k += 1) ranks[order[k]] = rank
    i = j + 1
  }
  return ranks
}

function pearson(a: readonly number[], b: readonly number[]): number {
  const n = Math.min(a.length, b.length)
  if (n < 3) return NaN
  let ma = 0
  let mb = 0
  for (let i = 0; i < n; i += 1) {
    ma += a[i]
    mb += b[i]
  }
  ma /= n
  mb /= n
  let sab = 0
  let saa = 0
  let sbb = 0
  for (let i = 0; i < n; i += 1) {
    const da = a[i] - ma
    const db = b[i] - mb
    sab += da * db
    saa += da * da
    sbb += db * db
  }
  if (!(saa > 0) || !(sbb > 0)) return NaN
  return Math.max(-1, Math.min(1, sab / Math.sqrt(saa * sbb)))
}

/** Spearman ρ = 평균 순위(동순위 보정)의 Pearson 상관. 유한한 짝만 쓰고, 3쌍 미만·변동 없음이면 NaN. */
export function spearman(a: readonly number[], b: readonly number[]): number {
  const pairs = finitePairs(a, b)
  if (pairs.a.length < 3) return NaN
  return pearson(midranks(pairs.a), midranks(pairs.b))
}

function finitePairs(a: readonly number[], b: readonly number[]): { a: number[]; b: number[] } {
  const n = Math.min(a.length, b.length)
  const outA: number[] = []
  const outB: number[] = []
  for (let i = 0; i < n; i += 1) {
    if (Number.isFinite(a[i]) && Number.isFinite(b[i])) {
      outA.push(a[i])
      outB.push(b[i])
    }
  }
  return { a: outA, b: outB }
}

// ── 등급 교차표 ─────────────────────────────────────────────────────────────

export interface GradeAgreement {
  /** table[i][j] = 기준 등급 i, 비교 등급 j인 포장 수(낮은 등급부터). */
  table: number[][]
  n: number
  /** 같은 등급 비율 */
  exact: number
  /** 한 등급 이내 비율 */
  withinOne: number
  /** Cohen κ(가중 없음). 기대 일치가 1이면 NaN. */
  kappa: number
}

/** 등급 번호(0–4) 두 배열의 5×5 교차표와 일치도. */
export function gradeAgreement(a: readonly number[], b: readonly number[], k = GRADE_COUNT): GradeAgreement {
  const n = Math.min(a.length, b.length)
  const table = Array.from({ length: k }, () => new Array<number>(k).fill(0))
  let exact = 0
  let withinOne = 0
  for (let i = 0; i < n; i += 1) {
    table[a[i]][b[i]] += 1
    if (a[i] === b[i]) exact += 1
    if (Math.abs(a[i] - b[i]) <= 1) withinOne += 1
  }
  if (n === 0) return { table, n, exact: NaN, withinOne: NaN, kappa: NaN }
  let expected = 0
  for (let g = 0; g < k; g += 1) {
    const row = table[g].reduce((s, v) => s + v, 0)
    const col = table.reduce((s, r) => s + r[g], 0)
    expected += (row / n) * (col / n)
  }
  const po = exact / n
  return { table, n, exact: po, withinOne: withinOne / n, kappa: expected < 1 ? (po - expected) / (1 - expected) : NaN }
}

/** computeShi와 같은 등급 규칙으로 지수를 등급 번호로 바꾼다. */
export function gradeIndices(indices: readonly number[], settings: ShiSettings): number[] {
  const labels = gradeLabels(settings)
  return indices.map((v) => labels.indexOf(gradeLabelOf(v, settings.gradeCuts, settings)))
}

// ── 요약 ───────────────────────────────────────────────────────────────────

export interface IndexSummary {
  n: number
  mean: number
  median: number
  p25: number
  p75: number
  sd: number
  min: number
  max: number
  /** 등급별 포장 수(낮은 등급부터) */
  grades: number[]
}

function quantile(sorted: readonly number[], p: number): number {
  if (!sorted.length) return NaN
  const idx = (sorted.length - 1) * p
  const lo = Math.floor(idx)
  const hi = Math.min(lo + 1, sorted.length - 1)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo)
}

export function summarizeIndices(indices: readonly number[], grades: readonly number[], k = GRADE_COUNT): IndexSummary {
  const clean = indices.filter(Number.isFinite)
  const sorted = [...clean].sort((x, y) => x - y)
  const n = sorted.length
  const mean = n ? sorted.reduce((s, v) => s + v, 0) / n : NaN
  const sd = n > 1 ? Math.sqrt(sorted.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1)) : NaN
  const counts = new Array<number>(k).fill(0)
  grades.forEach((g) => { if (g >= 0 && g < k) counts[g] += 1 })
  return { n, mean, median: quantile(sorted, 0.5), p25: quantile(sorted, 0.25), p75: quantile(sorted, 0.75), sd, min: sorted[0] ?? NaN, max: sorted[n - 1] ?? NaN, grades: counts }
}

export interface FrameworkComparison {
  rho: number
  agreement: GradeAgreement
  /** 비교 − 기준 */
  meanDiff: number
  medianDiff: number
}

export function compareFrameworks(
  base: { indices: readonly number[]; grades: readonly number[] },
  other: { indices: readonly number[]; grades: readonly number[] },
): FrameworkComparison {
  const a = summarizeIndices(base.indices, base.grades)
  const b = summarizeIndices(other.indices, other.grades)
  return { rho: spearman(base.indices, other.indices), agreement: gradeAgreement(base.grades, other.grades), meanDiff: b.mean - a.mean, medianDiff: b.median - a.median }
}

/** 이름 붙은 지수들의 Spearman ρ 행렬(대칭, 대각 1). */
export function correlationMatrix(series: readonly (readonly number[])[]): number[][] {
  return series.map((a, i) => series.map((b, j) => (i === j ? 1 : spearman(a, b))))
}

// ── 가중 민감도·영역·PC1 기여 ───────────────────────────────────────────────

export interface WeightSensitivity {
  /** 그 체계의 가중 그대로 vs 고른 지표 균등 가중 */
  rho: number
  agreement: GradeAgreement
  meanDiff: number
  /** 균등 가중으로 다시 계산한 지수 */
  equalIndices: number[]
}

/** 같은 점수·통합·등급 경계에서 가중만 균등으로 바꿔 다시 계산한다(설정은 바꾸지 않는다). */
export function equalWeightSensitivity(data: ShiFields, settings: ShiSettings, result: ShiResult = computeShi(data, settings)): WeightSensitivity {
  const k = settings.included.filter(Boolean).length
  const equal = computeShi(data, settings, { weights: new Array<number>(k).fill(1 / Math.max(1, k)) })
  const baseGrades = gradeIndices(result.indices, settings)
  const eqGrades = gradeIndices(equal.indices, settings)
  const cmp = compareFrameworks({ indices: result.indices, grades: baseGrades }, { indices: equal.indices, grades: eqGrades })
  return { rho: cmp.rho, agreement: cmp.agreement, meanDiff: cmp.meanDiff, equalIndices: equal.indices }
}

/**
 * 고정 가중(농과원 재-PCA 가중, 고른 지표 안에서 합 1) vs 균등 가중. 고른 지표 중 고정 가중이 없는 것이 있으면 null.
 * 두 계산 모두 같은 점수·통합·등급 경계를 쓴다. 통합이 단순가법이 아니면 가중은 지수에 영향이 없다.
 */
export function fixedVsEqualWeights(data: ShiFields, settings: ShiSettings): (FrameworkComparison & { equalIndices: number[]; fixedIndices: number[] }) | null {
  const keys = data.indicators.flatMap((ind, i) => (settings.included[i] ? [ind.key] : []))
  if (!keys.length || keys.some((key) => !(NIAS_WEIGHTS[key] > 0))) return null
  const total = keys.reduce((s, key) => s + NIAS_WEIGHTS[key], 0)
  const fixed = computeShi(data, settings, { weights: keys.map((key) => NIAS_WEIGHTS[key] / total) })
  const equal = computeShi(data, settings, { weights: keys.map(() => 1 / keys.length) })
  const cmp = compareFrameworks(
    { indices: equal.indices, grades: gradeIndices(equal.indices, settings) },
    { indices: fixed.indices, grades: gradeIndices(fixed.indices, settings) },
  )
  return { ...cmp, equalIndices: equal.indices, fixedIndices: fixed.indices }
}

export interface DomainContribution {
  domain: string
  /** 영역 가중 W_d(가중치 합) */
  weight: number
  /** SHI 평균 중 이 영역 몫(합 1) */
  meanShare: number
  /** SHI 분산 중 이 영역 몫 cov(W_d·D_d, SHI)/var(SHI)(합 1, 음수 가능) */
  varianceShare: number
}

/**
 * 단순가법일 때만 SHI = Σ_d W_d·D_d로 정확히 나뉘므로 계산한다. Nemerow·면적법은 null.
 * 포장별 영역 몫은 그 영역 고른 지표의 Σ w_j·s_j(0–100)이다.
 */
export function domainContributions(data: ShiFields, settings: ShiSettings, result: ShiResult, scores: number[][] = scoreMatrix(data, settings)): DomainContribution[] | null {
  if (settings.integration !== 'additive') return null
  const picked = data.indicators.flatMap((ind, i) => (settings.included[i] ? [{ i, domain: ind.domain }] : []))
  const total = result.weights.reduce((s, w) => s + w, 0)
  if (!(total > 0)) return null
  const domains = [...new Set(picked.map((p) => p.domain))]
  const n = result.indices.length
  const shiMean = result.indices.reduce((s, v) => s + v, 0) / n
  const shiVar = result.indices.reduce((s, v) => s + (v - shiMean) ** 2, 0)
  return domains.map((domain) => {
    const parts = scores.map((row) => picked.reduce((s, p, k) => (p.domain === domain ? s + (result.weights[k] / total) * row[p.i] * 100 : s), 0))
    const partMean = parts.reduce((s, v) => s + v, 0) / n
    let cov = 0
    for (let f = 0; f < n; f += 1) cov += (parts[f] - partMean) * (result.indices[f] - shiMean)
    const weight = picked.reduce((s, p, k) => (p.domain === domain ? s + result.weights[k] / total : s), 0)
    return { domain, weight, meanShare: shiMean > 0 ? partMean / shiMean : NaN, varianceShare: shiVar > 0 ? cov / shiVar : NaN }
  })
}

export interface Pc1Contribution {
  /** 고른 지표 점수의 PC1 설명분산 비율 */
  varianceRatio: number
  /** SHI와 PC1 점수의 Spearman ρ(PC1 부호는 SHI와 양의 방향으로 맞춤) */
  rho: number
  /** 지표별 PC1 적재량(고른 지표 순서, 같은 부호 기준) */
  loadings: { key: string; displayName: string; loading: number }[]
}

/** 고른 지표 점수(0–1)의 상관행렬 PCA 첫 성분. 지표 2개 미만이거나 변동 없는 지표가 있으면 null. */
export function pc1Contribution(data: ShiFields, settings: ShiSettings, result: ShiResult, scores: number[][] = scoreMatrix(data, settings)): Pc1Contribution | null {
  const idx = data.indicators.flatMap((_, i) => (settings.included[i] ? [i] : []))
  if (idx.length < 2 || scores.length < 3) return null
  const columns = idx.map((i) => scores.map((row) => row[i]))
  const stats = columns.map((col) => {
    const m = col.reduce((s, v) => s + v, 0) / col.length
    const sd = Math.sqrt(col.reduce((s, v) => s + (v - m) ** 2, 0) / (col.length - 1))
    return { m, sd }
  })
  if (stats.some((s) => !(s.sd > 0))) return null
  const pca = runPca(columns, { corr: 'pearson', retention: 'kaiser', rotation: 'none', selection: 'top' })
  const lambda = pca.eigenvalues[0]
  if (!(lambda > 0)) return null
  const raw = idx.map((_, k) => pca.loadings[k][0])
  const pcScores = scores.map((row) => idx.reduce((s, i, k) => s + (raw[k] / Math.sqrt(lambda)) * ((row[i] - stats[k].m) / stats[k].sd), 0))
  let rho = spearman(result.indices, pcScores)
  const sign = rho < 0 ? -1 : 1
  rho *= sign
  return {
    varianceRatio: pca.varianceRatio[0],
    rho,
    loadings: idx.map((i, k) => ({ key: data.indicators[i].key, displayName: data.indicators[i].displayName, loading: raw[k] * sign })),
  }
}

// ── 측정 안정성 Monte Carlo ────────────────────────────────────────────────

export interface StabilityRep {
  /** 등급이 바뀐 포장 비율 */
  changeRate: number
  /** 포장별 |교란 SHI − 기준 SHI| 평균 */
  meanAbsDiff: number
  /** 교란 SHI 평균 − 기준 SHI 평균 */
  meanDiff: number
}

export interface StabilitySummary {
  cv: number
  reps: number
  seed: number
  changeRate: { mean: number; p2_5: number; p97_5: number }
  meanAbsDiff: number
  meanDiff: number
}

/** 반복마다 독립 시드 — 나눠 실행(화면 양보)해도 결과가 같다. */
function repSeed(seed: number, cv: number, rep: number): number {
  return (seed * 1_000_003 + Math.round(cv * 1000) * 10_007 + rep) >>> 0
}

/** 모든 원값에 곱셈 정규 오차 x·(1 + cv·z)를 준 새 자료(원본은 바꾸지 않는다). 비유한 값은 그대로 둔다. */
export function perturbFields(data: ShiFields, cv: number, seed: number): ShiFields {
  const normal = seededNormal(seededRandom(seed))
  const rawValues = data.rawValues.map((row) => row.map((v) => (Number.isFinite(v) ? v * (1 + cv * normal()) : v)))
  return { ...data, rawValues }
}

export function stabilityRep(data: ShiFields, settings: ShiSettings, base: { indices: readonly number[]; grades: readonly number[] }, cv: number, rep: number, seed = STABILITY_SEED): StabilityRep {
  const perturbed = computeShi(perturbFields(data, cv, repSeed(seed, cv, rep)), settings)
  const grades = gradeIndices(perturbed.indices, settings)
  const n = base.indices.length
  let changed = 0
  let abs = 0
  let diff = 0
  for (let f = 0; f < n; f += 1) {
    if (grades[f] !== base.grades[f]) changed += 1
    const d = perturbed.indices[f] - base.indices[f]
    abs += Math.abs(d)
    diff += d
  }
  return { changeRate: n ? changed / n : NaN, meanAbsDiff: n ? abs / n : NaN, meanDiff: n ? diff / n : NaN }
}

export function summarizeStability(cv: number, reps: readonly StabilityRep[], seed = STABILITY_SEED): StabilitySummary {
  const rates = reps.map((r) => r.changeRate).sort((a, b) => a - b)
  const avg = (xs: number[]) => xs.reduce((s, v) => s + v, 0) / Math.max(1, xs.length)
  return {
    cv,
    reps: reps.length,
    seed,
    changeRate: { mean: avg(rates), p2_5: quantile(rates, 0.025), p97_5: quantile(rates, 0.975) },
    meanAbsDiff: avg(reps.map((r) => r.meanAbsDiff)),
    meanDiff: avg(reps.map((r) => r.meanDiff)),
  }
}

/** 동기 계산(시험·작은 자료용). */
export function measurementStability(data: ShiFields, settings: ShiSettings, cv: number, reps = STABILITY_REPS, seed = STABILITY_SEED): StabilitySummary {
  const result = computeShi(data, settings)
  const base = { indices: result.indices, grades: gradeIndices(result.indices, settings) }
  return summarizeStability(cv, Array.from({ length: reps }, (_, r) => stabilityRep(data, settings, base, cv, r, seed)), seed)
}

/**
 * 화면용 비동기 계산 — 몇 회마다 이벤트 루프에 양보해 화면이 멈추지 않게 한다. 결과는 동기 계산과 같다.
 * signal이 중단되면 AbortError를 던진다.
 */
export async function measurementStabilityAsync(
  data: ShiFields,
  settings: ShiSettings,
  cv: number,
  options: { reps?: number; seed?: number; signal?: AbortSignal; onProgress?: (done: number, total: number) => void; chunk?: number } = {},
): Promise<StabilitySummary> {
  const { reps = STABILITY_REPS, seed = STABILITY_SEED, signal, onProgress, chunk = 4 } = options
  const result = computeShi(data, settings)
  const base = { indices: result.indices, grades: gradeIndices(result.indices, settings) }
  const out: StabilityRep[] = []
  for (let r = 0; r < reps; r += 1) {
    if (signal?.aborted) throw new DOMException('중단했습니다.', 'AbortError')
    out.push(stabilityRep(data, settings, base, cv, r, seed))
    if ((r + 1) % chunk === 0 || r + 1 === reps) {
      onProgress?.(r + 1, reps)
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
  }
  return summarizeStability(cv, out, seed)
}

// ── 외부 준거(선택) ─────────────────────────────────────────────────────────

/** 같은 작물 안의 백분위(0–100, Hazen (midrank − 0.5)/n). 묶음 n이 minGroup 미만이거나 값·작물이 없으면 NaN. */
export function withinGroupPercentiles(values: readonly number[], groups: readonly (string | null)[], minGroup = MIN_CROP_GROUP): number[] {
  const out = new Array<number>(values.length).fill(NaN)
  const byGroup = new Map<string, number[]>()
  values.forEach((v, i) => {
    const g = groups[i]
    if (!Number.isFinite(v) || g === null || g === undefined || g === '') return
    const list = byGroup.get(g) ?? []
    list.push(i)
    byGroup.set(g, list)
  })
  for (const rows of byGroup.values()) {
    if (rows.length < minGroup) continue
    const ranks = midranks(rows.map((i) => values[i]))
    rows.forEach((i, k) => { out[i] = ((ranks[k] - 0.5) / rows.length) * 100 })
  }
  return out
}

/** 유기 재배 연수 = 기준 연도 − 전환(인증) 시작 연도. 미래 연도·비유한 값은 NaN. */
export function organicYears(startYears: readonly number[], referenceYear: number): number[] {
  return startYears.map((y) => (Number.isFinite(y) && Number.isFinite(referenceYear) && y <= referenceYear ? referenceYear - y : NaN))
}

export type ExternalCheck =
  | { status: 'ok'; n: number; rho: number; p: number; permutations: number; seed: number }
  | { status: 'skipped'; n: number; reason: string }

/**
 * SHI와 외부 값의 Spearman ρ와 양측 순열 p((|ρ*| ≥ |ρ| 횟수 + 1)/(순열 수 + 1), 고정 시드).
 * 유한한 짝이 MIN_EXTERNAL_N 미만이면 계산하지 않는다.
 */
export function externalCorrelation(shi: readonly number[], external: readonly number[], permutations = PERMUTATIONS, seed = PERMUTATION_SEED): ExternalCheck {
  const pairs = finitePairs(shi, external)
  const n = pairs.a.length
  if (n < MIN_EXTERNAL_N) return { status: 'skipped', n, reason: `유효한 짝이 ${n}개로 ${MIN_EXTERNAL_N}개 미만이라 계산하지 않습니다.` }
  const ra = midranks(pairs.a)
  const rb = midranks(pairs.b)
  const rho = pearson(ra, rb)
  if (!Number.isFinite(rho)) return { status: 'skipped', n, reason: '값에 변동이 없어 순위 상관을 낼 수 없습니다.' }
  const rng = seededRandom(seed)
  const shuffled = [...rb]
  let extreme = 0
  for (let p = 0; p < permutations; p += 1) {
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1))
      const t = shuffled[i]
      shuffled[i] = shuffled[j]
      shuffled[j] = t
    }
    if (Math.abs(pearson(ra, shuffled)) >= Math.abs(rho) - 1e-12) extreme += 1
  }
  return { status: 'ok', n, rho, p: (extreme + 1) / (permutations + 1), permutations, seed }
}

export function organicYearsAtHarvest(startYears: readonly number[], harvestYears: readonly number[] | null, currentYear: number): number[] {
  return startYears.map((start, i) => {
    const end = harvestYears ? harvestYears[i] : currentYear
    return Number.isInteger(start) && Number.isInteger(end) && end >= start && end <= currentYear + 1 ? end - start : NaN
  })
}

export function managementLabels(column: LocalAuxiliaryCategorical | LocalAuxiliaryNumeric): (string | null)[] {
  if (column.kind === 'numeric') return column.values.map((v) => v === null ? null : v > 0 ? '있음' : '없음')
  return column.values.map((v) => {
    if (!v) return null
    const label = v.trim()
    if (/^(0|없음|무|미실시|아니오|아니요|no|false)$/i.test(label)) return '없음'
    if (/^(1|있음|유|실시|예|네|yes|true)$/i.test(label)) return '있음'
    return label
  })
}

export type ManagementCheck =
  | { status: 'ok'; n: number; groups: { name: string; n: number; mean: number }[]; difference: number; p: number }
  | { status: 'skipped'; n: number; reason: string }
/** 범주(또는 있음/없음)별 평균의 최대-최소 차이를 고정 시드 순열 2,000회로 점검한다. */
export function managementDifference(shi: readonly number[], labels: readonly (string | null)[], permutations = PERMUTATIONS, seed = PERMUTATION_SEED): ManagementCheck {
  const rows = shi.flatMap((value, i) => Number.isFinite(value) && labels[i] ? [{ value, label: labels[i]! }] : [])
  const n = rows.length
  if (n < MIN_EXTERNAL_N) return { status: 'skipped', n, reason: `n=${n}로 표본이 적어 생략` }
  const groups = [...new Set(rows.map((r) => r.label))]
  if (groups.length < 2 || groups.length > 8 || groups.some((g) => rows.filter((r) => r.label === g).length < 5))
    return { status: 'skipped', n, reason: `n=${n}, 비교 가능한 관리 범주가 부족해 생략` }
  const indices = groups.map((g) => rows.flatMap((r, i) => r.label === g ? [i] : []))
  const values = rows.map((r) => r.value)
  const means = (list: readonly number[]) => indices.map((items) => items.reduce((s, i) => s + list[i], 0) / items.length)
  const contrast = (list: readonly number[]) => {
    const m = means(list)
    return Math.max(...m) - Math.min(...m)
  }
  const difference = contrast(values)
  const rng = seededRandom(seed)
  const shuffled = [...values]
  let extreme = 0
  for (let p = 0; p < permutations; p += 1) {
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1)); [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
    }
    if (contrast(shuffled) >= difference - 1e-12) extreme += 1
  }
  return { status: 'ok', n, groups: groups.map((name, i) => ({ name, n: indices[i].length, mean: means(values)[i] })),
    difference, p: (extreme + 1) / (permutations + 1) }
}

export interface ExternalInputs {
  /** 외부 준거(예: 수량) — rawValues 행 순서 */
  criterion?: readonly number[]
  /** 작물 이름 — 있으면 준거를 작물 안 백분위로 바꾼다 */
  crop?: readonly (string | null)[]
  /** 유기 전환 시작 연도 */
  organicStartYear?: readonly number[]
  referenceYear?: number
}

export interface ExternalValidation {
  criterion: ExternalCheck | null
  /** 작물 안 백분위를 썼는지 */
  cropAdjusted: boolean
  organicYears: ExternalCheck | null
}

export function externalValidation(shi: readonly number[], inputs: ExternalInputs): ExternalValidation {
  let criterion: ExternalCheck | null = null
  const cropAdjusted = Boolean(inputs.criterion && inputs.crop)
  if (inputs.criterion) {
    const values = inputs.crop ? withinGroupPercentiles(inputs.criterion, inputs.crop) : [...inputs.criterion]
    criterion = externalCorrelation(shi, values)
  }
  const years = inputs.organicStartYear && inputs.referenceYear !== undefined
    ? externalCorrelation(shi, organicYears(inputs.organicStartYear, inputs.referenceYear))
    : null
  return { criterion, cropAdjusted, organicYears: years }
}
