import { describe, expect, it } from 'vitest'
import { diagnoseField, percentileWithin } from '../observed/diagnosis'
import { DEFAULT_GRADE_CUTS, type ShiFields, type ShiSettings } from '../observed/shi-recompute'

// Independent rank oracle: ascending raw values with a linear [0, 1] score.
// No production score/percentile function is used to construct expected ranks.
const spec = { lower: 0, upper: 1, optLow: 0, optHigh: 1 }
function fixture(reference: number[]): { data: ShiFields; settings: ShiSettings } {
  const data: ShiFields = {
    fields: reference.length, regionsCount: 1, regions: reference.map(() => '합성'),
    rawValues: reference.map((value) => [value, 0.8]),
    indicators: ['a', 'b'].map((key) => ({
      key, displayName: key, domain: 'physical', direction: 'more', defaultBasis: 'cohort',
      cohortSpec: spec, literatureSpec: null, literatureNote: null, evidence: [],
      cohortMin: 0, cohortMax: 1, cohortP5: 0, cohortP95: 1,
    })),
    weightingSchemes: { equal: [1, 1] }, gradeCutsDefault: DEFAULT_GRADE_CUTS,
    referenceMean: 0, methodNote: 'synthetic precision regression',
    contentSha256: '', sourceSha256: '', referenceVersion: null,
  }
  const settings: ShiSettings = {
    included: [true, false], weighting: 'equal', integration: 'additive',
    gradeCuts: DEFAULT_GRADE_CUTS, basis: ['cohort', 'cohort'], specs: [spec, spec],
  }
  return { data, settings }
}

describe('SCI-05: diagnosis ranks use unrounded field indices', () => {
  it.each([
    // 중간 순위 백분위(11-13): (낮은 수 + 같은 수의 ½) / N
    [0.50003999, 0],
    [0.50004, 25],
    [0.50004001, 50],
    [0.89999999, 50],
    [0.9, 75],
  ])('input %s has percentile %s despite display rounding', (value, expected) => {
    const { data, settings } = fixture([0.50004, 0.9])
    const result = diagnoseField(data, settings, [value, null])!
    expect(result.percentile).toBe(expected)
    expect(result.shi).toBe(value < 0.8 ? 50 : 90)
    expect(result.partial).toBe(false)
  })

  it('counts all exact ties, but not a higher score in the same rounding bin', () => {
    const { data, settings } = fixture([0.50004, 0.50004, 0.50006, 0.9])
    expect(diagnoseField(data, settings, [0.50004, null])?.percentile).toBe(25)
    expect(diagnoseField(data, settings, [0.50006, null])?.percentile).toBe(62.5)
  })

  it.each([[0, 12.5], [1, 87.5]])('mid-rank endpoint percentile %s', (value, expected) => {
    const { data, settings } = fixture([0, 0.50004, 0.9, 1])
    expect(diagnoseField(data, settings, [value, null])?.percentile).toBe(expected)
  })

  it('uses the same restricted subset for partial-input self comparison', () => {
    const { data, settings } = fixture([0.50004, 0.9])
    const result = diagnoseField(data, { ...settings, included: [true, true] }, [0.50004, null])!
    expect(result.percentile).toBe(25) // 중간 순위: (낮은 0 + 같은 1의 ½) / 2
    expect(result.partial).toBe(true)
    expect(result.usedCount).toBe(1)
    expect(result.selectedCount).toBe(2)
    expect(result.shi).toBe(50)
    expect(result.referenceMean).toBe(70)
  })

  it('uses the mid-rank percentile definition, bounded and undefined without a reference', () => {
    expect(percentileWithin([0.50004, 0.9], 0.50004)).toBe(25)
    expect(percentileWithin([1, 2, 2, 3], 2)).toBe(50)
    expect(percentileWithin([0.50004, 0.9], 0)).toBe(0)
    expect(percentileWithin([0.50004, 0.9], 1)).toBe(100)
    expect(percentileWithin([], 0.5)).toBeNaN()
    expect(percentileWithin([0.5], NaN)).toBeNaN()
  })
})
