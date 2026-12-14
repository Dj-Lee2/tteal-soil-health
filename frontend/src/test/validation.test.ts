import { describe, expect, it } from 'vitest'
import { computeShi, type FieldIndicator, type ShiFields, type ShiSettings } from '../observed/shi-recompute'
import { seededRandom } from '../observed/stat-dist'
import {
  compareFrameworks,
  correlationMatrix,
  domainContributions,
  equalWeightSensitivity,
  externalCorrelation,
  externalValidation,
  fixedVsEqualWeights,
  gradeAgreement,
  gradeIndices,
  managementDifference,
  managementLabels,
  measurementStability,
  measurementStabilityAsync,
  midranks,
  organicYears,
  organicYearsAtHarvest,
  pc1Contribution,
  perturbFields,
  spearman,
  summarizeIndices,
  withinGroupPercentiles,
} from '../observed/validation'

// 합성 시험 자료(실제 연구자료 아님): 3영역 4지표, 60포장, 2권역.
function indicator(key: string, domain: string, direction: FieldIndicator['direction'], lower: number, upper: number): FieldIndicator {
  const spec = { lower, upper, optLow: lower, optHigh: upper }
  return {
    key, displayName: key, domain, direction, defaultBasis: 'literature', cohortSpec: spec, literatureSpec: spec,
    literatureNote: null, evidence: [], cohortMin: lower, cohortMax: upper, cohortP5: lower, cohortP95: upper,
  }
}

function syntheticFields(rows = 60): ShiFields {
  const rng = seededRandom(7)
  const rawValues = Array.from({ length: rows }, () => {
    const health = rng()
    return [10 + 40 * health + 5 * rng(), 1.6 - 0.5 * health + 0.05 * rng(), 5 + 20 * rng(), 20 + 100 * health + 20 * rng()]
  })
  return {
    fields: rows,
    regionsCount: 2,
    indicators: [
      indicator('om', 'chemical', 'more', 10, 55),
      indicator('bd', 'physical', 'less', 1.1, 1.65),
      indicator('cec', 'chemical', 'more', 5, 25),
      indicator('dha', 'biological', 'more', 20, 140),
    ],
    weightingSchemes: { equal: [1, 1, 1, 1] },
    gradeCutsDefault: [20, 40, 60, 80],
    regions: rawValues.map((_, i) => (i % 2 ? '가' : '나')),
    rawValues,
    referenceMean: 0,
    methodNote: '',
    contentSha256: '',
    sourceSha256: '',
    referenceVersion: null,
  }
}

const data = syntheticFields()
const settings: ShiSettings = {
  included: [true, true, true, true],
  weighting: 'equal',
  integration: 'additive',
  gradeCuts: [20, 40, 60, 80],
  basis: data.indicators.map(() => 'literature'),
  specs: data.indicators.map((i) => ({ ...i.cohortSpec })),
  curve: 'linear',
}

describe('Spearman 순위 상관', () => {
  it('동순위는 평균 순위를 받는다', () => {
    expect(midranks([10, 20, 20, 30])).toEqual([1, 2.5, 2.5, 4])
    expect(midranks([5, 5, 5])).toEqual([2, 2, 2])
  })

  it('단조 변환에 불변이고 역순이면 −1이다', () => {
    const a = [1, 2, 3, 4, 5, 6]
    expect(spearman(a, a.map((v) => v ** 3))).toBeCloseTo(1, 12)
    expect(spearman(a, [...a].reverse())).toBeCloseTo(-1, 12)
  })

  it('동순위가 있는 값은 scipy.stats.spearmanr와 같다', () => {
    // scipy.stats.spearmanr([1,2,2,3,4],[2,1,3,3,5]).statistic = 0.7631578947...
    expect(spearman([1, 2, 2, 3, 4], [2, 1, 3, 3, 5])).toBeCloseTo(0.763157894736842, 10)
  })

  it('변동이 없거나 3쌍 미만이면 NaN, 비유한 짝은 뺀다', () => {
    expect(spearman([1, 1, 1], [1, 2, 3])).toBeNaN()
    expect(spearman([1, 2], [1, 2])).toBeNaN()
    expect(spearman([1, 2, NaN, 3, 4], [1, 2, 9, 3, 4])).toBeCloseTo(1, 12)
  })
})

