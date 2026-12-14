import { describe, expect, it } from 'vitest'
import { compareWithDefaultTds, isDefaultTdsIndex, bestFiniteIndex } from '../observed/tds-validation'
import { computeShi } from '../observed/shi-recompute'
import { tdsReference } from '../observed/shi-frameworks'
import { alternativeCases, semanticsData as data, semanticsSettings } from './fixtures/tds-semantics'

describe('effective default TDS identity', () => {
  it('matches the reference engine with implicit/explicit linear settings', () => {
    for (const settings of [semanticsSettings(), { ...semanticsSettings(), curve: 'linear' as const }]) {
      expect(isDefaultTdsIndex(data, settings)).toBe(true)
      expect(computeShi(data, settings).indices).toEqual(tdsReference(data).indices)
      expect(compareWithDefaultTds(data, settings, computeShi(data, settings))).toMatchObject({
        kind: 'identity', value: null, display: '해당 없음',
      })
    }
  })

  it.each(alternativeCases)('does not infer identity from selecting all indicators: %s', (_, change) => {
    const settings = change(semanticsSettings())
    const result = computeShi(data, settings)
    expect(isDefaultTdsIndex(data, settings)).toBe(false)
    expect(result.indices).not.toEqual(tdsReference(data).indices)
    const comparison = compareWithDefaultTds(data, settings, result)
    expect(comparison.kind).toBe('alternative')
    expect(comparison.value).not.toBeNull()
    expect(comparison.explanation).toContain('전체지표 대안 설정')
  })

  it('uses effective curves rather than the global label', () => {
    const override = { ...semanticsSettings(), curveOverrides: ['nonlinear' as const, null, null] }
    expect(isDefaultTdsIndex(data, override)).toBe(false)
    expect(isDefaultTdsIndex(data, {
      ...semanticsSettings(), curve: 'nonlinear', curveOverrides: ['linear', 'linear', 'linear'],
    })).toBe(true)
  })

  it('compares actual weights, ignoring inactive sources and honoring equivalent normalized weights', () => {
    expect(isDefaultTdsIndex(data, { ...semanticsSettings(), weightOverrides: { commonality: [1, 2, 4] } })).toBe(true)
    expect(isDefaultTdsIndex(data, {
      ...semanticsSettings(), weighting: 'commonality', weightOverrides: { commonality: [2, 2, 2] },
    })).toBe(true)
  })

  it('ignores grade-only, provenance-only and inactive linear threshold changes', () => {
    const settings = {
      ...semanticsSettings(), gradeCuts: [10, 30, 50, 70], basis: ['literature', 'literature', 'literature'] as const,
    }
    const actual = { ...settings, basis: [...settings.basis], specs: settings.specs.map((s) => ({ ...s, optLow: 0.2 })) }
    expect(isDefaultTdsIndex(data, actual)).toBe(true)
    expect(computeShi(data, actual).indices).toEqual(tdsReference(data).indices)
    expect(computeShi(data, actual).grades).not.toEqual(tdsReference(data).grades)
  })

  it('does not treat perfectly correlated scaled indices or tiny threshold changes as identity', () => {
    const settings = semanticsSettings()
    const scaled = { ...settings, specs: settings.specs.map((s) => ({ ...s, upper: 2 })) }
    expect(compareWithDefaultTds(data, scaled, computeShi(data, scaled))).toMatchObject({ kind: 'alternative', display: '1.000' })
    expect(computeShi(data, scaled).indices).not.toEqual(tdsReference(data).indices)
    const tiny = { ...settings, specs: settings.specs.map((s) => ({ ...s, upper: 1 + Number.EPSILON })) }
    expect(isDefaultTdsIndex(data, tiny)).toBe(false)
  })

  it('includes optimum plateau thresholds in identity', () => {
    const optimumData = { ...data, indicators: data.indicators.map((i) => ({ ...i, direction: 'optimum' as const })) }
    const settings = semanticsSettings()
    expect(isDefaultTdsIndex(optimumData, settings)).toBe(true)
    settings.specs[0] = { ...settings.specs[0], optLow: 0.2 }
    expect(isDefaultTdsIndex(optimumData, settings)).toBe(false)
  })

  it('distinguishes reduced settings and undefined correlation from identity', () => {
    const settings = { ...semanticsSettings(), included: [true, false, false] }
    const result = computeShi(data, settings)
    expect(compareWithDefaultTds(data, settings, result).kind).toBe('reduced')
    const constant = { ...result, indices: result.indices.map(() => 20) }
    expect(compareWithDefaultTds(data, settings, constant)).toMatchObject({ kind: 'reduced', value: null, display: '—' })
    expect(compareWithDefaultTds(data, settings, constant).explanation).toContain('계산할 수 없습니다')
    expect(isDefaultTdsIndex(data, { ...settings, included: [] })).toBe(false)
  })

  it('excludes identity/undefined candidates, supports a leading NaN and preserves first ties', () => {
    expect(bestFiniteIndex([null, NaN, 0.2, 0.9])).toBe(3)
    expect(bestFiniteIndex([null, null, NaN])).toBeNull()
    expect(bestFiniteIndex([])).toBeNull()
    expect(bestFiniteIndex([null, 0, 0])).toBe(1)
  })
})
