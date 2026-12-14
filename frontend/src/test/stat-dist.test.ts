import { describe, expect, it } from 'vitest'
import reference from './fixtures/stat-reference.json'
import {
  chiSquareQuantile,
  chiSquareSf,
  correlationPValue,
  linearQuantile,
  seededNormal,
  seededRandom,
  shapiroWilk,
  wilsonInterval,
} from '../observed/stat-dist'

// 기준값은 scipy 1.x로 만든 것이다(생성 스크립트: 저장소 밖 일회용, 값만 fixture로 고정).
type ShapiroCase = { values: number[]; w: number; p: number }

describe('stat-dist', () => {
  it('Shapiro–Wilk W와 p가 scipy.stats.shapiro와 같다', () => {
    for (const [name, raw] of Object.entries(reference.shapiro)) {
      const expected = raw as ShapiroCase
      const result = shapiroWilk(expected.values)
      expect(result, name).not.toBeNull()
      expect(result!.w, `${name} W`).toBeCloseTo(expected.w, 5)
      // p는 정규 꼬리 근사(erfc 1.2e-7) 때문에 아주 작은 값에서는 상대오차로 본다
      if (expected.p > 1e-4) expect(result!.p, `${name} p`).toBeCloseTo(expected.p, 4)
      else expect(Math.abs(Math.log10(result!.p) - Math.log10(expected.p)), `${name} log p`).toBeLessThan(0.02)
    }
  })

  it('Shapiro–Wilk은 정의되지 않는 입력에 null을 준다', () => {
    expect(shapiroWilk([1, 2])).toBeNull()
    expect(shapiroWilk([3, 3, 3, 3])).toBeNull()
  })

  it('카이제곱 꼬리 확률·분위수가 scipy와 같다', () => {
    for (const [x, df, p] of reference.ref.chi2_sf) expect(chiSquareSf(x, df)).toBeCloseTo(p, 8)
    for (const [q, df, x] of reference.ref.chi2_q) expect(chiSquareQuantile(q, df)).toBeCloseTo(x, 5)
  })

  it('상관계수 양측 p값이 t 분포 계산과 같다', () => {
    for (const [r, n, p] of reference.ref.corr_p) {
      const got = correlationPValue(r, n)
      if (p > 1e-10) expect(got).toBeCloseTo(p, 8)
      else expect(Math.abs(Math.log10(got) - Math.log10(p))).toBeLessThan(0.01)
    }
  })

  it('같은 seed는 같은 난수열을 만들고 정규 난수의 평균·분산이 맞다', () => {
    const a = seededRandom(7)
    const b = seededRandom(7)
    expect([a(), a(), a()]).toEqual([b(), b(), b()])
    const normal = seededNormal(seededRandom(11))
    const draws = Array.from({ length: 20000 }, () => normal())
    const mean = draws.reduce((s, v) => s + v, 0) / draws.length
    const variance = draws.reduce((s, v) => s + (v - mean) ** 2, 0) / (draws.length - 1)
    expect(Math.abs(mean)).toBeLessThan(0.03)
    expect(Math.abs(variance - 1)).toBeLessThan(0.04)
  })

  it('선형 분위수와 Wilson 구간', () => {
    expect(linearQuantile([1, 2, 3, 4], 0.5)).toBeCloseTo(2.5, 12)
    expect(linearQuantile([1, 2, 3, 4], 0.95)).toBeCloseTo(3.85, 12)
    const [low, high] = wilsonInterval(500, 1000)
    expect(low).toBeLessThan(0.5)
    expect(high).toBeGreaterThan(0.5)
    expect(wilsonInterval(0, 0)).toEqual([0, 0])
  })
})
