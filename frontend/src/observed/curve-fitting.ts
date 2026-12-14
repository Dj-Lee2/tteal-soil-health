// ③ 점수 함수 자동선발 (AICc). For each indicator we fit a set of standard cumulative
// distribution families to the indicator's *empirical CDF* (Hazen plotting positions),
// by nonlinear least squares (Levenberg–Marquardt), and rank them by AICc. This is the
// paper's "14 후보 → AICc 최소" selection: CND (normal CDF) is one candidate, and the
// winner is the scoring-function shape that best matches the indicator's distribution.
//
// The fit is direction-agnostic (it fits the increasing CDF of the observed values);
// scoring direction (more/less) only flips the curve at scoring time (S vs 1−S).
//
// Every parameter is estimated from the data — nothing is hand-set. Families whose fit
// does not converge to a finite AICc are reported as failures rather than emitting a number.

// 표준정규 누적분포 Φ (Abramowitz–Stegun 7.1.26).
function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z))
  const d = 0.3989422804014327 * Math.exp(-(z * z) / 2)
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))))
  return z >= 0 ? 1 - p : p
}

export interface CurveStats {
  n: number
  min: number
  max: number
  mean: number
  std: number
  median: number
}

function computeStats(values: number[]): CurveStats {
  const n = values.length
  const sorted = [...values].sort((a, b) => a - b)
  const mean = values.reduce((s, v) => s + v, 0) / n
  const variance = values.reduce((s, v) => s + (v - mean) * (v - mean), 0) / Math.max(1, n - 1)
  const median = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2
  return { n, min: sorted[0], max: sorted[n - 1], mean, std: Math.sqrt(Math.max(variance, 1e-12)), median }
}

// A candidate CDF family, parameterized in an unconstrained space (positivity via exp)
// so Levenberg–Marquardt can run unconstrained. `model` maps (x, θ) → predicted CDF value.
export interface CurveFamily {
  key: string
  label: string
  nparams: number
  usable: (s: CurveStats) => boolean
  init: (s: CurveStats) => number[]
  model: (x: number, theta: number[], s: CurveStats) => number
  // human-readable formula with the fitted (constrained) parameters
  formula: (theta: number[], s: CurveStats) => string
}

const clip01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const fx = (v: number) => (Math.abs(v) >= 100 || (Math.abs(v) < 0.01 && v !== 0) ? v.toExponential(2) : v.toFixed(3))

