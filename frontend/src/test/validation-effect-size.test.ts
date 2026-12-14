import { describe, expect, it } from 'vitest'
import fieldsPayload from '../../public/shi-fields-v0.1.json'
import { computeShi, defaultBasisChoices, defaultSpecs, normalizeShiFields, type ShiSettings } from '../observed/shi-recompute'
import { regionalEpsilonSquared, sensitivityIndex } from '../observed/shi-frameworks'

// 2026-11-13 연구자 결정: 권역 판별력은 순위 기반 Kruskal–Wallis ε²로 함께 보인다(SI는 척도 의존).
describe('권역 판별력 ε² (Kruskal–Wallis 효과크기)', () => {
  it('scipy.stats.kruskal(동순위 보정) H/(n−1)과 같다', () => {
    const x = [1, 2, 2, 3, 5, 5, 5, 8, 9, 10, 11, 4]
    const g = 'aaabbbbcccca'.split('')
    expect(regionalEpsilonSquared(x, g)).toBeCloseTo(0.8576512455516018, 12)
  })

  it('권역이 하나이거나 지수 변동이 없으면 계산하지 않는다', () => {
    expect(regionalEpsilonSquared([1, 2, 3, 4], ['a', 'a', 'a', 'a'])).toBeNaN()
    expect(regionalEpsilonSquared([5, 5, 5, 5], ['a', 'a', 'b', 'b'])).toBeNaN()
  })

  it('단조변환(제곱·로그)에도 값이 같다 — SI와 달리 척도에 의존하지 않는다', () => {
    const data = normalizeShiFields(fieldsPayload)
    const settings: ShiSettings = {
      included: data.indicators.map(() => true), weighting: 'equal', integration: 'additive',
      gradeCuts: [...data.gradeCutsDefault], basis: defaultBasisChoices(data), specs: defaultSpecs(data),
    }
    const r = computeShi(data, settings)
    const base = regionalEpsilonSquared(r.indices, data.regions)
    expect(base).toBeGreaterThan(0)
    expect(regionalEpsilonSquared(r.indices.map((v) => v * v), data.regions)).toBeCloseTo(base, 12)
    expect(regionalEpsilonSquared(r.indices.map((v) => Math.log1p(v)), data.regions)).toBeCloseTo(base, 12)
  })

  it('민감도 SI는 반올림 전 권역 평균으로 계산한다', () => {
    const data = normalizeShiFields(fieldsPayload)
    const settings: ShiSettings = {
      included: data.indicators.map(() => true), weighting: 'equal', integration: 'additive',
      gradeCuts: [...data.gradeCutsDefault], basis: defaultBasisChoices(data), specs: defaultSpecs(data),
    }
    const r = computeShi(data, settings)
    const sums = new Map<string, number[]>()
    r.indices.forEach((v, i) => sums.set(data.regions[i], [...(sums.get(data.regions[i]) ?? []), v]))
    const means = [...sums.values()].map((vs) => vs.reduce((a, b) => a + b, 0) / vs.length)
    expect(sensitivityIndex(r)).toBeCloseTo(Math.max(...means) / Math.min(...means), 12)
  })
})
