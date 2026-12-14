// 통계 특수함수·재현 가능한 난수·정규성 검정 — 브라우저 분석(병렬분석·KMO/Bartlett·간선 유의성·
// 다변량 이상치·Shapiro–Wilk)이 쓴다. 외부 패키지 없이 표준 근사를 쓰고, 정확도는 테스트에서 scipy 값과 대조한다.

// Lanczos 근사 ln Γ(x), x > 0 (상대오차 ~1e-15).
const LANCZOS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
  -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
]

export function lnGamma(x: number): number {
  if (!(x > 0)) return NaN
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lnGamma(1 - x)
  const z = x - 1
  let sum = LANCZOS[0]
  for (let i = 1; i < LANCZOS.length; i += 1) sum += LANCZOS[i] / (z + i)
  const t = z + LANCZOS.length - 1.5
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(sum)
}

/** 정규화 하부 불완전감마 P(a, x) — 급수(x < a+1)와 Lentz 연분수(그 외). */
export function regularizedGammaP(a: number, x: number): number {
  if (!(a > 0) || !(x >= 0)) return NaN
  if (x === 0) return 0
  if (x < a + 1) {
    let term = 1 / a
    let sum = term
    for (let n = 1; n < 10000; n += 1) {
      term *= x / (a + n)
      sum += term
      if (Math.abs(term) < Math.abs(sum) * 1e-16) break
    }
    return Math.min(1, sum * Math.exp(-x + a * Math.log(x) - lnGamma(a)))
  }
  return Math.max(0, 1 - regularizedGammaQContinued(a, x))
}

function regularizedGammaQContinued(a: number, x: number): number {
  const tiny = 1e-300
  let b = x + 1 - a
  let c = 1 / tiny
  let d = 1 / b
  let h = d
  for (let i = 1; i < 10000; i += 1) {
    const an = -i * (i - a)
    b += 2
    d = an * d + b
    if (Math.abs(d) < tiny) d = tiny
    c = b + an / c
    if (Math.abs(c) < tiny) c = tiny
    d = 1 / d
    const delta = d * c
    h *= delta
    if (Math.abs(delta - 1) < 1e-16) break
  }
  return Math.exp(-x + a * Math.log(x) - lnGamma(a)) * h
}

/** 카이제곱 분포의 상단 꼬리 확률 P(X ≥ x). 꼬리가 작을 때도 상대 정밀도를 지키려고 Q를 직접 계산한다. */
export function chiSquareSf(x: number, df: number): number {
  if (!(df > 0)) return NaN
  if (!(x > 0)) return 1
  const a = df / 2
  const half = x / 2
  if (half < a + 1) return Math.max(0, Math.min(1, 1 - regularizedGammaP(a, half)))
  return Math.max(0, Math.min(1, regularizedGammaQContinued(a, half)))
}

/** 카이제곱 분위수 — 상단 꼬리 확률 upperTail에 해당하는 x(이분법). */
export function chiSquareQuantile(upperTail: number, df: number): number {
  if (!(df > 0) || !(upperTail > 0) || !(upperTail < 1)) return NaN
  let lo = 0
  let hi = Math.max(10, df * 4)
  while (chiSquareSf(hi, df) > upperTail) hi *= 2
  for (let i = 0; i < 300; i += 1) {
    const mid = (lo + hi) / 2
    if (chiSquareSf(mid, df) > upperTail) lo = mid
    else hi = mid
    if (hi - lo < 1e-12 * Math.max(1, hi)) break
  }
  return (lo + hi) / 2
}

// 정규화 불완전베타 I_x(a, b) — Lentz 연분수.
function betaContinuedFraction(x: number, a: number, b: number): number {
  const tiny = 1e-300
  const qab = a + b
  const qap = a + 1
  const qam = a - 1
  let c = 1
  let d = 1 - (qab * x) / qap
  if (Math.abs(d) < tiny) d = tiny
  d = 1 / d
  let h = d
  for (let m = 1; m <= 10000; m += 1) {
    const m2 = 2 * m
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2))
    d = 1 + aa * d
    if (Math.abs(d) < tiny) d = tiny
    c = 1 + aa / c
    if (Math.abs(c) < tiny) c = tiny
    d = 1 / d
    h *= d * c
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2))
    d = 1 + aa * d
    if (Math.abs(d) < tiny) d = tiny
    c = 1 + aa / c
    if (Math.abs(c) < tiny) c = tiny
    d = 1 / d
    const delta = d * c
    h *= delta
    if (Math.abs(delta - 1) < 1e-16) break
  }
  return h
}

