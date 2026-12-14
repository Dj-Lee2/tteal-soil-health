import { describe, expect, it } from 'vitest'
import fieldsPayload from '../../public/shi-fields-v0.1.json'
import paddyPayload from '../../public/shi-fields-paddy-v0.1.json'
import { diagnoseField } from '../observed/diagnosis'
import {
  curveFormula, curveName, defaultBasisChoices, defaultSpecs, normalizeShiFields, scoreValue, scoringSpec, usesLiteratureThreshold,
  type CurveFamily, type ShiSettings,
} from '../observed/shi-recompute'

// 2026-11-17 연구자 결정: 문헌 기준 상향·하향 지표(유기물 20 이상·CEC·EC 2 이하·용적밀도)는 어떤 점수 함수에서도
// 만점 기준을 넘으면 만점. 모자란 쪽은 선형=직선, 비선형·CND·AICc=가우시안 감쇠(w = |만점 − 0점 기준|/2).
const upland = normalizeShiFields(fieldsPayload)
const paddy = normalizeShiFields(paddyPayload)
const CURVES: CurveFamily[] = ['linear', 'nonlinear', 'cnd', 'aicc']
const find = (key: string) => {
  const ind = upland.indicators.find((i) => i.key === key)!
  return { ind, spec: scoringSpec(ind, 'literature', ind.literatureSpec!) }
}

describe('문헌 기준 상향·하향 = 만점 기준 이상(이하) 만점', () => {
  it('유기물: 20 이상이면 네 함수 모두 만점, 20 미만은 감점', () => {
    const { ind, spec } = find('organic_matter')
    expect(spec.upper).toBe(20)
    for (const curve of CURVES) {
      for (const v of [20, 25, 38.59, 150]) expect(scoreValue(v, ind.direction, spec, curve)).toBe(1)
      expect(scoreValue(15, ind.direction, spec, curve)).toBeLessThan(1)
      expect(scoreValue(15, ind.direction, spec, curve)).toBeGreaterThan(scoreValue(12, ind.direction, spec, curve))
    }
    // 선형은 예전과 같다: 0점 기준(p5)에서 0
    expect(scoreValue(spec.lower, ind.direction, spec, 'linear')).toBe(0)
    // 비선형·CND·AICc: 0점 기준에서 exp(−2), 만점 기준과 0점 기준 가운데에서 exp(−½)
    for (const curve of ['nonlinear', 'cnd', 'aicc'] as CurveFamily[]) {
      expect(scoreValue(spec.lower, ind.direction, spec, curve)).toBeCloseTo(Math.exp(-2), 9)
      expect(scoreValue((spec.lower + spec.upper) / 2, ind.direction, spec, curve)).toBeCloseTo(Math.exp(-0.5), 9)
    }
  })

  it('EC: 2 이하이면 네 함수 모두 만점(AICc 적합이 있어도 쓰지 않음)', () => {
    const { ind, spec } = find('ec')
    expect(spec.lower).toBe(2)
    const fit = { key: 'weibull', params: [1, 1], stats: { n: 814 } } as never
    for (const curve of CURVES) {
      for (const v of [0.2, 0.55, 2]) expect(scoreValue(v, ind.direction, spec, curve, fit)).toBe(1)
      expect(scoreValue(2.2, ind.direction, spec, curve, fit)).toBeLessThan(1)
    }
  })

  it('관측 분포 기준·최적범위형은 바뀌지 않는다', () => {
    const om = upland.indicators.find((i) => i.key === 'organic_matter')!
    const cohort = scoringSpec(om, 'cohort', om.cohortSpec)
    expect(cohort.literature).toBeUndefined()
    expect(scoreValue(om.cohortMedian!, 'more', cohort, 'nonlinear')).toBeCloseTo(0.5, 9)
    const ph = upland.indicators.find((i) => i.key === 'ph')!
    expect(usesLiteratureThreshold(ph, 'literature')).toBe(false)
    expect(scoringSpec(ph, 'literature', ph.literatureSpec!).literature).toBeUndefined()
  })

  it('논 문헌 기준 상향·하향도 같은 규칙', () => {
    const lits = paddy.indicators.filter((i) => i.literatureSpec && i.direction !== 'optimum')
    expect(lits.length).toBeGreaterThan(0)
    for (const ind of lits) {
      const spec = scoringSpec(ind, 'literature', ind.literatureSpec!, ind.key === 'bulk_density' ? { texture: 'sandy_loam', clay: 10 } : undefined)
      const full = ind.direction === 'more' ? spec.upper : spec.lower
      for (const curve of CURVES) expect(scoreValue(full, ind.direction, spec, curve)).toBe(1)
    }
  })

  it('함수 이름·수식이 만점 평탄을 알린다', () => {
    const { ind, spec } = find('organic_matter')
    expect(curveName(ind.direction, 'nonlinear', null, true)).toBe('상향 문헌 만점 평탄')
    expect(curveName(ind.direction, 'aicc', null, true)).toBe('상향 문헌 만점 평탄 (AICc 적합 안 씀)')
    expect(curveName(ind.direction, 'linear', null, true)).toBe('상향 선형')
    expect(curveFormula(ind.direction, spec, 'cnd')).toContain('s = 1 (x ≥ 20)')
  })

  it('진단: 유기물 20만 넣으면 비선형에서도 100점', () => {
    const base: ShiSettings = {
      included: upland.indicators.map(() => true), specs: defaultSpecs(upland), basis: defaultBasisChoices(upland),
      weighting: 'equal', integration: 'additive', gradeCuts: [20, 40, 60, 80], curve: 'nonlinear',
    }
    const values = upland.indicators.map((i) => (i.key === 'organic_matter' ? 20 : null))
    const result = diagnoseField(upland, base, values)!
    expect(result.perIndicator.find((i) => i.key === 'organic_matter')!.score).toBe(100)
  })
})
