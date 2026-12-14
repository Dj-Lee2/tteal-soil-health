import { describe, expect, it } from 'vitest'
import fields from '../../public/shi-fields-v0.1.json'
import engine from './fixtures/cash-engine-v2.json'
import { computeShi, gradeLabelOf, gradeLabels, GRADE_LABELS, NIAS_GRADE_LABELS, normalCdf, normalizeShiFields, scoreMatrix } from '../observed/shi-recompute'
import {
  CASH_CHOICES, CASH_DEFAULT, CASH_NAME, CASH_PARAMS, cashDiffers, cashScore, cashScoreLabel, cashSettings, presetName, presetWeakScore, updateCashChoice, type CashChoices,
} from '../observed/cash-preset'
import { NIAS_NAME, NIAS_WEIGHTS, niasSettings } from '../observed/nias-preset'
import { isVersionedShiSettings } from '../observed/shi-frameworks'
import { diagnoseField } from '../observed/diagnosis'
import { assessDataset } from '../observed/dataset-assessment'

const data = normalizeShiFields(fields)
const indexOf = (key: string) => data.indicators.findIndex((ind) => ind.key === key)
const indices = engine.indices as Record<string, number[]>

// 엔진 fixture와 같은 8개 조합의 814포장 평균(소수 넷째 자리)과 20·40·60·80 등급 수.
const SNAPSHOTS: Record<string, [string, string]> = {
  'texture=on,log=on,weights=equal': ['58.9066', '2/62/350/368/32'],
  'texture=on,log=on,weights=fixed': ['59.5968', '1/65/333/383/32'],
  'texture=on,log=off,weights=equal': ['57.6775', '1/63/402/327/21'],
  'texture=on,log=off,weights=fixed': ['58.2333', '1/65/372/358/18'],
  'texture=off,log=on,weights=equal': ['58.9952', '3/73/341/359/38'],
  'texture=off,log=on,weights=fixed': ['59.7244', '1/68/312/388/45'],
  'texture=off,log=off,weights=equal': ['57.6309', '1/75/384/327/27'],
  'texture=off,log=off,weights=fixed': ['58.1943', '1/76/359/347/31'],
}