export function regularizedBeta(x: number, a: number, b: number): number {
  if (!(a > 0) || !(b > 0) || !(x >= 0) || !(x <= 1)) return NaN
  if (x === 0) return 0
  if (x === 1) return 1
  const front = Math.exp(lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x))
  if (x < (a + 1) / (a + b + 2)) return (front * betaContinuedFraction(x, a, b)) / a
  return 1 - (front * betaContinuedFraction(1 - x, b, a)) / b
}

/** 상관계수 r(표본 n)의 양측 p값 — t = r√((n−2)/(1−r²)), 자유도 n−2. */
export function correlationPValue(r: number, n: number): number {
  if (!(n > 2)) return NaN
  const r2 = Math.min(1, r * r)
  if (r2 >= 1) return 0
  const df = n - 2
  const t2 = (r2 * df) / (1 - r2)
  return Math.max(0, Math.min(1, regularizedBeta(df / (df + t2), df / 2, 0.5)))
}

/** 상보 오차함수 — Numerical Recipes erfcc(어느 구간에서나 상대오차 < 1.2e-7). */
export function erfc(x: number): number {
  const z = Math.abs(x)
  const t = 1 / (1 + 0.5 * z)
  const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418
    + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587
    + t * (-0.82215223 + t * 0.17087277)))))))))
  return x >= 0 ? r : 2 - r
}

/** 표준정규 상단 꼬리 P(Z > z). */
export function normalSf(z: number): number {
  return 0.5 * erfc(z / Math.SQRT2)
}

/** 표준정규 분위수 — Acklam 유리근사(상대오차 1.15e-9). */
export function invNormalCdf(p: number): number {
  if (p === 0) return -Infinity
  if (p === 1) return Infinity
  if (!(p > 0) || !(p < 1)) return NaN
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239]
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1]
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783]
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416]
  const plow = 0.02425
  const phigh = 1 - plow
  if (p < plow) {
    const q = Math.sqrt(-2 * Math.log(p))
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  }
  if (p <= phigh) {
    const q = p - 0.5
    const r = q * q
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
  }
  const q = Math.sqrt(-2 * Math.log(1 - p))
  return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
}

// ── 재현 가능한 난수 ──────────────────────────────────────────────────────────

/** mulberry32 — 32비트 상태, [0, 1) 균등 난수. 같은 seed면 같은 수열(결과 기록에 seed를 남긴다). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 표준정규 난수 — Marsaglia 극좌표법. 두 번째 값은 다음 호출에 쓴다. */
export function seededNormal(random: () => number): () => number {
  let spare: number | null = null
  return () => {
    if (spare !== null) {
      const value = spare
      spare = null
      return value
    }
    let u: number
    let v: number
    let s: number
    do {
      u = random() * 2 - 1
      v = random() * 2 - 1
      s = u * u + v * v
    } while (s >= 1 || s === 0)
    const factor = Math.sqrt((-2 * Math.log(s)) / s)
    spare = v * factor
    return u * factor
  }
}

/** 선형 보간 분위수(numpy 기본 'linear'와 같다). 입력은 오름차순 정렬. */
export function linearQuantile(sorted: number[], p: number): number {
  if (sorted.length === 0) return NaN
  const index = (sorted.length - 1) * p
  const lo = Math.floor(index)
  const hi = Math.min(lo + 1, sorted.length - 1)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (index - lo)
}

/** Wilson 95% 구간 — 선택 빈도처럼 0·1 근처 비율에 쓴다. */
export function wilsonInterval(successes: number, trials: number, z = 1.96): [number, number] {
  if (trials <= 0) return [0, 0]
  const phat = successes / trials
  const denominator = 1 + (z * z) / trials
  const center = (phat + (z * z) / (2 * trials)) / denominator
  const margin = (z * Math.sqrt((phat * (1 - phat)) / trials + (z * z) / (4 * trials * trials))) / denominator
  return [Math.max(0, center - margin), Math.min(1, center + margin)]
}

