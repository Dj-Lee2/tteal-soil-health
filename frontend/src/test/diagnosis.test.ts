import { describe, expect, it } from 'vitest'
import fieldsPayload from '../../public/shi-fields-v0.1.json'
import {
  cohortMedians,
  diagnoseDirection,
  diagnoseField,
  percentileWithin,
} from '../observed/diagnosis'
import {
  computeShi,
  DEFAULT_GRADE_CUTS,
  defaultBasisChoices,
  defaultSpecs,
  normalizeShiFields,
  type ShiSettings,
} from '../observed/shi-recompute'

const data = normalizeShiFields(fieldsPayload)

function defaultSettings(): ShiSettings {
  return {
    included: data.indicators.map(() => true),
    weighting: 'equal',
    integration: 'additive',
    gradeCuts: [...DEFAULT_GRADE_CUTS],
    basis: defaultBasisChoices(data),
    specs: defaultSpecs(data),
    curve: 'linear',
  }
}

function keyIndex(key: string): number {
  const i = data.indicators.findIndex((ind) => ind.key === key)
  expect(i).toBeGreaterThanOrEqual(0)
  return i
}

describe('내 포장 진단 엔진', () => {
  it('입력이 없으면 결과를 만들지 않는다', () => {
    expect(diagnoseField(data, defaultSettings(), data.indicators.map(() => null))).toBeNull()
  })

  it('입력이 있어도 선택 지표와 겹치지 않으면 null', () => {
    const settings = defaultSettings()
    // 첫 지표만 선택하고, 값은 두 번째 지표에만 입력 → 진단에 쓸 지표 0개.
    settings.included = data.indicators.map((_, i) => i === 0)
    const values = data.indicators.map((_, i) => (i === 1 ? 10 : null))
    expect(diagnoseField(data, settings, values)).toBeNull()
  })

  it('결측 입력은 입력한 선택 지표만으로 재가중하고 부분 진단으로 표시한다', () => {
    const settings = defaultSettings() // 21개 모두 선택
    const median = cohortMedians(data)
    // 3개 지표에만 값을 넣는다.
    const picked = [keyIndex('ph'), keyIndex('organic_matter'), keyIndex('bulk_density')]
    const values = data.indicators.map((_, i) => (picked.includes(i) ? median[i] : null))

    const result = diagnoseField(data, settings, values)
    expect(result).not.toBeNull()
    if (!result) return
    expect(result.inputCount).toBe(3)
    expect(result.selectedCount).toBe(21)
    expect(result.usedCount).toBe(3)
    expect(result.partial).toBe(true)
    expect(result.perIndicator).toHaveLength(3)
    expect(result.shi).toBeGreaterThanOrEqual(0)
    expect(result.shi).toBeLessThanOrEqual(100)
    expect(result.percentile).toBeGreaterThanOrEqual(0)
    expect(result.percentile).toBeLessThanOrEqual(100)
  })

  it('선택 지표를 모두 채우면 부분 진단이 아니다', () => {
    const settings = defaultSettings()
    const median = cohortMedians(data)
    const result = diagnoseField(data, settings, median)
    expect(result).not.toBeNull()
    if (!result) return
    expect(result.usedCount).toBe(21)
    expect(result.partial).toBe(false)
    expect(result.ignoredInputCount).toBe(0)
  })

  it('입력했지만 선택하지 않은 지표는 제외 수로 센다', () => {
    const settings = defaultSettings()
    const phIdx = keyIndex('ph')
    settings.included = data.indicators.map((_, i) => i !== phIdx) // pH만 선택 해제
    const median = cohortMedians(data)
    const result = diagnoseField(data, settings, median) // 21개 전부 입력
    expect(result).not.toBeNull()
    if (!result) return
    expect(result.usedCount).toBe(20)
    expect(result.ignoredInputCount).toBe(1)
    expect(result.perIndicator.some((d) => d.key === 'ph')).toBe(false)
  })

  it('제약요인은 취약 점수 낮은 순 최대 3개이며 그 밖의 점수는 참고로 분리한다', () => {
    const settings = defaultSettings()
    const median = cohortMedians(data)
    const result = diagnoseField(data, settings, median)
    expect(result).not.toBeNull()
    if (!result) return
    expect(result.constraints.length).toBeLessThanOrEqual(3)
    const scores = result.constraints.map((c) => c.score)
    expect([...scores].sort((a, b) => a - b)).toEqual(scores)
    const weakScores = result.perIndicator.filter((d) => d.weak).map((d) => d.score).sort((a, b) => a - b)
    expect(scores).toEqual(weakScores.slice(0, scores.length))
    expect(result.referenceIndicators.every((d) => !d.weak)).toBe(true)
  })

  it('현행 방식은 40점 미만만 제약요인이고 그 밖은 관리 후보 없는 참고 목록이다', () => {
    const settings = defaultSettings()
    const values = cohortMedians(data)
    const result = diagnoseField(data, settings, values)!
    expect(result.constraints.every((d) => d.score < 40)).toBe(true)
    expect(result.referenceIndicators.every((d) => d.score >= 40)).toBe(true)
    expect(result.referenceIndicators).toHaveLength(3)
    const referenceScores = result.referenceIndicators.map((d) => d.score)
    expect(referenceScores).toEqual([...referenceScores].sort((a, b) => a - b))
  })

  it('현행 방식의 제약 경계는 사용자 등급 경계 두 번째 값을 따른다', () => {
    const values = cohortMedians(data)
    const settings = { ...defaultSettings(), gradeCuts: [20, 80, 90, 95] }
    const result = diagnoseField(data, settings, values)!
    const between = result.perIndicator.filter((d) => d.score >= 40 && d.score < 80)
    expect(between.length).toBeGreaterThan(0)
    expect(between.every((d) => d.weak)).toBe(true)
    expect(result.constraints.every((d) => d.score < 80)).toBe(true)
  })

  it('제약요인의 원값 백분위는 기준 자료의 해당 지표 유효값으로 중간 순위를 계산한다', () => {
    const settings = defaultSettings()
    const median = cohortMedians(data)
    const result = diagnoseField(data, settings, median)!
    const whc = result.constraints.find((item) => item.key === 'water_holding_capacity')!
    const index = keyIndex(whc.key)
    const reference = data.rawValues.map((row) => row[index]).filter(Number.isFinite)
    expect(whc.rawPercentile).toBeCloseTo(percentileWithin(reference, median[index]), 5)
    expect(whc.rawPercentile).toBeCloseTo(50, 0)
  })

  it('방향 진단: 상향 낮음·하향 높음·최적범위 아래/위/범위안', () => {
    const spec = { lower: 5, upper: 8, optLow: 6, optHigh: 7 }
    expect(diagnoseDirection('more', 3, spec)).toBe('low')
    expect(diagnoseDirection('less', 9, spec)).toBe('high')
    expect(diagnoseDirection('optimum', 5.5, spec)).toBe('low')
    expect(diagnoseDirection('optimum', 7.5, spec)).toBe('high')
    expect(diagnoseDirection('optimum', 6.5, spec)).toBe('in_range')
  })

  it('한 지표를 명백히 낮게 넣으면 그 지표가 제약요인 방향 low로 잡힌다', () => {
    const settings = defaultSettings()
    const omIdx = keyIndex('organic_matter') // 상향형
    const median = cohortMedians(data)
    const values = data.indicators.map((_, i) => median[i])
    values[omIdx] = data.indicators[omIdx].cohortMin // 최솟값 → 점수 바닥
    const result = diagnoseField(data, settings, values)
    expect(result).not.toBeNull()
    if (!result) return
    const om = result.perIndicator.find((d) => d.key === 'organic_matter')
    expect(om?.directionDiagnosis).toBe('low')
    expect(result.constraints[0].key).toBe('organic_matter')
  })

  it('백분위는 기준분포에 대해 단조 비감소다', () => {
    const reference = [10, 20, 30, 40, 50, 60, 70, 80, 90]
    let prev = -1
    for (const x of [0, 15, 25, 45, 55, 100]) {
      const p = percentileWithin(reference, x)
      expect(p).toBeGreaterThanOrEqual(prev)
      prev = p
    }
    expect(percentileWithin(reference, 100)).toBe(100)
    expect(percentileWithin([], 5)).toBeNaN()
  })

  it('같은 입력에서 점수가 높을수록 기준분포 백분위가 낮아지지 않는다', () => {
    const settings = defaultSettings()
    const omIdx = keyIndex('organic_matter')
    const median = cohortMedians(data)
    const low = data.indicators.map((_, i) => median[i])
    low[omIdx] = data.indicators[omIdx].cohortMin
    const high = data.indicators.map((_, i) => median[i])
    high[omIdx] = data.indicators[omIdx].cohortMax
    const lowResult = diagnoseField(data, settings, low)
    const highResult = diagnoseField(data, settings, high)
    expect(lowResult && highResult).toBeTruthy()
    if (!lowResult || !highResult) return
    expect(highResult.shi).toBeGreaterThan(lowResult.shi)
    expect(highResult.percentile).toBeGreaterThanOrEqual(lowResult.percentile)
  })

  it('영역별 점수는 균등 가중이면 영역 안 균등 평균이고 기준분포도 같은 지표로 평균한다', () => {
    const settings = defaultSettings()
    const median = cohortMedians(data)
    const result = diagnoseField(data, settings, median)
    expect(result).not.toBeNull()
    if (!result) return
    expect(result.domains.map((d) => d.domain)).toEqual(['physical', 'chemical', 'biological'])
    expect(result.domains.reduce((sum, d) => sum + d.indicatorCount, 0)).toBe(result.usedCount)

    // 기준분포 쪽 대조값: 같은 설정의 코호트 지표별 평균 점수(computeShi)를 영역 안에서 균등 평균
    const cohort = computeShi(data, settings)
    for (const d of result.domains) {
      const mine = result.perIndicator.filter((p) => p.domain === d.domain)
      expect(mine).toHaveLength(d.indicatorCount)
      const expectedMine = mine.reduce((sum, p) => sum + p.score, 0) / mine.length
      // perIndicator.score는 소수 1자리로 반올림된 값이라 평균 비교는 반올림 오차만큼 허용한다
      expect(Math.abs((d.mine ?? NaN) - expectedMine)).toBeLessThanOrEqual(0.1)
      const idx = data.indicators.flatMap((ind, i) => (ind.domain === d.domain ? [i] : []))
      const expectedRef = idx.reduce((sum, i) => sum + cohort.indicators[i].meanScore * 100, 0) / idx.length
      expect(Math.abs((d.reference ?? NaN) - expectedRef)).toBeLessThanOrEqual(0.06)
      expect(d.mine).toBeGreaterThanOrEqual(0)
      expect(d.mine).toBeLessThanOrEqual(100)
    }
    // 기준분포 그림용 SHI는 코호트 포장 수만큼, 평균은 referenceMean과 같은 값
    expect(result.referenceIndices).toHaveLength(result.referenceN)
    const meanOfIndices = result.referenceIndices.reduce((sum, v) => sum + v, 0) / result.referenceIndices.length
    expect(Math.abs(meanOfIndices - result.referenceMean)).toBeLessThanOrEqual(0.06)
  })

  it('입력이 없는 영역은 점수 없이(null) 남고 지표 수는 0이다', () => {
    const settings = defaultSettings()
    const median = cohortMedians(data)
    // 화학성 지표에만 값을 넣는다.
    const values = data.indicators.map((ind, i) => (ind.domain === 'chemical' ? median[i] : null))
    const result = diagnoseField(data, settings, values)
    expect(result).not.toBeNull()
    if (!result) return
    const byDomain = Object.fromEntries(result.domains.map((d) => [d.domain, d]))
    expect(byDomain.chemical.indicatorCount).toBeGreaterThan(0)
    expect(byDomain.chemical.mine).not.toBeNull()
    expect(byDomain.physical).toMatchObject({ indicatorCount: 0, mine: null, reference: null })
    expect(byDomain.biological).toMatchObject({ indicatorCount: 0, mine: null, reference: null })
  })
})
