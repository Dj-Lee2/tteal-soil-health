import { describe, expect, it } from 'vitest'
import distPayload from '../../public/distribution-fields-v0.1.json'
import {
  describe as describeStats,
  kde,
  kurtosis,
  normalizeDistribution,
  preprocess,
  preprocessPipeline,
  recommendPreprocess,
  skewness,
} from '../observed/distribution-stats'
import { runPca } from '../observed/mds-analysis'

describe('distribution stats', () => {
  it('does not let winsorization-created constant columns enter PCA silently', () => {
    const mostlyZero = [...Array(39).fill(0), 100]
    const constant = preprocessPipeline(mostlyZero, 'winsor5', 'none').values
    expect(new Set(constant).size).toBe(1)
    expect(() => runPca([constant, Array.from({ length: 40 }, (_, index) => index)])).toThrow(/변이가 있는 지표/)
  })

  it('matches the scipy-default (bias) skewness and kurtosis', () => {
    // hand-checked against scipy.stats.skew/kurtosis (bias=True)
    expect(skewness([1, 2, 3, 10])).toBeCloseTo(1.0184, 3)
    expect(kurtosis([1, 2, 3, 4, 5])).toBeCloseTo(-1.3, 5)
    expect(skewness([1, 2, 3, 4, 5])).toBeCloseTo(0, 10)
  })

  it('right-skewed data: log and Yeo-Johnson pull skewness toward zero', () => {
    const skewed = [1, 1, 1, 2, 2, 3, 5, 10, 20, 50, 80]
    const before = Math.abs(skewness(skewed))
    const afterLog = Math.abs(preprocess(skewed, 'log').stats.skewness)
    const afterYJ = Math.abs(preprocess(skewed, 'yeojohnson').stats.skewness)
    expect(afterLog).toBeLessThan(before)
    expect(afterYJ).toBeLessThan(afterLog + 0.2)
    expect(afterYJ).toBeLessThan(0.6)
  })

  it('outlier handling reduces heavy-tailed kurtosis', () => {
    const heavy = [...Array(50).fill(5), 1, 2, 8, 9, 200, -150]
    const before = kurtosis(heavy)
    const winsor = preprocess(heavy, 'winsor').stats.kurtosis
    const iqr = preprocess(heavy, 'iqr').stats.kurtosis
    expect(winsor).toBeLessThan(before)
    expect(iqr).toBeLessThan(before)
  })

  it('Box-Cox on a real positive indicator reduces |skewness|', () => {
    const data = normalizeDistribution(distPayload)
    const om = data.find((d) => d.key === 'organic_matter')
    expect(om).toBeTruthy()
    const before = Math.abs(skewness(om!.values))
    const after = Math.abs(preprocess(om!.values, 'boxcox').stats.skewness)
    expect(after).toBeLessThanOrEqual(before)
  })

  it('applies the two stages in order (outlier → transform) and composes them', () => {
    const data = normalizeDistribution(distPayload)
    const om = data.find((d) => d.key === 'available_phosphorus')!.values
    const outlierOnly = preprocessPipeline(om, 'iqr', 'none')
    const transformOnly = preprocessPipeline(om, 'none', 'boxcox')
    const both = preprocessPipeline(om, 'iqr', 'boxcox')
    expect(outlierOnly.outlierNote).toContain('IQR')
    expect(outlierOnly.transformNote).toBeNull()
    expect(transformOnly.transformNote).toContain('Box-Cox')
    // combining the outlier stage changes the result vs transform-only (order matters)
    expect(both.stats.skewness).not.toBe(transformOnly.stats.skewness)
    // the pipeline still tames the right skew
    expect(Math.abs(both.stats.skewness)).toBeLessThan(Math.abs(skewness(om)))
  })

  it('recommends the combo closest to normal (score never worse than baseline)', () => {
    const data = normalizeDistribution(distPayload)
    const ap = data.find((d) => d.key === 'available_phosphorus')!.values
    const rec = recommendPreprocess(ap)
    // recommendation must not be worse than doing nothing, and should improve a skewed indicator
    expect(rec.score).toBeLessThanOrEqual(rec.baselineScore + 1e-9)
    expect(rec.score).toBeLessThan(rec.baselineScore)
    // the recommended combo actually lands near normal
    const applied = preprocessPipeline(ap, rec.outlier, rec.transform)
    expect(Math.abs(applied.stats.skewness)).toBeLessThan(0.6)
  })

  it('supports the added outlier methods (winsor1, IQR3, Z, MAD)', () => {
    const heavy = [...Array(50).fill(5), 1, 2, 8, 9, 200, -150]
    const before = kurtosis(heavy)
    for (const m of ['winsor1', 'iqr3', 'zscore', 'mad'] as const) {
      const r = preprocessPipeline(heavy, m, 'none')
      expect(r.stats.kurtosis).toBeLessThan(before)
      expect(r.outlierNote).toBeTruthy()
    }
  })

  it('trimming drops rows (n shrinks) while winsorizing keeps n', () => {
    const data = normalizeDistribution(distPayload)
    const v = data.find((d) => d.key === 'soil_hardness')!.values
    const trimmed = preprocessPipeline(v, 'trim5', 'none')
    const winsor = preprocessPipeline(v, 'winsor5', 'none')
    expect(trimmed.values.length).toBeLessThan(v.length)
    expect(trimmed.stats.n).toBe(trimmed.values.length)
    expect(winsor.values.length).toBe(v.length)
    expect(trimmed.outlierNote).toContain('절사')
  })

  it('rank-based normal score forces an almost-normal shape', () => {
    const data = normalizeDistribution(distPayload)
    const heavy = data.find((d) => d.key === 'soil_hardness')!.values // strongly right-skewed
    const r = preprocessPipeline(heavy, 'none', 'rankit')
    expect(Math.abs(r.stats.skewness)).toBeLessThan(0.05)
    expect(Math.abs(r.stats.kurtosis)).toBeLessThan(0.3)
  })

  it('does not auto-recommend the rank-based transform (it trivially normalizes)', () => {
    const data = normalizeDistribution(distPayload)
    for (const key of ['available_phosphorus', 'soil_hardness', 'ec']) {
      const rec = recommendPreprocess(data.find((d) => d.key === key)!.values)
      expect(rec.transform).not.toBe('rankit')
    }
  })

  it('KDE density integrates to about 1', () => {
    const data = normalizeDistribution(distPayload)
    const grid = kde(data.find((d) => d.key === 'ph')!.values, 200)
    const dx = grid[1].x - grid[0].x
    const area = grid.reduce((s, p) => s + p.y, 0) * dx
    expect(area).toBeGreaterThan(0.9)
    expect(area).toBeLessThan(1.1)
  })

  it('loads all 22 candidate indicators including 공극률', () => {
    const data = normalizeDistribution(distPayload)
    expect(data).toHaveLength(22)
    const porosity = data.find((d) => d.key === 'porosity')
    expect(porosity?.displayName).toBe('공극률')
    expect(porosity?.values.length).toBeGreaterThan(0)
    expect(describeStats(porosity!.values).n).toBe(porosity!.values.length)
  })

  it('변환 → 이상치 순서는 울타리를 변환 척도에서 계산해 오른쪽 꼬리를 덜 자른다', () => {
    // 결정적 로그정규 표본(분위수 기반)
    const n = 400
    const lognormal = Array.from({ length: n }, (_, i) => {
      const p = (i + 0.5) / n
      const z = Math.sqrt(2) * inverseErf(2 * p - 1)
      return Math.exp(0.9 * z + 2)
    })
    const outlierFirst = preprocessPipeline(lognormal, 'iqr', 'log', 'outlier_first')
    const transformFirst = preprocessPipeline(lognormal, 'iqr', 'log', 'transform_first')
    const logged = lognormal.map(Math.log)
    const changedFirst = outlierFirst.values.filter((v, i) => Math.abs(v - logged[i]) > 1e-12).length
    const changedSecond = transformFirst.values.filter((v, i) => Math.abs(v - logged[i]) > 1e-12).length
    expect(changedFirst).toBeGreaterThan(changedSecond * 3)
    expect(transformFirst.outlierNote).toContain('변환 척도')
    // 한 단계만 쓰면 순서와 무관
    expect(preprocessPipeline(lognormal, 'none', 'log', 'transform_first').values)
      .toEqual(preprocessPipeline(lognormal, 'none', 'log').values)
  })

  it('추천은 절사·log10을 고르지 않고, 기본은 예전과 같은 이상치 → 변환 추천을 돌려준다', () => {
    // 예전 판(8209c81)이 같은 자료에 낸 추천 — 기본 추천이 바뀌면 같은 자료의 PCA 입력이 달라진다.
    const previous: Record<string, [string, string]> = {"soil_hardness":["winsor1","boxcox"],"porosity":["zscore","boxcox"],"water_stable_aggregates":["none","cbrt"],"water_holding_capacity":["mad","boxcox"],"bulk_density":["mad","yeojohnson"],"ec":["mad","boxcox"],"ph":["none","yeojohnson"],"cation_exchange_capacity":["iqr","boxcox"],"organic_matter":["iqr3","yeojohnson"],"available_phosphorus":["none","boxcox"],"total_nitrogen":["mad","boxcox"],"exchangeable_na":["winsor1","boxcox"],"exchangeable_mg":["none","boxcox"],"exchangeable_k":["none","boxcox"],"exchangeable_ca":["mad","yeojohnson"],"ap_activity":["none","boxcox"],"dehydrogenase_activity":["none","boxcox"],"urease_activity":["none","boxcox"],"beta_glucosidase_activity":["none","log"],"microbial_biomass_nitrogen":["none","boxcox"],"microbial_biomass_carbon":["iqr3","boxcox"],"soil_respiration":["mad","boxcox"]}
    const data = normalizeDistribution(distPayload)
    let transformFirst = 0
    for (const indicator of data) {
      const rec = recommendPreprocess(indicator.values)
      expect(rec.order).toBe('outlier_first')
      expect([rec.outlier, rec.transform]).toEqual(previous[indicator.key])
      const wide = recommendPreprocess(indicator.values, { includeTransformFirst: true })
      expect(wide.outlier.startsWith('trim')).toBe(false)
      expect(wide.transform).not.toBe('log10')
      expect(wide.score).toBeLessThanOrEqual(rec.score + 1e-9)
      if (wide.order === 'transform_first') {
        transformFirst += 1
        expect(wide.outlier).not.toBe('none')
        expect(wide.transform).not.toBe('none')
      }
    }
    expect(transformFirst).toBeGreaterThan(0)
  }, 60_000)
})

// 표준정규 분위수용 erf 역함수(Giles 근사, 테스트 자료 생성에만 쓴다).
function inverseErf(x: number): number {
  const w = -Math.log((1 - x) * (1 + x))
  let p: number
  if (w < 5) {
    const t = w - 2.5
    p = 2.81022636e-08
    for (const c of [3.43273939e-07, -3.5233877e-06, -4.39150654e-06, 0.00021858087, -0.00125372503, -0.00417768164, 0.246640727, 1.50140941]) p = c + p * t
  } else {
    const t = Math.sqrt(w) - 3
    p = -0.000200214257
    for (const c of [0.000100950558, 0.00134934322, -0.00367342844, 0.00573950773, -0.0076224613, 0.00943887047, 1.00167406, 2.83297682]) p = c + p * t
  }
  return p * x
}
