import { describe, expect, it } from 'vitest'
import fieldsPayload from '../../public/shi-fields-v0.1.json'
import { runnerUpGap, selectScoringCurve } from '../observed/curve-fitting'
import { diagnoseField } from '../observed/diagnosis'
import {
  computeShi, curveFormula, defaultBasisChoices, defaultSpecs, distributionCenter, normalizeShiFields, scoreValue, scoringSpec,
  type ShiSettings,
} from '../observed/shi-recompute'

// 2026-11-13 연구자 결정: 관측 분포 기준의 비선형 x₀ = 기준 자료 중앙값, CND μ·σ = 평균·표준편차(방법 논문 ③).
const data = normalizeShiFields(fieldsPayload)
const idx = data.indicators.findIndex((ind) => ind.direction === 'more' && ind.literatureSpec === null)
const ind = data.indicators[idx]
const column = data.rawValues.map((row) => row[idx])


describe('관측 분포 기준 비선형·CND의 중심 = 기준 자료 분포 모수', () => {
  it('분포 모수는 완전사례 원값의 중앙값·평균·표본표준편차다', () => {
    const c = distributionCenter(column)
    const sorted = [...column].sort((a, b) => a - b)
    const n = sorted.length
    expect(ind.cohortMedian).toBeCloseTo(n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2, 12)
    expect(ind.cohortMean).toBeCloseTo(column.reduce((s, v) => s + v, 0) / n, 12)
    expect(ind.cohortSd).toBeCloseTo(c.sd, 12)
  })

  it('비선형은 중앙값에서 0.5, CND는 평균에서 0.5·평균+1SD에서 Φ(1)', () => {
    const spec = scoringSpec(ind, 'cohort', ind.cohortSpec)
    expect(scoreValue(ind.cohortMedian!, 'more', spec, 'nonlinear')).toBeCloseTo(0.5, 9)
    expect(scoreValue(ind.cohortMean!, 'more', spec, 'cnd')).toBeCloseTo(0.5, 6)
    expect(scoreValue(ind.cohortMean! + ind.cohortSd!, 'more', spec, 'cnd')).toBeCloseTo(0.8413447, 6)
    expect(scoreValue(ind.cohortMean! + ind.cohortSd!, 'less', spec, 'cnd')).toBeCloseTo(1 - 0.8413447, 6)
    expect(curveFormula('more', spec, 'nonlinear')).toContain('x₀ = 기준 자료 중앙값')
    expect(curveFormula('more', spec, 'cnd')).toContain('μ·σ = 기준 자료 평균·표준편차')
  })

  it('문헌 기준은 분포 모수를 쓰지 않는다(만점 기준 평탄 규칙 — literature-threshold.test.ts)', () => {
    const lit = data.indicators.find((i) => i.key !== 'bulk_density' && i.literatureSpec && i.direction !== 'optimum')!
    const spec = scoringSpec(lit, 'literature', lit.literatureSpec!)
    expect(spec.center).toBeUndefined()
    expect(spec.literature).toBe(true)
  })

  it('높을수록 좋은 지표의 관측 기준 비선형 평균 점수는 절반 근처다(치우친 자료에서도)', () => {
    const settings: ShiSettings = {
      included: data.indicators.map(() => true), weighting: 'equal', integration: 'additive',
      gradeCuts: [...data.gradeCutsDefault], basis: data.indicators.map(() => 'cohort'), specs: data.indicators.map((i) => ({ ...i.cohortSpec })), curve: 'nonlinear',
    }
    const result = computeShi(data, settings)
    for (const [i, r] of result.indicators.entries()) {
      if (data.indicators[i].direction === 'optimum') continue
      expect(r.meanScore).toBeGreaterThan(0.35)
      expect(r.meanScore).toBeLessThan(0.65)
    }
  })

  it('한 포장 진단도 기준 자료의 중심을 쓴다(입력 한 줄로 중심을 다시 구하지 않음)', () => {
    const settings: ShiSettings = {
      included: data.indicators.map(() => true), weighting: 'equal', integration: 'additive',
      gradeCuts: [...data.gradeCutsDefault], basis: defaultBasisChoices(data).map(() => 'cohort'), specs: defaultSpecs(data), curve: 'nonlinear',
    }
    const values = data.indicators.map((i) => i.cohortMedian ?? null)
    const result = diagnoseField(data, settings, values)!
    const moreScores = result.perIndicator.filter((r) => r.direction === 'more').map((r) => r.score)
    for (const score of moreScores) expect(score).toBeCloseTo(50, 0)
  })
})

describe('AICc 1·2위 함수 점수 차', () => {
  it('두 함수 점수 차의 표본 평균(0–100)을 돌려준다', () => {
    const sel = selectScoringCurve(column)
    const gap = runnerUpGap(sel, column)!
    expect(gap).toBeGreaterThanOrEqual(0)
    expect(gap).toBeLessThan(20)
    expect(runnerUpGap(null, column)).toBeNull()
  })
})