describe('등급 교차표', () => {
  it('5×5 교차표와 같은 등급·한 등급 이내 비율, κ', () => {
    const a = [0, 1, 2, 3, 4, 4]
    const b = [0, 1, 3, 3, 2, 4]
    const g = gradeAgreement(a, b)
    expect(g.table).toHaveLength(5)
    expect(g.table.every((row) => row.length === 5)).toBe(true)
    expect(g.table[2][3]).toBe(1)
    expect(g.table[4][2]).toBe(1)
    expect(g.table.flat().reduce((s, v) => s + v, 0)).toBe(6)
    expect(g.exact).toBeCloseTo(4 / 6, 12)
    expect(g.withinOne).toBeCloseTo(5 / 6, 12)
    expect(gradeAgreement(a, a).kappa).toBeCloseTo(1, 12)
  })

  it('요약은 평균·중앙값·등급 분포를 낸다', () => {
    const s = summarizeIndices([10, 30, 50, 70, 90], [0, 1, 2, 3, 4])
    expect(s.mean).toBe(50)
    expect(s.median).toBe(50)
    expect(s.p25).toBe(30)
    expect(s.grades).toEqual([1, 1, 1, 1, 1])
  })

  it('자기 자신과 비교하면 ρ=1, 일치 100%, 차이 0', () => {
    const r = computeShi(data, settings)
    const grades = gradeIndices(r.indices, settings)
    const cmp = compareFrameworks({ indices: r.indices, grades }, { indices: r.indices, grades })
    expect(cmp.rho).toBeCloseTo(1, 12)
    expect(cmp.agreement.exact).toBe(1)
    expect(cmp.meanDiff).toBe(0)
    const m = correlationMatrix([r.indices, r.indices.map((v) => -v)])
    expect(m[0][0]).toBe(1)
    expect(m[0][1]).toBeCloseTo(-1, 12)
  })
})

describe('가중 민감도와 영역·PC1 기여', () => {
  it('이미 균등 가중이면 균등 가중 민감도는 ρ=1·일치 100%', () => {
    const s = equalWeightSensitivity(data, settings)
    expect(s.rho).toBeCloseTo(1, 12)
    expect(s.agreement.exact).toBe(1)
  })

  it('균등이 아닌 가중이면 지수가 달라진다', () => {
    const skewed = { ...settings, weighting: 'commonality' as const, weightOverrides: { commonality: [0.7, 0.1, 0.1, 0.1] } }
    const s = equalWeightSensitivity(data, skewed)
    expect(s.rho).toBeLessThan(1)
    expect(s.equalIndices).toEqual(computeShi(data, settings).indices)
  })

  it('균등 vs 고정 가중: 고정 가중이 없는 지표가 있으면 null, 있으면 두 계산을 비교한다', () => {
    expect(fixedVsEqualWeights(data, settings)).toBeNull()
    const keys = ['organic_matter', 'bulk_density', 'cation_exchange_capacity', 'dehydrogenase_activity']
    const named: ShiFields = { ...data, indicators: data.indicators.map((ind, i) => ({ ...ind, key: keys[i] })) }
    const cmp = fixedVsEqualWeights(named, settings)!
    expect(cmp.equalIndices).toEqual(computeShi(named, settings).indices)
    expect(cmp.rho).toBeGreaterThan(0.9)
    expect(cmp.rho).toBeLessThan(1)
    expect(cmp.agreement.n).toBe(named.rawValues.length)
  })

  it('영역 기여는 평균·분산 몫 모두 합 1이고, 비가법 통합이면 null', () => {
    const r = computeShi(data, settings)
    const parts = domainContributions(data, settings, r)!
    expect(parts.map((p) => p.domain).sort()).toEqual(['biological', 'chemical', 'physical'])
    expect(parts.reduce((s, p) => s + p.meanShare, 0)).toBeCloseTo(1, 10)
    expect(parts.reduce((s, p) => s + p.varianceShare, 0)).toBeCloseTo(1, 10)
    expect(parts.find((p) => p.domain === 'chemical')!.weight).toBeCloseTo(0.5, 12)
    expect(domainContributions(data, { ...settings, integration: 'nemerow' }, computeShi(data, { ...settings, integration: 'nemerow' }))).toBeNull()
  })

  it('PC1 기여는 0–1 설명분산과 SHI와 양의 방향 ρ를 낸다', () => {
    const pc = pc1Contribution(data, settings, computeShi(data, settings))!
    expect(pc.varianceRatio).toBeGreaterThan(0)
    expect(pc.varianceRatio).toBeLessThanOrEqual(1)
    expect(pc.rho).toBeGreaterThan(0.5)
    expect(pc.loadings).toHaveLength(4)
  })
})

