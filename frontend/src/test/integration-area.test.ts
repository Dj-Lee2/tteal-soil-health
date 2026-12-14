import { describe, expect, it } from 'vitest'
import fieldsPayload from '../../public/shi-fields-v0.1.json'
import { computeShi, defaultBasisChoices, defaultSpecs, normalizeShiFields, scoreMatrix, type ShiFields, type ShiSettings } from '../observed/shi-recompute'

// 2026-11-13 연구자 결정: 레이더 면적법은 지표 배열 순서와 무관한 '모든 배열의 평균 면적'을 쓴다.
const data = normalizeShiFields(fieldsPayload)
const settings: ShiSettings = {
  included: data.indicators.map(() => true), weighting: 'equal', integration: 'area',
  gradeCuts: [...data.gradeCutsDefault], basis: defaultBasisChoices(data), specs: defaultSpecs(data),
}

function permuted(order: number[]): { data: ShiFields; settings: ShiSettings } {
  return {
    data: { ...data, indicators: order.map((i) => data.indicators[i]), rawValues: data.rawValues.map((row) => order.map((i) => row[i])) },
    settings: { ...settings, included: order.map((i) => settings.included[i]), basis: order.map((i) => settings.basis[i]), specs: order.map((i) => settings.specs[i]) },
  }
}

describe('면적법(레이더 면적) 통합', () => {
  it('지표 순서를 바꿔도 포장별 지수가 같다', () => {
    const base = computeShi(data, settings).indices
    const order = data.indicators.map((_, i) => i).reverse()
    const shuffled = [order[3], ...order.filter((i) => i !== order[3])]
    const p = permuted(shuffled)
    const other = computeShi(p.data, p.settings).indices
    base.forEach((value, f) => expect(other[f]).toBeCloseTo(value, 9))
  })

  it('모든 배열의 평균 면적 = ((ΣS)² − ΣS²)/(n(n−1)) — 무작위 배열 평균과 맞는다', () => {
    const scores = scoreMatrix(data, settings)[0]
    const n = scores.length
    let seed = 7
    const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
    let acc = 0
    const trials = 4000
    for (let t = 0; t < trials; t += 1) {
      const idx = scores.map((_, i) => i)
      for (let i = n - 1; i > 0; i -= 1) { const j = Math.floor(rand() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]] }
      let cyclic = 0
      for (let i = 0; i < n; i += 1) cyclic += scores[idx[i]] * scores[idx[(i + 1) % n]]
      acc += (cyclic / n) * 100
    }
    expect(computeShi(data, settings).indices[0]).toBeCloseTo(acc / trials, 0)
  })

  it('모든 지표가 1점이면 100, 모두 0점이면 0', () => {
    const tiny: ShiFields = { ...data, rawValues: [data.indicators.map((ind) => (ind.direction === 'less' ? -1e9 : 1e9))] }
    const allMore: ShiSettings = { ...settings, included: data.indicators.map((ind) => ind.direction !== 'optimum') }
    expect(computeShi(tiny, allMore).indices[0]).toBeCloseTo(100, 9)
    const zero: ShiFields = { ...data, rawValues: [data.indicators.map((ind) => (ind.direction === 'less' ? 1e9 : -1e9))] }
    expect(computeShi(zero, allMore).indices[0]).toBeCloseTo(0, 9)
  })
})
