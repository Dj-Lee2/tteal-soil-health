import { describe, expect, it } from 'vitest'
import fields from '../../public/shi-fields-v0.1.json'
import engineIndices from './fixtures/nias-engine-indices.json'
import { normalizeShiFields, computeShi, scoreMatrix, scoreValue, type IndicatorSpec } from '../observed/shi-recompute'
import { niasSettings, updateNiasChoice } from '../observed/nias-preset'
import { isVersionedShiSettings } from '../observed/shi-frameworks'

describe('농과원 동결 프리셋', () => {
  it('계단 경계와 범위 밖을 높은 점수 우선으로 평가한다', () => {
    const spec = { lower: 0, upper: 10, optLow: 0, optHigh: 10, steps: [1, 2, 3, 4, 5] }
    expect(scoreValue(0, 'more', spec, 'step')).toBe(0)
    expect(scoreValue(3, 'more', spec, 'step')).toBe(0.6)
    expect(scoreValue(3, 'less', { ...spec, steps: [5, 4, 3, 2, 1] }, 'step')).toBe(0.6)
    const ranges: IndicatorSpec = { ...spec, stepRanges: { 20: [[4.8, 5.1]], 40: [[5.1, 5.8]], 100: [[5.8, 7]] } }
    expect(scoreValue(5.1, 'optimum', ranges, 'step')).toBe(0.4)
    expect(scoreValue(5.8, 'optimum', ranges, 'step')).toBe(1)
    expect(scoreValue(8, 'optimum', ranges, 'step')).toBe(0)
  })
  it('NRCS 토성이 없거나 식토의 점토 함량이 없으면 그림 1 BD 계단으로 돌아간다', () => {
    const data = normalizeShiFields(fields)
    const bd = data.indicators.findIndex((ind) => ind.key === 'bulk_density')
    const toggled = updateNiasChoice(data, niasSettings(data), 'texture', 'nrcs')
    const defaultScore = scoreMatrix(data, niasSettings(data))[0][bd]
    for (const texture of [null, { texture: 'clay' as const, clay: null }]) {
      const row = { ...data, rawValues: [data.rawValues[0]], textures: [texture], regions: [data.regions[0]] }
      expect(scoreMatrix(row, toggled)[0][bd]).toBe(defaultScore)
    }
  })
  it('814포장 기본값과 선택지 적용을 재현한다', () => {
    const data = normalizeShiFields(fields)
    const settings = niasSettings(data)
    const result = computeShi(data, settings)
    expect(result.overall.mean).toBeCloseTo(47.02, 2)
    expect(result.overall.median).toBeCloseTo(47.97, 2)
    expect(result.includedCount).toBe(10)
    expect(result.regional.map((r) => [r.region, r.mean])).toEqual([['경남',56.2],['전북',49.4],['전남',47.2],['충북',46.9],['경북',44.3],['강원',44.2],['충남',43.9],['경기',43.1]])
    expect(result.grades.map((g) => g.count)).toEqual([14,203,485,112,0])
    expect(result.indices).toHaveLength(engineIndices.length)
    result.indices.forEach((value, index) => expect(Math.abs(value - engineIndices[index]), `포장 ${index}`).toBeLessThan(1e-9))
    expect(computeShi(data, updateNiasChoice(data, settings, 'source', 'recalculated')).overall.mean).not.toBe(result.overall.mean)
    const prior = { ...settings, preset: undefined, niasChoices: undefined, weighting: 'entropy' as const, previousSettings: undefined }
    const swapped = niasSettings(data, undefined, prior)
    expect(updateNiasChoice(data, swapped, 'lower', 'symmetric').previousSettings).toEqual(prior)
    expect(isVersionedShiSettings(JSON.parse(JSON.stringify(swapped)))).toBe(true)
    expect(isVersionedShiSettings(JSON.parse(JSON.stringify(prior)))).toBe(true)
  })
})
