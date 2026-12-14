import { describe, expect, it } from 'vitest'
import fieldsPayload from '../../public/shi-fields-v0.1.json'
import objectiveReference from './fixtures/objective-weights-reference.json'
import { selectOptimumArms, selectScoringCurve, type CurveSelection, type PerIndicatorFit } from '../observed/curve-fitting'
import { diagnoseField } from '../observed/diagnosis'
import {
  basisLabel,
  computeShi,
  criticWeights,
  entropyWeights,
  gradeSpread,
  settingsIncludedWeights,
  curveFormula,
  curveName,
  DEFAULT_GRADE_CUTS,
  defaultBasisChoices,
  defaultSpecs,
  effectiveCurve,
  normalizeShiFields,
  normalizedIncludedWeights,
  pcaWeights,
  sanitizeCuts,
  scoreValue,
  specForBasis,
  type ShiSettings,
} from '../observed/shi-recompute'

const data = normalizeShiFields(fieldsPayload)

function defaultSettings(): ShiSettings {
  return {
    included: data.indicators.map(() => true),
    weighting: 'equal',
    integration: 'additive',
    gradeCuts: DEFAULT_GRADE_CUTS,
    basis: defaultBasisChoices(data),
    specs: defaultSpecs(data),
  }
}

describe('SHI recompute engine', () => {
  it('reproduces the published provisional SHI with the default method', () => {
    const result = computeShi(data, defaultSettings())
    expect(result.overall.n).toBe(814)
    expect(result.overall.mean).toBeCloseTo(data.referenceMean, 1)
    expect(result.overall.mean).toBeCloseTo(53.77, 1) // v0.2 NRCS 토성별 용적밀도
    const grades = Object.fromEntries(result.grades.map((g) => [g.label, g.count]))
    expect(grades['보통']).toBe(545)
    expect(grades['높음']).toBe(206)
    expect(grades['낮음']).toBe(62)
    expect(grades['매우 낮음']).toBe(1)
    expect(grades['매우 높음']).toBe(0)
  })

  it('scores the three curve directions like the engine', () => {
    expect(scoreValue(6.5, 'more', { lower: 6, upper: 7, optLow: 6, optHigh: 7 })).toBeCloseTo(0.5, 5)
    expect(scoreValue(6.5, 'less', { lower: 6, upper: 7, optLow: 6, optHigh: 7 })).toBeCloseTo(0.5, 5)
    // optimum: plateau=1, outside ramp
    expect(scoreValue(6.5, 'optimum', { lower: 5, upper: 8, optLow: 6, optHigh: 7 })).toBe(1)
    expect(scoreValue(5.5, 'optimum', { lower: 5, upper: 8, optLow: 6, optHigh: 7 })).toBeCloseTo(0.5, 5)
    expect(scoreValue(4, 'optimum', { lower: 5, upper: 8, optLow: 6, optHigh: 7 })).toBe(0)
  })

  it('treats the optimum range as full score in every curve family', () => {
    const spec = { lower: 5, upper: 8, optLow: 6, optHigh: 7 }
    for (const c of ['linear', 'nonlinear', 'cnd', 'aicc'] as const) {
      // the whole plateau scores exactly 1 (만점), not just its midpoint
      expect(scoreValue(6, 'optimum', spec, c, null)).toBe(1)
      expect(scoreValue(6.5, 'optimum', spec, c, null)).toBe(1)
      expect(scoreValue(7, 'optimum', spec, c, null)).toBe(1)
      // outside the plateau the score declines monotonically on both sides
      const below = scoreValue(5.5, 'optimum', spec, c, null)
      const above = scoreValue(7.5, 'optimum', spec, c, null)
      expect(below).toBeLessThan(1)
      expect(above).toBeLessThan(1)
      expect(scoreValue(5.2, 'optimum', spec, c, null)).toBeLessThan(below)
      expect(scoreValue(7.8, 'optimum', spec, c, null)).toBeLessThan(above)
    }
    // the card formula states the plateau for the gaussian families too
    expect(curveFormula('optimum', spec, 'cnd')).toContain('s = 1 (6 ≤ x ≤ 7)')
    expect(curveFormula('optimum', spec, 'nonlinear')).toContain('s = 1 (6 ≤ x ≤ 7)')
    expect(curveFormula('optimum', spec, 'aicc')).toContain('s = 1 (6 ≤ x ≤ 7)')
  })

  it('supports nonlinear (Yuan) and CND scoring families', () => {
    const spec = { lower: 0, upper: 10, optLow: 4, optHigh: 6 }
    // sigmoid at the inflection x0 = midpoint → 0.5; CND at μ = midpoint → Φ(0) = 0.5
    expect(scoreValue(5, 'more', spec, 'nonlinear')).toBeCloseTo(0.5, 6)
    expect(scoreValue(5, 'less', spec, 'nonlinear')).toBeCloseTo(0.5, 6)
    expect(scoreValue(5, 'more', spec, 'cnd')).toBeCloseTo(0.5, 6)
    expect(scoreValue(5, 'less', spec, 'cnd')).toBeCloseTo(0.5, 6)
    // every family stays in [0,1]
    for (const c of ['linear', 'nonlinear', 'cnd'] as const) {
      for (const x of [-3, 0, 2, 5, 8, 20]) {
        const s = scoreValue(x, 'more', spec, c)
        expect(s).toBeGreaterThanOrEqual(0)
        expect(s).toBeLessThanOrEqual(1)
      }
    }
    const base = computeShi(data, defaultSettings())
    const nl = computeShi(data, { ...defaultSettings(), curve: 'nonlinear' })
    const cnd = computeShi(data, { ...defaultSettings(), curve: 'cnd' })
    expect(nl.overall.mean).toBeGreaterThan(0)
    expect(nl.overall.mean).toBeLessThan(100)
    expect(cnd.overall.mean).toBeGreaterThan(0)
    expect(cnd.overall.mean).toBeLessThan(100)
    expect(nl.overall.mean).not.toBe(base.overall.mean)
    expect(cnd.overall.mean).not.toBe(base.overall.mean)
  })

  it('changes the index when a threshold moves (the core interactive capability)', () => {
    const base = computeShi(data, defaultSettings())
    const specs = defaultSpecs(data)
    // widen every optimum plateau and push every more/less target — the index must move
    const bumped = specs.map((s) => ({ lower: s.lower, upper: s.upper * 1.2 + 1, optLow: s.optLow, optHigh: s.optHigh }))
    const moved = computeShi(data, { ...defaultSettings(), specs: bumped })
    expect(moved.overall.mean).not.toBe(base.overall.mean)
  })

  it('switches an indicator between literature and observed-cohort basis', () => {
    const litIdx = data.indicators.findIndex((i) => i.literatureSpec)
    expect(litIdx).toBeGreaterThanOrEqual(0)
    const ind = data.indicators[litIdx]
    const litSpec = specForBasis(ind, 'literature')
    const cohortSpec = specForBasis(ind, 'cohort')
    expect(litSpec).not.toEqual(cohortSpec)
    const base = computeShi(data, defaultSettings())
    const specs = defaultSpecs(data)
    specs[litIdx] = cohortSpec
    const swapped = computeShi(data, { ...defaultSettings(), specs })
    expect(swapped.overall.mean).not.toBe(base.overall.mean)
    expect(basisLabel('literature')).toBe('문헌 기준')
    expect(basisLabel('cohort')).toBe('관측 분포 기준')
  })

  it('derives PCA-based weights (commonality, variance-ratio) that sum to 1', () => {
    const w = pcaWeights(data.rawValues, data.indicators.length)
    const sum = (a: number[]) => a.reduce((s, v) => s + v, 0)
    expect(w.commonality).toHaveLength(data.indicators.length)
    expect(w.variance_ratio).toHaveLength(data.indicators.length)
    expect(sum(w.commonality)).toBeCloseTo(1, 6)
    expect(sum(w.variance_ratio)).toBeCloseTo(1, 6)
    expect(w.commonality.every((v) => v >= 0)).toBe(true)
    // normalizeShiFields exposes them as weighting schemes
    expect(data.weightingSchemes.commonality).toHaveLength(data.indicators.length)
    const equalW = computeShi(data, defaultSettings())
    const commW = computeShi(data, {
      ...defaultSettings(),
      weighting: 'commonality',
      weightOverrides: { commonality: w.commonality, variance_ratio: w.variance_ratio },
    })
    const varW = computeShi(data, {
      ...defaultSettings(),
      weighting: 'variance_ratio',
      weightOverrides: { commonality: w.commonality, variance_ratio: w.variance_ratio },
    })
    expect(commW.overall.mean).not.toBe(equalW.overall.mean)
    expect(varW.overall.mean).not.toBe(equalW.overall.mean)
  })

  it('scores with AICc-selected per-indicator fits and stays in range', () => {
    const aiccFits = data.indicators.map((_, i) => {
      const sel = selectScoringCurve(data.rawValues.map((r) => r[i]))
      return sel.best ? { key: sel.best.key, params: sel.best.params, stats: sel.stats } : null
    })
    const base = computeShi(data, defaultSettings())
    const aicc = computeShi(data, { ...defaultSettings(), curve: 'aicc', aiccFits })
    expect(aicc.overall.mean).toBeGreaterThan(0)
    expect(aicc.overall.mean).toBeLessThan(100)
    expect(aicc.overall.mean).not.toBe(base.overall.mean)
    expect(aicc.indices.every((v) => v >= 0 && v <= 100)).toBe(true)
  })

  it('AICc scoring flips for less-is-better and falls back to CND without a fit', () => {
    const spec = { lower: 0, upper: 10, optLow: 4, optHigh: 6 }
    const fit = { key: 'cnd', params: [5, Math.log(2)], stats: { n: 100, min: 0, max: 10, mean: 5, std: 2, median: 5 } }
    const more = scoreValue(7, 'more', spec, 'aicc', fit)
    const less = scoreValue(7, 'less', spec, 'aicc', fit)
    expect(more).toBeCloseTo(0.8413, 3) // Φ((7−5)/2) = Φ(1)
    expect(more + less).toBeCloseTo(1, 6)
    // no fit → CND fallback, still valid
    const noFit = scoreValue(7, 'more', spec, 'aicc', null)
    expect(noFit).toBeGreaterThanOrEqual(0)
    expect(noFit).toBeLessThanOrEqual(1)
  })

  it('AICc scores optimum indicators per side, anchored at the plateau (측별 선발)', () => {
    const phIdx = data.indicators.findIndex((i) => i.key === 'ph')
    expect(phIdx).toBeGreaterThanOrEqual(0)
    const spec = defaultSpecs(data)[phIdx]
    const col = data.rawValues.map((r) => r[phIdx])
    const arms = selectOptimumArms(col, spec.optLow, spec.optHigh)
    expect(arms.below?.best).not.toBeNull()
    expect(arms.above?.best).not.toBeNull()
    const toArm = (s: CurveSelection | null): PerIndicatorFit | null =>
      s?.best ? { key: s.best.key, params: s.best.params, stats: s.stats } : null
    const fit: PerIndicatorFit = {
      key: 'none', params: [], stats: arms.below!.stats,
      arms: { below: toArm(arms.below), above: toArm(arms.above) },
    }
    // the whole plateau (boundaries included) stays exactly 1
    for (const x of [spec.optLow, (spec.optLow + spec.optHigh) / 2, spec.optHigh]) {
      expect(scoreValue(x, 'optimum', spec, 'aicc', fit)).toBe(1)
    }
    // continuous at the boundary from outside
    expect(scoreValue(spec.optLow - 1e-9, 'optimum', spec, 'aicc', fit)).toBeGreaterThan(0.999)
    expect(scoreValue(spec.optHigh + 1e-9, 'optimum', spec, 'aicc', fit)).toBeGreaterThan(0.999)
    // monotone non-increasing away from the plateau on both sides, always within [0,1]
    for (const sign of [-1, 1]) {
      let prev = Infinity
      for (let k = 0; k <= 40; k += 1) {
        const x = sign < 0 ? spec.optLow + sign * (k / 40) * 2 : spec.optHigh + sign * (k / 40) * 2
        const s = scoreValue(x, 'optimum', spec, 'aicc', fit)
        expect(s).toBeGreaterThanOrEqual(0)
        expect(s).toBeLessThanOrEqual(Math.min(1, prev + 1e-9))
        prev = s
      }
    }
    // the fitted arms genuinely change the shape versus the gaussian fallback
    let maxDiff = 0
    for (let k = 1; k <= 40; k += 1) {
      const xB = spec.optLow - (k / 40) * (spec.optLow - spec.lower)
      const xA = spec.optHigh + (k / 40) * (spec.upper - spec.optHigh)
      maxDiff = Math.max(
        maxDiff,
        Math.abs(scoreValue(xB, 'optimum', spec, 'aicc', fit) - scoreValue(xB, 'optimum', spec, 'aicc', null)),
        Math.abs(scoreValue(xA, 'optimum', spec, 'aicc', fit) - scoreValue(xA, 'optimum', spec, 'aicc', null)),
      )
    }
    expect(maxDiff).toBeGreaterThan(0.005)
  })

  it('falls back per side: a missing arm scores like the gaussian plateau on that side only', () => {
    const phIdx = data.indicators.findIndex((i) => i.key === 'ph')
    const spec = defaultSpecs(data)[phIdx]
    const col = data.rawValues.map((r) => r[phIdx])
    const arms = selectOptimumArms(col, spec.optLow, spec.optHigh)
    const belowArm = arms.below?.best
      ? { key: arms.below.best.key, params: arms.below.best.params, stats: arms.below.stats }
      : null
    expect(belowArm).not.toBeNull()
    const fit: PerIndicatorFit = { key: 'none', params: [], stats: arms.below!.stats, arms: { below: belowArm, above: null } }
    // above side (no arm) matches the arms-less gaussian fallback exactly
    for (const x of [spec.optHigh + 0.2, spec.optHigh + 0.5]) {
      expect(scoreValue(x, 'optimum', spec, 'aicc', fit)).toBe(scoreValue(x, 'optimum', spec, 'aicc', null))
    }
    // old handles saved before per-side selection (no arms field) keep the plateau fallback
    const legacy: PerIndicatorFit = { key: 'cnd', params: [5, 0], stats: arms.below!.stats }
    expect(scoreValue(spec.optLow - 0.3, 'optimum', spec, 'aicc', legacy))
      .toBe(scoreValue(spec.optLow - 0.3, 'optimum', spec, 'aicc', null))
  })

  it('per-side arms move the recomputed index (arms are not display-only)', () => {
    const toArm = (s: CurveSelection | null): PerIndicatorFit | null =>
      s?.best ? { key: s.best.key, params: s.best.params, stats: s.stats } : null
    const armFits = data.indicators.map((ind, i) => {
      if (ind.direction !== 'optimum') return null
      const spec = defaultSpecs(data)[i]
      const arms = selectOptimumArms(data.rawValues.map((r) => r[i]), spec.optLow, spec.optHigh)
      const fit: PerIndicatorFit = {
        key: 'none', params: [], stats: arms.below?.stats ?? arms.above!.stats,
        arms: { below: toArm(arms.below), above: toArm(arms.above) },
      }
      return fit
    })
    const withArms = computeShi(data, { ...defaultSettings(), curve: 'aicc', aiccFits: armFits })
    const withoutArms = computeShi(data, { ...defaultSettings(), curve: 'aicc', aiccFits: armFits.map(() => null) })
    expect(withArms.overall.mean).toBeGreaterThan(0)
    expect(withArms.overall.mean).toBeLessThan(100)
    expect(withArms.indices.every((v) => v >= 0 && v <= 100)).toBe(true)
    expect(withArms.overall.mean).not.toBe(withoutArms.overall.mean)
  })

  it('exposes the per-side selection in the curve name and formula', () => {
    const spec = { lower: 5, upper: 8, optLow: 6, optHigh: 7 }
    const stats = { n: 100, min: 0.01, max: 2, mean: 1, std: 0.5, median: 1 }
    const fit: PerIndicatorFit = {
      key: 'none', params: [], stats,
      arms: {
        below: { key: 'weibull', params: [0, Math.log(1.5)], stats },
        above: null,
      },
    }
    const name = curveName('optimum', 'aicc', fit)
    expect(name).toContain('측별선발')
    expect(name).toContain('아래 Weibull')
    expect(name).toContain('위 가우시안 대체')
    const formula = curveFormula('optimum', spec, 'aicc', fit)
    expect(formula).toContain('s = 1 (6 ≤ x ≤ 7)')
    expect(formula).toContain('d = 경계거리')
    expect(formula).toContain('(1−H(d))/(1−H(0))')
    expect(formula).toContain('(대체)') // the armless side names its gaussian fallback
    expect(formula).toContain('(d−0.010)') // the fitted arm formula reads in the distance d, not x
    expect(formula).toContain('exp') // x inside alphabetic names must not be replaced
    expect(formula).not.toContain('(x−0.010)')
    // without arms the card keeps the explicit fallback formula
    expect(curveFormula('optimum', spec, 'aicc', { key: 'cnd', params: [0, 0], stats })).toContain('(대체)')
    expect(curveName('optimum', 'aicc', null)).toContain('가우시안 대체')
  })

  it('applies per-indicator curve overrides (card-level function switch)', () => {
    const base = computeShi(data, defaultSettings())
    // overriding the first five indicators to CND moves their scores and the index
    const overrides = data.indicators.map((_, i) => (i < 5 ? ('cnd' as const) : null))
    const mixed = computeShi(data, { ...defaultSettings(), curveOverrides: overrides })
    expect(mixed.indicators[0].meanScore).not.toBe(base.indicators[0].meanScore)
    expect(mixed.indicators[5].meanScore).toBe(base.indicators[5].meanScore)
    expect(mixed.overall.mean).not.toBe(base.overall.mean)
    // overriding every indicator equals switching the global family
    const allCnd = computeShi(data, { ...defaultSettings(), curveOverrides: data.indicators.map(() => 'cnd' as const) })
    const globalCnd = computeShi(data, { ...defaultSettings(), curve: 'cnd' })
    expect(allCnd.overall.mean).toBe(globalCnd.overall.mean)
    expect(effectiveCurve({ ...defaultSettings(), curveOverrides: overrides }, 0)).toBe('cnd')
    expect(effectiveCurve({ ...defaultSettings(), curveOverrides: overrides }, 5)).toBe('linear')
  })

  it('changes the index when the weighting scheme changes', () => {
    const equal = computeShi(data, defaultSettings())
    const balanced = computeShi(data, { ...defaultSettings(), weighting: 'domain_balanced' })
    expect(balanced.overall.mean).not.toBe(equal.overall.mean)
  })

  it('rebalances domains after representative indicators are excluded', () => {
    const physical = data.indicators.findIndex((indicator) => indicator.domain === 'physical')
    const chemical = data.indicators
      .map((indicator, index) => ({ indicator, index }))
      .filter(({ indicator }) => indicator.domain === 'chemical')
      .slice(0, 2)
      .map(({ index }) => index)
    const included = data.indicators.map((_, index) => index === physical || chemical.includes(index))
    const weights = normalizedIncludedWeights(data, included, 'domain_balanced')
    const includedIndices = data.indicators.flatMap((_, index) => included[index] ? [index] : [])
    const byDomain = new Map<string, number>()
    includedIndices.forEach((index, position) => {
      const domain = data.indicators[index].domain
      byDomain.set(domain, (byDomain.get(domain) ?? 0) + weights[position])
    })
    expect(weights).toHaveLength(3)
    expect(byDomain.get('physical')).toBeCloseTo(0.5, 8)
    expect(byDomain.get('chemical')).toBeCloseTo(0.5, 8)
    expect(weights.filter((_, position) => data.indicators[includedIndices[position]].domain === 'chemical'))
      .toEqual([0.25, 0.25])
    expect(weights.reduce((sum, weight) => sum + weight, 0)).toBeCloseTo(1, 10)
  })

  it('requires a selection-provenance override for PCA-derived weights', () => {
    const included = data.indicators.map((_, index) => index < 2)
    const override = data.indicators.map((_, index) => index === 0 ? 2 : index === 1 ? 8 : 0)
    expect(normalizedIncludedWeights(data, included, 'variance_ratio', override)).toEqual([0.2, 0.8])

    const fromSelection = computeShi(data, {
      ...defaultSettings(),
      included,
      weighting: 'variance_ratio',
      weightOverrides: { variance_ratio: override },
    })
    expect(Number.isFinite(fromSelection.overall.mean)).toBe(true)
    expect(() => computeShi(data, { ...defaultSettings(), included, weighting: 'variance_ratio' }))
      .toThrow(/가중치 보정값/)
  })

  it('drops an indicator from the index when it is excluded', () => {
    const all = computeShi(data, defaultSettings())
    const included = data.indicators.map((_, i) => i !== 0)
    const dropped = computeShi(data, { ...defaultSettings(), included })
    expect(dropped.includedCount).toBe(data.indicators.length - 1)
    expect(dropped.overall.mean).not.toBe(all.overall.mean)
  })

  it('nemerow is dominated by the weakest indicator, so it is not above additive', () => {
    const additive = computeShi(data, defaultSettings())
    const nemerow = computeShi(data, { ...defaultSettings(), integration: 'nemerow' })
    expect(nemerow.overall.mean).toBeLessThanOrEqual(additive.overall.mean + 0.01)
  })

  it('recomputes grade counts when the cuts move', () => {
    const base = computeShi(data, defaultSettings())
    const moved = computeShi(data, { ...defaultSettings(), gradeCuts: [10, 30, 50, 70] })
    const baseMid = base.grades.find((g) => g.label === '보통')?.count ?? 0
    const movedMid = moved.grades.find((g) => g.label === '보통')?.count ?? 0
    expect(movedMid).not.toBe(baseMid)
    expect(moved.grades.reduce((s, g) => s + g.count, 0)).toBe(814)
  })

  it('names each curve and writes its formula with the live thresholds', () => {
    expect(curveName('more')).toBe('상향 선형')
    expect(curveName('less')).toBe('하향 선형')
    expect(curveName('optimum')).toBe('최적범위 선형')
    expect(curveName('more')).not.toMatch(/is-better|optimum-range/)
    expect(curveFormula('more', { lower: 6.8, upper: 400, optLow: 6.8, optHigh: 400 }))
      .toBe('s = min(1, max(0, (x − 6.8) / (400 − 6.8)))')
    expect(curveFormula('optimum', { lower: 5, upper: 8, optLow: 6, optHigh: 7 }))
      .toContain('s = 1 (6 ≤ x ≤ 7)')
  })

  it('keeps grade cuts strictly increasing inside (0, 100)', () => {
    expect(sanitizeCuts([50, 50, 50, 50])).toEqual([50, 51, 52, 53])
    expect(sanitizeCuts([-5, 200, 30, 40])).toEqual([1, 97, 98, 99])
    expect(sanitizeCuts([99, 99, 99, 99])).toEqual([96, 97, 98, 99])
  })
})

