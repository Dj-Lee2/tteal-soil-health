import { afterEach, describe, expect, it } from 'vitest'
import type { DistIndicator } from '../observed/distribution-stats'
import {
  applyPrepToIndicators,
  loadPrep,
  mdsSafeOutlier,
  prepSummaryLabel,
  savePrep,
  setPrepChoice,
} from '../observed/prep-selection'

afterEach(() => {
  window.localStorage.clear()
})

function fakeIndicator(key: string, values: number[]): DistIndicator {
  return {
    key,
    displayName: key.toUpperCase(),
    domain: 'chemical',
    unit: '1',
    mdsStatus: 'candidate',
    values,
  } as unknown as DistIndicator
}

describe('prep-selection 스토어', () => {
  it('저장·복원 라운드트립에서 none 조합과 알 수 없는 값은 걸러진다', () => {
    savePrep({
      ph: { outlier: 'winsor5', transform: 'log' },
      ec: { outlier: 'none', transform: 'none' },
    })
    // 손상된 항목 주입
    const raw = JSON.parse(window.localStorage.getItem('soil.prep.v1')!)
    raw.bad = { outlier: 'nope', transform: 'log' }
    window.localStorage.setItem('soil.prep.v1', JSON.stringify(raw))

    const restored = loadPrep()
    expect(restored.ph).toEqual({ outlier: 'winsor5', transform: 'log' })
    expect(restored.ec).toBeUndefined()
    expect(restored.bad).toBeUndefined()
  })

  it('setPrepChoice는 none/none이면 항목을 제거한다', () => {
    let map = setPrepChoice({}, 'ph', { outlier: 'iqr', transform: 'none' })
    expect(map.ph).toBeDefined()
    map = setPrepChoice(map, 'ph', { outlier: 'none', transform: 'none' })
    expect(map.ph).toBeUndefined()
  })

  it('절사는 같은 분위수의 윈저로 대체된다 (행 정렬 보존)', () => {
    expect(mdsSafeOutlier('trim5')).toEqual({ method: 'winsor5', substituted: true })
    expect(mdsSafeOutlier('trim1')).toEqual({ method: 'winsor1', substituted: true })
    expect(mdsSafeOutlier('winsor5')).toEqual({ method: 'winsor5', substituted: false })
  })
})

describe('applyPrepToIndicators (② 적용)', () => {
  const skewed = Array.from({ length: 60 }, (_, i) => Math.exp(i / 12))

  it('변환 지정 지표만 값이 바뀌고 나머지는 원값 그대로다', () => {
    const inds = [fakeIndicator('ph', skewed), fakeIndicator('ec', skewed)]
    const { indicators, applied } = applyPrepToIndicators(inds, { ph: { outlier: 'none', transform: 'log' } })
    expect(applied).toHaveLength(1)
    expect(applied[0].key).toBe('ph')
    expect(indicators[0].values).not.toEqual(inds[0].values)
    expect(indicators[0].values).toHaveLength(inds[0].values.length)
    expect(indicators[1].values).toEqual(inds[1].values)
  })

  it('절사 선택은 윈저 대체로 n을 보존하고 substituted 플래그를 단다', () => {
    const inds = [fakeIndicator('ph', skewed)]
    const { indicators, applied } = applyPrepToIndicators(inds, { ph: { outlier: 'trim5', transform: 'none' } })
    expect(indicators[0].values).toHaveLength(skewed.length)
    expect(applied[0].substituted).toBe(true)
    expect(applied[0].outlier).toBe('winsor5')
  })

  it('요약 라벨은 방법별 개수를 집계한다', () => {
    const { applied } = applyPrepToIndicators(
      [fakeIndicator('a', skewed), fakeIndicator('b', skewed)],
      { a: { outlier: 'winsor5', transform: 'log' }, b: { outlier: 'winsor5', transform: 'none' } },
    )
    const label = prepSummaryLabel(applied)
    expect(label).toContain('2')
    expect(label).toContain('log')
  })

  it('순서(변환 먼저)는 두 단계를 다 쓸 때만 저장·적용되고 예전 저장값은 그대로 읽힌다', () => {
    let map = setPrepChoice({}, 'ph', { outlier: 'iqr', transform: 'log', order: 'transform_first' })
    map = setPrepChoice(map, 'ec', { outlier: 'none', transform: 'log', order: 'transform_first' })
    expect(map.ph).toEqual({ outlier: 'iqr', transform: 'log', order: 'transform_first' })
    expect(map.ec).toEqual({ outlier: 'none', transform: 'log' })
    savePrep(map)
    expect(JSON.parse(window.localStorage.getItem('soil.prep.v1')!)).toEqual({
      ph: { outlier: 'iqr', transform: 'log', order: 'transform_first' },
      ec: { outlier: 'none', transform: 'log' },
    })
    window.localStorage.setItem('soil.prep.v1', JSON.stringify({ ph: { outlier: 'iqr', transform: 'log', order: 'sideways' } }))
    expect(loadPrep()).toEqual({})
    const { applied } = applyPrepToIndicators([fakeIndicator('ph', skewed)], { ph: { outlier: 'iqr', transform: 'log', order: 'transform_first' } })
    expect(applied[0].order).toBe('transform_first')
    expect(prepSummaryLabel(applied)).toContain('변환 먼저 1')
  })
})