describe('측정 안정성 Monte Carlo', () => {
  it('교란은 원자료를 바꾸지 않고, 같은 시드면 같은 값이다', () => {
    const before = JSON.stringify(data.rawValues)
    const a = perturbFields(data, 0.1, 42)
    const b = perturbFields(data, 0.1, 42)
    expect(JSON.stringify(data.rawValues)).toBe(before)
    expect(a.rawValues).toEqual(b.rawValues)
    expect(a.rawValues).not.toEqual(data.rawValues)
  })

  it('곱셈 정규 오차의 상대 표준편차는 CV에 가깝다', () => {
    const one: ShiFields = { ...data, rawValues: Array.from({ length: 4000 }, () => [1, 1, 1, 1]) }
    const ratios = perturbFields(one, 0.1, 3).rawValues.flat()
    const m = ratios.reduce((s, v) => s + v, 0) / ratios.length
    const sd = Math.sqrt(ratios.reduce((s, v) => s + (v - m) ** 2, 0) / (ratios.length - 1))
    expect(m).toBeCloseTo(1, 2)
    expect(sd).toBeGreaterThan(0.095)
    expect(sd).toBeLessThan(0.105)
  })

  it('결정론적이고, CV가 크면 등급 변화와 평균 차이가 커진다', () => {
    const s5 = measurementStability(data, settings, 0.05, 30)
    const again = measurementStability(data, settings, 0.05, 30)
    const s10 = measurementStability(data, settings, 0.1, 30)
    expect(again).toEqual(s5)
    expect(s5.reps).toBe(30)
    expect(s5.changeRate.mean).toBeGreaterThanOrEqual(0)
    expect(s5.changeRate.p2_5).toBeLessThanOrEqual(s5.changeRate.p97_5)
    expect(s10.changeRate.mean).toBeGreaterThan(s5.changeRate.mean)
    expect(s10.meanAbsDiff).toBeGreaterThan(s5.meanAbsDiff)
  })

  it('비동기 계산은 동기와 같은 값이고 진행을 알리며 중단할 수 있다', async () => {
    const progress: number[] = []
    const async5 = await measurementStabilityAsync(data, settings, 0.05, { reps: 30, onProgress: (d) => progress.push(d) })
    expect(async5).toEqual(measurementStability(data, settings, 0.05, 30))
    expect(progress.at(-1)).toBe(30)
    const controller = new AbortController()
    controller.abort()
    await expect(measurementStabilityAsync(data, settings, 0.05, { reps: 30, signal: controller.signal })).rejects.toThrow()
  })
})