describe('객관 가중(엔트로피·CRITIC)과 등급 분포', () => {
  it('엔트로피·CRITIC 가중이 numpy 기준값과 같다', () => {
    const entropy = entropyWeights(objectiveReference.columns)
    const critic = criticWeights(objectiveReference.columns)
    entropy.forEach((value, i) => expect(value).toBeCloseTo(objectiveReference.entropy[i], 10))
    critic.forEach((value, i) => expect(value).toBeCloseTo(objectiveReference.critic[i], 10))
    expect(entropyWeights([[0.5, 0.5, 0.5], [0, 0, 0]])).toEqual([0.5, 0.5])
    expect(criticWeights([[1, 1, 1], [2, 2, 2]])).toEqual([0.5, 0.5])
    expect(entropyWeights([])).toEqual([])
  })

  it('SHI에 엔트로피·CRITIC 가중을 적용하면 고른 지표 점수 행렬로 가중을 다시 구한다', () => {
    const included = data.indicators.map((_, i) => i % 3 !== 0)
    for (const weighting of ['entropy', 'critic'] as const) {
      const settings: ShiSettings = { ...defaultSettings(), included, weighting }
      const result = computeShi(data, settings)
      expect(result.weights).toHaveLength(included.filter(Boolean).length)
      expect(result.weights.reduce((sum, w) => sum + w, 0)).toBeCloseTo(1, 12)
      expect(settingsIncludedWeights(data, settings)).toEqual(result.weights)
      // 균등 가중과 다른 지수를 낸다
      const equal = computeShi(data, { ...settings, weighting: 'equal' })
      expect(Math.abs(result.overall.mean - equal.overall.mean)).toBeGreaterThan(1e-6)
      // 가중이 같으면 같은 SHI(행별 점수 재사용 확인)
      const manual = result.indices.map((_, f) => {
        const row = data.rawValues[f]
        const picked = data.indicators.flatMap((ind, i) => (included[i]
          ? [scoreValue(row[i], ind.direction, settings.specs[i], effectiveCurve(settings, i))]
          : []))
        return picked.reduce((sum, score, k) => sum + score * result.weights[k], 0) * 100
      })
      manual.forEach((value, f) => expect(result.indices[f]).toBeCloseTo(value, 9))
    }
    expect(() => normalizedIncludedWeights(data, included, 'entropy')).toThrow()
  })

  it('내 포장 진단은 엔트로피·CRITIC에서도 기준분포와 같은 가중으로 지수를 낸다(한 줄로 가중을 다시 구하지 않음)', () => {
    for (const weighting of ['entropy', 'critic'] as const) {
      const settings: ShiSettings = { ...defaultSettings(), weighting }
      const cohort = computeShi(data, settings)
      for (const f of [0, 1, 400]) {
        const diagnosis = diagnoseField(data, settings, data.rawValues[f], data.textures?.[f])!
        // 같은 포장을 넣으면 기준분포 안의 그 포장 지수와 같아야 한다
        expect(diagnosis.shi).toBe(Math.round(cohort.indices[f] * 10) / 10)
        expect(diagnosis.percentile).toBeCloseTo(
          ((cohort.indices.filter((value) => value < cohort.indices[f]).length
            + cohort.indices.filter((value) => value === cohort.indices[f]).length / 2) / cohort.indices.length) * 100, 1)
      }
    }
    // 가중치를 넘기면 그 수가 고른 지표 수와 같아야 한다
    expect(() => computeShi(data, defaultSettings(), { weights: [1] })).toThrow()
    const equal = computeShi(data, defaultSettings())
    expect(computeShi(data, defaultSettings(), { weights: equal.weights }).indices).toEqual(equal.indices)
  })

  it('등급 분포 쏠림을 잡아낸다', () => {
    const grade = (counts: number[]) => counts.map((count, i) => ({ label: ['매우 낮음', '낮음', '보통', '높음', '매우 높음'][i], count }))
    const even = gradeSpread(grade([10, 10, 10, 10, 10]))!
    expect(even.evenness).toBeCloseTo(1, 12)
    expect(even.concentrated).toBe(false)
    const piled = gradeSpread(grade([0, 50, 700, 60, 4]))!
    expect(piled.dominantLabel).toBe('보통')
    expect(piled.concentrated).toBe(true)
    expect(gradeSpread(grade([0, 0, 0, 0, 0]))).toBeNull()
    const result = computeShi(data, defaultSettings())
    const actual = gradeSpread(result.grades)!
    expect(actual.evenness).toBeGreaterThan(0)
    expect(actual.evenness).toBeLessThanOrEqual(1)
  })
})