describe('CASH v2 동결 프리셋', () => {
  it('TS 고정 모수가 분석 엔진의 고정 모수와 같다', () => {
    expect(CASH_PARAMS).toEqual(engine.params)
  })

  it('A&S 정규 누적분포가 분석 엔진과 1e-9 안에서 같다', () => {
    for (const [z, phi] of engine.normalCdf) expect(Math.abs(normalCdf(z) - phi), `z=${z}`).toBeLessThan(1e-9)
  })

  it('8개 선택 조합의 814포장 SHI가 분석 엔진과 1e-9 안에서 같고 평균·등급 수를 고정한다', () => {
    expect(Object.keys(indices).sort()).toEqual(Object.keys(SNAPSHOTS).sort())
    for (const [label, expected] of Object.entries(indices)) {
      const choices = { ...CASH_DEFAULT, ...Object.fromEntries(label.split(',').map((pair) => pair.split('='))) } as CashChoices
      const result = computeShi(data, cashSettings(data, choices))
      expect(result.indices).toHaveLength(814)
      result.indices.forEach((value, f) => expect(Math.abs(value - expected[f]), `${label} 포장 ${f}`).toBeLessThan(1e-9))
      expect(result.includedCount).toBe(10)
      const mean = result.indices.reduce((sum, v) => sum + v, 0) / result.indices.length
      expect([mean.toFixed(4), result.grades.map((g) => g.count).join('/')], label).toEqual(SNAPSHOTS[label])
    }
  })

  it('기본 설정은 토성·로그 켬, 균등 가중, CND·문헌 선형, 등급 경계 20·40·60·80이다', () => {
    const settings = cashSettings(data)
    expect(settings.preset).toBe('cash-v2')
    expect(settings.cashChoices).toEqual({ texture: 'on', log: 'on', weights: 'equal', grades: 'document' })
    expect(settings.weighting).toBe('equal')
    expect(settings.curve).toBe('cnd')
    expect(settings.gradeCuts).toEqual([20, 40, 60, 80])
    expect(data.indicators.filter((_, i) => settings.included[i]).map((ind) => ind.key).sort()).toEqual(Object.keys(NIAS_WEIGHTS).sort())
    for (const key of ['ph', 'available_phosphorus', 'exchangeable_k', 'ec']) {
      expect(settings.curveOverrides?.[indexOf(key)]).toBe('linear')
      expect(settings.specs[indexOf(key)]).toEqual(data.indicators[indexOf(key)].literatureSpec)
    }
    expect(computeShi(data, updateCashChoice(data, settings, 'weights', 'fixed')).weights.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12)
    expect(computeShi(data, settings).weights).toEqual(Array(10).fill(computeShi(data, settings).weights[0]))
  })

  it('화학 네 지표는 문헌 선형 점수이며 EC는 2 이하 만점이다', () => {
    const ec = data.indicators[indexOf('ec')]
    expect(cashScore(ec, 2, CASH_DEFAULT)).toBe(1)
    expect(cashScore(ec, 0.3, CASH_DEFAULT)).toBe(1)
    expect(cashScore(ec, 2.5, CASH_DEFAULT)).toBe(0)
    const ph = data.indicators[indexOf('ph')]
    expect(cashScore(ph, 6.5, CASH_DEFAULT)).toBe(1)
    expect(cashScore(ph, 4.5, CASH_DEFAULT)).toBe(0)
    const k = data.indicators[indexOf('exchangeable_k')]
    expect(cashScore(k, 0.65, CASH_DEFAULT)).toBe(1)
    expect(cashScore(k, 0.3, CASH_DEFAULT)).toBeCloseTo((0.3 - 0.1724) / (0.5 - 0.1724), 12)
  })

  it('토성군·전체 모수, 로그 선택, 0 이하 값을 규칙대로 처리한다', () => {
    const dh = data.indicators[indexOf('dehydrogenase_activity')]
    const coarse = { texture: 'sandy_loam' as const, clay: 10 }
    const p = CASH_PARAMS.dehydrogenase_activity
    expect(cashScore(dh, 30, CASH_DEFAULT, coarse)).toBeCloseTo(normalCdf((Math.log(30) - p.coarse.logMean) / p.coarse.logSd), 15)
    expect(cashScore(dh, 30, CASH_DEFAULT, null)).toBeCloseTo(normalCdf((Math.log(30) - p.global.logMean) / p.global.logSd), 15)
    expect(cashScore(dh, 30, { ...CASH_DEFAULT, texture: 'off' }, coarse)).toBe(cashScore(dh, 30, CASH_DEFAULT, null))
    expect(cashScore(dh, 30, { ...CASH_DEFAULT, log: 'off' }, coarse)).toBeCloseTo(normalCdf((30 - p.coarse.mean) / p.coarse.sd), 15)
    expect(cashScore(dh, 0, CASH_DEFAULT, coarse)).toBe(0)
    const bd = data.indicators[indexOf('bulk_density')]
    expect(CASH_PARAMS.bulk_density.coarse.log).toBe(false)
    expect(cashScore(bd, 1.2, CASH_DEFAULT, coarse)).toBeCloseTo(1 - normalCdf((1.2 - CASH_PARAMS.bulk_density.coarse.mean) / CASH_PARAMS.bulk_density.coarse.sd), 15)
    // 점토 함량이 없는 식토도 토성군(세립질)은 정해진다.
    expect(cashScoreLabel('organic_matter', CASH_DEFAULT, { texture: 'clay', clay: null })).toBe('CND · 세립질 분포')
    expect(cashScoreLabel('organic_matter', CASH_DEFAULT, null)).toBe('로그 CND · 전체 분포')
    expect(cashScoreLabel('ph', CASH_DEFAULT, null)).toBe('문헌 선형')
    // 토성이 없는 포장은 전체 분포로 점수화한다.
    const row = { ...data, rawValues: [data.rawValues[0]], regions: [data.regions[0]], textures: [null] }
    const scores = scoreMatrix(row, cashSettings(data))[0]
    expect(scores[indexOf('organic_matter')]).toBe(cashScore(data.indicators[indexOf('organic_matter')], data.rawValues[0][indexOf('organic_matter')], CASH_DEFAULT, null))
  })

  it('등급 이름은 문서식·사이트식을 고르고 경계값은 위 등급이다', () => {
    const document = cashSettings(data)
    const site = updateCashChoice(data, document, 'grades', 'site')
    expect(gradeLabels(document)).toEqual(NIAS_GRADE_LABELS)
    expect(gradeLabels(site)).toEqual(GRADE_LABELS)
    expect(computeShi(data, site).grades.map((g) => g.count)).toEqual(computeShi(data, document).grades.map((g) => g.count))
    expect(gradeLabelOf(40, [20, 40, 60, 80], document)).toBe('보통')
    expect(gradeLabelOf(40 - 1e-10, [20, 40, 60, 80], document)).toBe('미흡')
    expect(presetWeakScore(39.999, document)).toBe(true)
    expect(presetWeakScore(40, document)).toBe(false)
    expect(presetName(document)).toBe(CASH_NAME)
    expect(presetName(niasSettings(data))).toBe(NIAS_NAME)
    expect(cashDiffers(document.cashChoices)).toBe(false)
    expect(cashDiffers(site.cashChoices)).toBe(true)
    expect(Object.keys(CASH_CHOICES)).toEqual(Object.keys(CASH_DEFAULT))
  })

  it('저장 설정 검증과 이전 설정 보존', () => {
    const prior = { ...niasSettings(data), preset: undefined, niasChoices: undefined, weighting: 'entropy' as const, curve: 'linear' as const, previousSettings: undefined }
    const settings = cashSettings(data, CASH_DEFAULT, prior)
    const changed = updateCashChoice(data, settings, 'texture', 'off')
    expect(changed.previousSettings).toEqual(prior)
    for (const [key, choice] of Object.entries(CASH_CHOICES)) {
      for (const [value] of choice.options) expect(isVersionedShiSettings(JSON.parse(JSON.stringify(updateCashChoice(data, settings, key as keyof CashChoices, value))))).toBe(true)
    }
    const roundTrip = JSON.parse(JSON.stringify(settings))
    expect(isVersionedShiSettings({ ...roundTrip, cashChoices: { ...roundTrip.cashChoices, log: 'maybe' } })).toBe(false)
    expect(isVersionedShiSettings({ ...roundTrip, cashChoices: undefined })).toBe(false)
    expect(isVersionedShiSettings({ ...roundTrip, weighting: 'fixed' })).toBe(false)
    expect(isVersionedShiSettings({ ...roundTrip, curve: 'linear' })).toBe(false)
    expect(isVersionedShiSettings({ ...roundTrip, niasChoices: niasSettings(data).niasChoices })).toBe(false)
    expect(isVersionedShiSettings({ ...JSON.parse(JSON.stringify(niasSettings(data))), cashChoices: CASH_DEFAULT })).toBe(false)
    expect(isVersionedShiSettings({ ...roundTrip, preset: 'cash-v9' })).toBe(false)
  })

  it('제공 자료 밭 전용이다', () => {
    expect(() => cashSettings({ ...data, referenceVersion: 'local-upload' })).toThrow('밭 전용')
    expect(() => cashSettings({ ...data, referenceVersion: '논 2025-07 코호트 · v0.2' })).toThrow('밭 전용')
    expect(() => cashSettings({ ...data, rawValues: data.rawValues.slice(0, 813) })).toThrow('밭 전용')
    expect(() => cashSettings({ ...data, indicators: data.indicators.filter((ind) => ind.key !== 'beta_glucosidase_activity') })).toThrow('밭 전용')
  })

  it('내 포장 진단이 같은 점수·토성군·40점 미만 취약 규칙을 쓴다', () => {
    const settings = cashSettings(data)
    const cohort = computeShi(data, settings)
    for (const f of [0, 100, 500]) {
      const result = diagnoseField(data, settings, data.rawValues[f], data.textures?.[f] ?? null)!
      expect(result.shi).toBeCloseTo(cohort.indices[f], 1)
      expect(result.gradeLabel).toBe(gradeLabelOf(cohort.indices[f], cohort.gradeCuts, settings))
      const matrix = scoreMatrix(data, settings)[f]
      for (const item of result.perIndicator) expect(item.score).toBeCloseTo(matrix[indexOf(item.key)] * 100, 1)
      expect(result.constraints.every((item) => item.score < 40.05)).toBe(true)
      const weak = result.perIndicator.filter((item) => matrix[indexOf(item.key)] * 100 < 40)
      expect(result.constraints).toHaveLength(Math.min(3, weak.length))
    }
  })

  it('6 건강성 평가의 취약 지표도 40점 미만 규칙을 쓴다', () => {
    const assessment = assessDataset(data, cashSettings(data), 10)
    for (const region of assessment.regions) {
      expect(region.weakest.every((item) => item.score < 40)).toBe(true)
    }
  })
})