// Families. Location shifts fixed at the sample min (γ) where a positive domain is required —
// a data-derived choice, standard for shifted CDF fits.
export const CURVE_FAMILIES: CurveFamily[] = [
  {
    key: 'linear',
    label: '선형(균등)',
    nparams: 2,
    usable: () => true,
    init: (s) => [s.min, Math.log(Math.max(s.max - s.min, 1e-6))],
    model: (x, [a, logw]) => clip01((x - a) / Math.exp(logw)),
    formula: ([a, logw]) => `clip((x−${fx(a)})/${fx(Math.exp(logw))}, 0, 1)`,
  },
  {
    key: 'power',
    label: '거듭제곱',
    nparams: 1,
    usable: (s) => s.max > s.min,
    init: () => [0],
    model: (x, [logp], s) => clip01((x - s.min) / (s.max - s.min)) ** Math.exp(logp),
    formula: ([logp], s) => `clip((x−${fx(s.min)})/${fx(s.max - s.min)})^${fx(Math.exp(logp))}`,
  },
  {
    key: 'exponential',
    label: '지수(포화)',
    nparams: 1,
    usable: (s) => s.max > s.min,
    init: (s) => [Math.log(Math.max(s.mean - s.min, 1e-6))],
    model: (x, [logl], s) => (x <= s.min ? 0 : 1 - Math.exp(-(x - s.min) / Math.exp(logl))),
    formula: ([logl], s) => `1−exp(−(x−${fx(s.min)})/${fx(Math.exp(logl))})`,
  },
  {
    key: 'michaelis_menten',
    label: 'Michaelis–Menten',
    nparams: 1,
    usable: (s) => s.max > s.min,
    init: (s) => [Math.log(Math.max(s.median - s.min, 1e-6))],
    model: (x, [logk], s) => {
      const u = Math.max(0, x - s.min)
      return u / (u + Math.exp(logk))
    },
    formula: ([logk], s) => `(x−${fx(s.min)})/((x−${fx(s.min)})+${fx(Math.exp(logk))})`,
  },
  {
    // Hill and log-logistic are the same family (x^n/(k^n+x^n) ≡ 1/(1+(x/k)^−n)); listed once.
    key: 'hill',
    label: 'Hill / Log-로지스틱',
    nparams: 2,
    usable: (s) => s.max > s.min,
    init: (s) => [Math.log(Math.max(s.median - s.min, 1e-6)), Math.log(2)],
    model: (x, [logk, logn], s) => {
      const u = Math.max(0, x - s.min)
      const nn = Math.exp(logn)
      const un = u ** nn
      const kn = Math.exp(logk) ** nn
      return un + kn === 0 ? 0 : un / (un + kn)
    },
    formula: ([logk, logn], s) => `u^${fx(Math.exp(logn))}/(u^${fx(Math.exp(logn))}+${fx(Math.exp(logk))}^${fx(Math.exp(logn))}), u=x−${fx(s.min)}`,
  },
  {
    key: 'logistic',
    label: '로지스틱',
    nparams: 2,
    usable: () => true,
    init: (s) => [s.median, Math.log(Math.max(s.std, 1e-6))],
    model: (x, [m, logs]) => 1 / (1 + Math.exp(-(x - m) / Math.exp(logs))),
    formula: ([m, logs]) => `1/(1+exp(−(x−${fx(m)})/${fx(Math.exp(logs))}))`,
  },
  {
    key: 'gompertz',
    label: 'Gompertz',
    nparams: 2,
    usable: () => true,
    init: (s) => [s.median, Math.log(Math.max(s.std, 1e-6))],
    model: (x, [m, logs]) => Math.exp(-Math.exp(-(x - m) / Math.exp(logs))),
    formula: ([m, logs]) => `exp(−exp(−(x−${fx(m)})/${fx(Math.exp(logs))}))`,
  },
  {
    key: 'weibull',
    label: 'Weibull',
    nparams: 2,
    usable: (s) => s.max > s.min,
    init: (s) => [Math.log(Math.max(s.mean - s.min, 1e-6)), Math.log(1.5)],
    model: (x, [logl, logk], s) => {
      if (x <= s.min) return 0
      return 1 - Math.exp(-(((x - s.min) / Math.exp(logl)) ** Math.exp(logk)))
    },
    formula: ([logl, logk], s) => `1−exp(−((x−${fx(s.min)})/${fx(Math.exp(logl))})^${fx(Math.exp(logk))})`,
  },
  {
    key: 'richards',
    label: 'Richards(일반로지스틱)',
    nparams: 3,
    usable: () => true,
    init: (s) => [s.median, Math.log(Math.max(s.std, 1e-6)), 0],
    model: (x, [m, logs, logv]) => (1 + Math.exp(-(x - m) / Math.exp(logs))) ** -Math.exp(logv),
    formula: ([m, logs, logv]) => `(1+exp(−(x−${fx(m)})/${fx(Math.exp(logs))}))^−${fx(Math.exp(logv))}`,
  },
  {
    key: 'cnd',
    label: 'CND(정규 CDF)',
    nparams: 2,
    usable: () => true,
    init: (s) => [s.mean, Math.log(Math.max(s.std, 1e-6))],
    model: (x, [m, logs]) => normalCdf((x - m) / Math.exp(logs)),
    formula: ([m, logs]) => `Φ((x−${fx(m)})/${fx(Math.exp(logs))})`,
  },
  {
    key: 'dr_probit',
    label: 'DR-Probit(로그정규)',
    nparams: 2,
    usable: (s) => s.max > s.min,
    // start from ln(median − min) for the location, unit log-scale
    init: (s) => [Math.log(Math.max(s.median - s.min, 1e-6)), 0],
    model: (x, [m, logs], s) => {
      if (x <= s.min) return 0
      return normalCdf((Math.log(x - s.min) - m) / Math.exp(logs))
    },
    formula: ([m, logs], s) => `Φ((ln(x−${fx(s.min)})−${fx(m)})/${fx(Math.exp(logs))})`,
  },
]

// Solve (A) x = b for small symmetric positive-ish systems via Gaussian elimination with
// partial pivoting. Returns null if singular.
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length
  const m = A.map((row, i) => [...row, b[i]])
  for (let col = 0; col < n; col += 1) {
    let piv = col
    for (let r = col + 1; r < n; r += 1) if (Math.abs(m[r][col]) > Math.abs(m[piv][col])) piv = r
    if (Math.abs(m[piv][col]) < 1e-14) return null
    ;[m[col], m[piv]] = [m[piv], m[col]]
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue
      const f = m[r][col] / m[col][col]
      for (let c = col; c <= n; c += 1) m[r][c] -= f * m[col][c]
    }
  }
  // matrix is now diagonal (Gauss–Jordan): x_i = m[i][n] / m[i][i]
  const x = new Array<number>(n)
  for (let i = 0; i < n; i += 1) x[i] = m[i][n] / m[i][i]
  return x
}