// ── Shapiro–Wilk ─────────────────────────────────────────────────────────────
// Royston(1995) AS R94 — scipy.stats.shapiro가 쓰는 swilk와 같은 계수·같은 p값 근사(n 3~5000).

function poly(coefficients: number[], x: number): number {
  let result = 0
  for (let i = coefficients.length - 1; i >= 0; i -= 1) result = result * x + coefficients[i]
  return result
}

export interface ShapiroWilk {
  w: number
  p: number
  n: number
}

export const SHAPIRO_MAX_N = 5000

export function shapiroWilk(values: number[]): ShapiroWilk | null {
  const n = values.length
  if (n < 3 || n > SHAPIRO_MAX_N) return null
  const x = [...values].sort((left, right) => left - right)
  const range = x[n - 1] - x[0]
  if (!(range > 0)) return null
  const half = Math.floor(n / 2)
  const a = new Array<number>(half).fill(0)
  if (n === 3) {
    a[0] = Math.SQRT1_2
  } else {
    const m = Array.from({ length: half }, (_, i) => -invNormalCdf((i + 1 - 0.375) / (n + 0.25)))
    const summ2 = 2 * m.reduce((sum, value) => sum + value * value, 0)
    const ssumm2 = Math.sqrt(summ2)
    const rsn = 1 / Math.sqrt(n)
    const a1 = poly([0, 0.221157, -0.147981, -2.07119, 4.434685, -2.706056], rsn) + m[0] / ssumm2
    let start = 1
    let fac: number
    if (n > 5) {
      start = 2
      const a2 = m[1] / ssumm2 + poly([0, 0.042981, -0.293762, -1.752461, 5.682633, -3.582633], rsn)
      fac = Math.sqrt((summ2 - 2 * m[0] * m[0] - 2 * m[1] * m[1]) / (1 - 2 * a1 * a1 - 2 * a2 * a2))
      a[1] = a2
    } else {
      fac = Math.sqrt((summ2 - 2 * m[0] * m[0]) / (1 - 2 * a1 * a1))
    }
    a[0] = a1
    for (let i = start; i < half; i += 1) a[i] = m[i] / fac
  }
  // W = (Σ aᵢ (x₍ₙ₋ᵢ₎ − x₍ᵢ₎))² / Σ(x − x̄)² — 수치 안정을 위해 범위로 나눈 값으로 계산한다.
  const scaled = x.map((value) => (value - x[0]) / range)
  const mean = scaled.reduce((sum, value) => sum + value, 0) / n
  let numerator = 0
  for (let i = 0; i < half; i += 1) numerator += a[i] * (scaled[n - 1 - i] - scaled[i])
  let ss = 0
  for (const value of scaled) ss += (value - mean) * (value - mean)
  const w = Math.min(1, (numerator * numerator) / ss)
  if (n === 3) {
    const p = (6 / Math.PI) * (Math.asin(Math.sqrt(w)) - Math.asin(Math.sqrt(0.75)))
    return { w, p: Math.max(0, Math.min(1, p)), n }
  }
  const w1 = 1 - w
  if (w1 <= 0) return { w, p: 1, n }
  let y = Math.log(w1)
  let mu: number
  let sigma: number
  if (n <= 11) {
    const gamma = poly([-2.273, 0.459], n)
    if (y >= gamma) return { w, p: 0, n }
    y = -Math.log(gamma - y)
    mu = poly([0.544, -0.39978, 0.025054, -6.714e-4], n)
    sigma = Math.exp(poly([1.3822, -0.77857, 0.062767, -0.0020322], n))
  } else {
    const ln = Math.log(n)
    mu = poly([-1.5861, -0.31082, -0.083751, 0.0038915], ln)
    sigma = Math.exp(poly([-0.4803, -0.082676, 0.0030302], ln))
  }
  return { w, p: Math.max(0, Math.min(1, normalSf((y - mu) / sigma))), n }
}