describe('외부 준거(선택)', () => {
  it('작물 안 백분위는 n≥15 묶음에만 매기고 나머지는 NaN', () => {
    const values = Array.from({ length: 20 }, (_, i) => i)
    const crops = values.map((_, i) => (i < 15 ? '고추' : '배추'))
    const pct = withinGroupPercentiles(values, crops)
    expect(pct.slice(0, 15).every(Number.isFinite)).toBe(true)
    expect(pct.slice(15).every(Number.isNaN)).toBe(true)
    expect(pct[0]).toBeCloseTo((0.5 / 15) * 100, 12)
    expect(pct[14]).toBeCloseTo((14.5 / 15) * 100, 12)
  })

  it('유기 연수는 기준 연도에서 뺀 값, 미래 연도는 NaN', () => {
    expect(organicYears([2010, 2020, 2030, NaN], 2025)).toEqual([15, 5, NaN, NaN])
  })

  it('수확·조사연도가 있으면 행별로 유기 경과연수를 계산하고 무표기면 올해를 쓴다', () => {
    expect(organicYearsAtHarvest([2010, 2020, 2030], [2020, 2019, 2035], 2026)).toEqual([10, NaN, NaN])
    expect(organicYearsAtHarvest([2010, 2020], null, 2026)).toEqual([16, 6])
  })

  it('관리 이력 있음/없음 또는 범주별 평균 차이와 순열 p는 결정론적이며 표본 부족은 숨긴다', () => {
    const shi = Array.from({ length: 60 }, (_, i) => i < 30 ? 30 + i / 10 : 70 + i / 10)
    const labels = managementLabels({ kind: 'numeric', column: '투입량', values: shi.map((_, i) => i < 30 ? 0 : 10), blankRows: 0, invalidRows: [] })
    expect(labels.slice(0, 2)).toEqual(['없음', '없음'])
    const a = managementDifference(shi, labels, 499)
    expect(managementDifference(shi, labels, 499)).toEqual(a)
    expect(a.status).toBe('ok')
    if (a.status === 'ok') {
      expect(a.groups).toHaveLength(2)
      expect(a.groups[0].mean).toBeCloseTo(31.45)
      expect(a.difference).toBeCloseTo(43)
      expect(a.p).toBe(1 / 500)
    }
    expect(managementDifference(shi, labels.map((v, i) => i < 32 ? null : v)).status).toBe('skipped')
    expect(managementLabels({ kind: 'categorical', column: '피복', values: ['예', '아니요', '밀', null], blankRows: 1 })).toEqual(['있음', '없음', '밀', null])
  })

  it('n<30이면 계산하지 않는다', () => {
    const r = externalCorrelation(Array.from({ length: 29 }, (_, i) => i), Array.from({ length: 29 }, (_, i) => i))
    expect(r.status).toBe('skipped')
  })

  it('순열 p는 고정 시드로 재현되고, 강한 관계는 작고 무관하면 크다', () => {
    const rng = seededRandom(11)
    const x = Array.from({ length: 60 }, () => rng())
    const strong = externalCorrelation(x, x.map((v) => v * 2 + 0.01 * rng()), 499)
    expect(strong.status).toBe('ok')
    if (strong.status === 'ok') {
      expect(strong.rho).toBeGreaterThan(0.99)
      expect(strong.p).toBeCloseTo(1 / 500, 12)
      expect(strong.seed).toBe(2000)
    }
    const noise = Array.from({ length: 60 }, () => rng())
    const weak1 = externalCorrelation(x, noise, 499)
    const weak2 = externalCorrelation(x, noise, 499)
    expect(weak1).toEqual(weak2)
    if (weak1.status === 'ok') expect(weak1.p).toBeGreaterThan(0.01)
  })

  it('외부 자료 묶음: 작물 보정 여부와 연수 상관을 함께 낸다', () => {
    const shi = computeShi(data, settings).indices
    const v = externalValidation(shi, {
      criterion: shi.map((s) => s * 3),
      crop: shi.map((_, i) => (i % 2 ? '가' : '나')),
      organicStartYear: shi.map((_, i) => 2000 + (i % 20)),
      referenceYear: 2025,
    })
    expect(v.cropAdjusted).toBe(true)
    expect(v.criterion?.status).toBe('ok')
    expect(v.organicYears?.status).toBe('ok')
    expect(externalValidation(shi, {})).toEqual({ criterion: null, cropAdjusted: false, organicYears: null })
  })
})