interface FitResult {
  theta: number[]
  rss: number
  ok: boolean
}

// Levenberg–Marquardt least squares of a family model to (x_i, p_i), unconstrained θ.
function levenbergMarquardt(
  family: CurveFamily,
  xs: number[],
  ps: number[],
  s: CurveStats,
): FitResult {
  let theta = family.init(s)
  const k = theta.length
  const residuals = (t: number[]) => xs.map((x, i) => family.model(x, t, s) - ps[i])
  const rssOf = (t: number[]) => residuals(t).reduce((acc, r) => acc + r * r, 0)
  let rss = rssOf(theta)
  if (!Number.isFinite(rss)) return { theta, rss: Infinity, ok: false }
  let lambda = 1e-3
  const eps = 1e-6
  for (let iter = 0; iter < 200; iter += 1) {
    const r = residuals(theta)
    // numerical Jacobian (central differences)
    const J: number[][] = xs.map(() => new Array<number>(k).fill(0))
    for (let j = 0; j < k; j += 1) {
      const h = eps * (Math.abs(theta[j]) + eps)
      const tp = [...theta]
      const tm = [...theta]
      tp[j] += h
      tm[j] -= h
      for (let i = 0; i < xs.length; i += 1) {
        J[i][j] = (family.model(xs[i], tp, s) - family.model(xs[i], tm, s)) / (2 * h)
      }
    }
    // JtJ and Jtr
    const JtJ: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0))
    const Jtr: number[] = new Array<number>(k).fill(0)
    for (let a = 0; a < k; a += 1) {
      for (let b = 0; b < k; b += 1) {
        let sum = 0
        for (let i = 0; i < xs.length; i += 1) sum += J[i][a] * J[i][b]
        JtJ[a][b] = sum
      }
      let sr = 0
      for (let i = 0; i < xs.length; i += 1) sr += J[i][a] * r[i]
      Jtr[a] = sr
    }
    let improved = false
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const A = JtJ.map((row, a) => row.map((v, b) => (a === b ? v * (1 + lambda) : v)))
      const delta = solve(A, Jtr.map((v) => -v))
      if (!delta) {
        lambda *= 10
        continue
      }
      const cand = theta.map((v, i) => v + delta[i])
      const candRss = rssOf(cand)
      if (Number.isFinite(candRss) && candRss < rss) {
        const gain = rss - candRss
        theta = cand
        rss = candRss
        lambda = Math.max(lambda / 3, 1e-12)
        improved = true
        if (gain < 1e-12) return { theta, rss, ok: true }
        break
      }
      lambda *= 10
      if (lambda > 1e12) break
    }
    if (!improved) break
  }
  return { theta, rss, ok: Number.isFinite(rss) }
}

export interface CurveFit {
  key: string
  label: string
  nparams: number
  rss: number
  aicc: number
  params: number[]
  formula: string
  ok: boolean
}

export interface CurveSelection {
  n: number
  stats: CurveStats
  fits: CurveFit[] // sorted by AICc ascending; failed fits (aicc = Infinity) last
  best: CurveFit | null
}

// A serializable handle to one indicator's selected fit — enough to re-evaluate the fitted
// CDF later (e.g. inside the SHI computation) without re-running the least-squares fit.
// 최적범위형 지표는 `arms`에 측별(평탄부 아래/위) 선발 결과를 함께 실어 나른다 — 각 팔은
// 경계거리에 적합된 독립 핸들이라 아래·위가 서로 다른 함수일 수 있다. arms가 없는 핸들
// (상향·하향 지표, 측별 선발 이전에 저장된 프레임워크)은 종전대로 가우시안 감쇠로 대체된다.
export interface PerIndicatorFit {
  key: string
  params: number[]
  stats: CurveStats
  arms?: {
    below: PerIndicatorFit | null
    above: PerIndicatorFit | null
  }
}

const FAMILY_BY_KEY = new Map(CURVE_FAMILIES.map((f) => [f.key, f]))

// Evaluate the fitted CDF at x, clipped to [0,1]. Returns null if the fit is missing/unknown.
export function scoreWithFit(fit: PerIndicatorFit | null | undefined, x: number): number | null {
  if (!fit) return null
  const family = FAMILY_BY_KEY.get(fit.key)
  if (!family) return null
  const v = family.model(x, fit.params, fit.stats)
  return Number.isFinite(v) ? clip01(v) : null
}

