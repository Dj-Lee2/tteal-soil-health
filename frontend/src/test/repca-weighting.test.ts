import { describe, expect, it } from 'vitest'
import uplandPayload from '../../public/shi-fields-v0.1.json'
import { computeShi, defaultBasisChoices, defaultSpecs, normalizeShiFields, rePcaWeighting, settingsIncludedWeights, type ShiSettings } from '../observed/shi-recompute'
import { EO_MDS } from '../observed/indicator-sets'
import { cohortMedians, diagnoseField } from '../observed/diagnosis'
import { isVersionedShiSettings } from '../observed/shi-frameworks'

const data = normalizeShiFields(uplandPayload)
const eo = data.indicators.map((indicator) => EO_MDS.keys.includes(indicator.key))
const base: ShiSettings = {
  included: eo, weighting: 'repca', integration: 'additive',
  gradeCuts: [...data.gradeCutsDefault], basis: defaultBasisChoices(data), specs: defaultSpecs(data),
}
const nameOf = (i: number) => data.indicators[i].key

describe('PCA 가중(Andrews et al. 2002)', () => {
  it('밭 EO-MDS 10개: 고유값>1 주성분 3개, 누적 51.7%, 연구진 예시와 같은 묶음·가중', () => {
    const r = rePcaWeighting(data, eo)
    expect(r.components).toHaveLength(3)
    expect(r.cumulative).toBeCloseTo(0.517, 3)
    expect(r.components.map((c) => c.members.map(nameOf).sort())).toEqual([
      ['cation_exchange_capacity', 'dehydrogenase_activity', 'ec', 'exchangeable_k', 'organic_matter'],
      ['available_phosphorus', 'beta_glucosidase_activity', 'water_stable_aggregates'],
      ['bulk_density', 'ph'],
    ])
    expect(r.components.map((c) => Number(c.weightPerIndicator.toFixed(3)))).toEqual([0.125, 0.078, 0.071])
    expect(r.weights.reduce((s, w) => s + w, 0)).toBeCloseTo(1, 12)
    // 독립 계산(numpy): 고유값 2.360·1.468·1.345 → w = λ_c / Σ λ_c(i)
    expect(r.components.map((c) => Number(c.eigenvalue.toFixed(3)))).toEqual([2.36, 1.468, 1.345])
  })

  it('SHI = Σ 가중 × 지표 점수로 계산되고, 저장 규칙을 통과하며, 진단도 같은 가중을 쓴다', () => {
    const w = settingsIncludedWeights(data, base)
    expect(w).toEqual(rePcaWeighting(data, eo).weights)
    const result = computeShi(data, base)
    expect(result.weights).toEqual(w)
    expect(result.overall.mean).toBeGreaterThan(0)
    expect(isVersionedShiSettings({ ...base, weightingSemanticsVersion: 'selected-set-v2' })).toBe(true)
    const diag = diagnoseField(data, base, cohortMedians(data))!
    expect(diag.shi).toBeGreaterThan(0)
  })

  it('점수 기준·곡선과 무관하고(측정값으로 계산), 지표가 2개 미만이면 균등이다', () => {
    expect(settingsIncludedWeights(data, { ...base, curve: 'cnd' })).toEqual(settingsIncludedWeights(data, base))
    const one = data.indicators.map((_, i) => i === 0)
    expect(rePcaWeighting(data, one).weights).toEqual([1])
  })
})

describe('PCA 가중 — 지표가 배정되지 않은 주성분', () => {
  it('논 EO-MDS 9개: 고유값>1 주성분 4개 중 지표가 배정된 3개만 가중에 쓰인다', async () => {
    const paddyPayload = (await import('../../public/shi-fields-paddy-v0.1.json')).default
    const paddy = normalizeShiFields(paddyPayload)
    const inc = paddy.indicators.map((indicator) => EO_MDS.keys.includes(indicator.key))
    const r = rePcaWeighting(paddy, inc)
    expect(r.components).toHaveLength(4)
    expect(r.components.filter((c) => c.members.length > 0)).toHaveLength(3)
    expect(r.weights.reduce((s, w) => s + w, 0)).toBeCloseTo(1, 12)
  })
})