export function describeFit(fit: PerIndicatorFit | null | undefined): { label: string; formula: string } | null {
  if (!fit) return null
  const family = FAMILY_BY_KEY.get(fit.key)
  if (!family) return null
  return { label: family.label, formula: family.formula(fit.params, fit.stats) }
}

// Evaluate one optimum arm at boundary distance d ≥ 0. The arm handle is a CDF H fitted to
// the observed distances on that side, so the arm score is the renormalized tail share
// (1 − H(d)) / (1 − H(0)): exactly 1 at the plateau boundary, monotonically decreasing with
// distance because every candidate family is a monotone CDF. Returns null when the handle
// is missing or degenerate (H(0) ≈ 1 leaves no resolution) so the caller can fall back.
export function scoreWithArm(fit: PerIndicatorFit | null | undefined, d: number): number | null {
  if (!fit) return null
  const family = FAMILY_BY_KEY.get(fit.key)
  if (!family) return null
  const h0 = family.model(0, fit.params, fit.stats)
  const hd = family.model(Math.max(0, d), fit.params, fit.stats)
  if (!Number.isFinite(h0) || !Number.isFinite(hd)) return null
  const base = 1 - clip01(h0)
  if (base < 0.05) return null
  return clip01((1 - clip01(hd)) / base)
}

// AICc for a least-squares fit under Gaussian residuals: n·ln(RSS/n) + 2k + 2k(k+1)/(n−k−1).
function aicc(n: number, rss: number, k: number): number {
  if (!Number.isFinite(rss) || rss <= 0 || n - k - 1 <= 0) return Infinity
  return n * Math.log(rss / n) + 2 * k + (2 * k * (k + 1)) / (n - k - 1)
}

export interface OptimumArmSelection {
  belowN: number
  aboveN: number
  below: CurveSelection | null // null when the side has too few observations to select
  above: CurveSelection | null
}

// 측별 AICc 선발 (최적범위형): 코호트를 만점 평탄부 [optLow, optHigh]에서 갈라 각 측의
// *경계거리*(아래: optLow − x, 위: x − optHigh)에 같은 11개 후보군 AICc 선발을 독립으로
// 돌린다 — 아래 팔과 위 팔이 서로 다른 함수로 뽑힐 수 있다. 표본이 `minN` 미만인 측은
// 선발하지 않는다(→ 점수화는 그 측을 가우시안 감쇠로 대체).
export function selectOptimumArms(values: number[], optLow: number, optHigh: number, minN = 30): OptimumArmSelection {
  const clean = values.filter((v) => Number.isFinite(v))
  const belowD = clean.filter((v) => v < optLow).map((v) => optLow - v)
  const aboveD = clean.filter((v) => v > optHigh).map((v) => v - optHigh)
  return {
    belowN: belowD.length,
    aboveN: aboveD.length,
    below: belowD.length >= minN ? selectScoringCurve(belowD) : null,
    above: aboveD.length >= minN ? selectScoringCurve(aboveD) : null,
  }
}

// ─── 선발 안정성(2단계): 부트스트랩 재선발 빈도 ──────────────────────────────
// 표본을 복원추출로 재표집해 AICc 선발을 반복하고, 본선발(전체 표본)에서 뽑힌 함수가 다시
// 뽑히는 비율을 센다 — 낮으면 후보 간 AICc 차이가 근소해 선발이 표본에 민감하다는 뜻이다.
// 최적범위형은 측별 팔(아래/위)을 각각 재선발한다. 성능을 위해 표본 n>SUBSAMPLE_CAP이면
// 재표집 크기를 SUBSAMPLE_CAP으로 줄인다(측별 팔은 재표집 뒤 다시 갈라지므로 각 측 표본도
// 그만큼 줄어든다). 결정론적 난수(mulberry32) — 시드가 같으면 결과가 같다.
const SUBSAMPLE_CAP = 400

function stabilityRng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function resampleWithReplacement(source: number[], size: number, rng: () => number): number[] {
  const n = source.length
  const out = new Array<number>(size)
  for (let i = 0; i < size; i += 1) out[i] = source[Math.floor(rng() * n)]
  return out
}

export interface SideStability {
  best: string | null // 본선발(전체 표본)에서 뽑힌 함수 키
  frequency: number // 재표집에서 같은 함수가 다시 뽑힌 비율 [0,1]
  reselected: number // 재선발된 재표집 수
  total: number // 그 측에서 선발이 성립한 재표집 수(분모)
}

export interface StabilityResult {
  b: number // 요청한 재표집 횟수
  resampleN: number // 재표집 크기(서브샘플 상한 적용 후)
  overall: SideStability | null // 상향·하향 지표
  below: SideStability | null // 최적범위형 아래 팔
  above: SideStability | null // 최적범위형 위 팔
}

function summarizeSide(refKey: string | null, keys: (string | null)[]): SideStability | null {
  if (refKey === null) return null
  let reselected = 0
  let total = 0
  for (const key of keys) {
    if (key === null) continue // 그 측이 선발되지 않은 재표집(표본 부족·적합 실패)은 분모에서 제외
    total += 1
    if (key === refKey) reselected += 1
  }
  return { best: refKey, frequency: total > 0 ? reselected / total : 0, reselected, total }
}

export function selectionStability(
  values: number[],
  b = 25,
  seed = 0,
  arms?: { optLow: number; optHigh: number },
): StabilityResult {
  const clean = values.filter((v) => Number.isFinite(v))
  const resampleN = Math.min(clean.length, SUBSAMPLE_CAP)
  const rng = stabilityRng(seed)
  if (arms) {
    const ref = selectOptimumArms(clean, arms.optLow, arms.optHigh)
    const belowRef = ref.below?.best?.key ?? null
    const aboveRef = ref.above?.best?.key ?? null
    const belowKeys: (string | null)[] = []
    const aboveKeys: (string | null)[] = []
    for (let r = 0; r < b; r += 1) {
      const sel = selectOptimumArms(resampleWithReplacement(clean, resampleN, rng), arms.optLow, arms.optHigh)
      belowKeys.push(sel.below?.best?.key ?? null)
      aboveKeys.push(sel.above?.best?.key ?? null)
    }
    return { b, resampleN, overall: null, below: summarizeSide(belowRef, belowKeys), above: summarizeSide(aboveRef, aboveKeys) }
  }
  const refKey = selectScoringCurve(clean).best?.key ?? null
  const keys: (string | null)[] = []
  for (let r = 0; r < b; r += 1) {
    keys.push(selectScoringCurve(resampleWithReplacement(clean, resampleN, rng)).best?.key ?? null)
  }
  return { b, resampleN, overall: summarizeSide(refKey, keys), below: null, above: null }
}

// Fit every usable family to the empirical CDF of `values` and rank by AICc.
export function selectScoringCurve(values: number[]): CurveSelection {
  const clean = values.filter((v) => Number.isFinite(v))
  const n = clean.length
  if (n < 8) return { n, stats: computeStats(clean.length ? clean : [0, 1]), fits: [], best: null }
  const s = computeStats(clean)
  const xs = [...clean].sort((a, b) => a - b)
  const ps = xs.map((_, i) => (i + 0.5) / n) // Hazen plotting position
  const fits: CurveFit[] = []
  for (const family of CURVE_FAMILIES) {
    if (!family.usable(s)) continue
    const { theta, rss, ok } = levenbergMarquardt(family, xs, ps, s)
    const value = aicc(n, rss, family.nparams)
    fits.push({
      key: family.key,
      label: family.label,
      nparams: family.nparams,
      rss,
      aicc: value,
      params: theta,
      formula: family.formula(theta, s),
      ok: ok && Number.isFinite(value),
    })
  }
  fits.sort((a, b) => a.aicc - b.aicc)
  const best = fits.find((f) => f.ok) ?? null
  return { n, stats: s, fits, best }
}

/**
 * 1위·2위 함수로 매긴 점수 차(0–100점, 표본 평균) — 함수 선발 안정성이 낮아도 두 곡선이 거의 같으면 점수에는
 * 영향이 작다는 것을 함께 보이려는 값(2026-11-13). 최적범위형 팔은 경계거리 d에 대한 (1−H(d))/(1−H(0)) 점수로 비교한다.
 */
export function runnerUpGap(sel: CurveSelection | null, values: readonly number[], mode: 'cdf' | 'arm' = 'cdf'): number | null {
  if (!sel?.best) return null
  const second = sel.fits.find((f) => f.ok && f.key !== sel.best?.key)
  if (!second) return null
  const handle = (fit: CurveFit): PerIndicatorFit => ({ key: fit.key, params: fit.params, stats: sel.stats })
  const a = handle(sel.best)
  const b = handle(second)
  let sum = 0
  let n = 0
  for (const v of values) {
    if (!Number.isFinite(v)) continue
    const sa = mode === 'arm' ? scoreWithArm(a, v) : scoreWithFit(a, v)
    const sb = mode === 'arm' ? scoreWithArm(b, v) : scoreWithFit(b, v)
    if (sa === null || sb === null) continue
    sum += Math.abs(sa - sb)
    n += 1
  }
  return n > 0 ? (sum / n) * 100 : null
}
