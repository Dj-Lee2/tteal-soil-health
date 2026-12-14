import { describe, expect, it } from 'vitest'
import { GROUP_R2_THRESHOLD, proposeRedundancy, resolveExclusions } from '../workspace/redundancy'
import type { LocalIndicatorMeta } from '../workspace/types'

// 업로드 중복 점검의 묶음(합이 거의 일정한 지표들) 찾기 — 독립 검토(10-06)가 찾은 경우를 고정한다.

function rng(seed: number) {
  let s = seed >>> 0
  const uniform = () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const normal = () => Math.sqrt(-2 * Math.log(uniform() || 1e-12)) * Math.cos(2 * Math.PI * uniform())
  return { uniform, normal }
}

function meta(keys: string[]): LocalIndicatorMeta[] {
  return keys.map((key) => ({ key, displayName: key, domain: 'physical', direction: 'more', source: 'custom' }))
}

function columnsToRows(columns: number[][]): number[][] {
  return columns[0].map((_, row) => columns.map((column) => column[row]))
}

describe('업로드 중복 점검 — 묶음', () => {
  it('모래·미사·점토(합 100, 잡음 0.5%)는 짝 |r|이 낮아도 묶음 하나로 잡는다', () => {
    const { normal } = rng(1)
    const n = 120
    const sand = Array.from({ length: n }, () => 40 + 12 * normal())
    const clay = Array.from({ length: n }, () => 20 + 6 * normal())
    const silt = sand.map((value, i) => 100 - value - clay[i] + 0.5 * normal())
    const om = Array.from({ length: n }, () => 3 + normal())
    const report = proposeRedundancy(columnsToRows([sand, silt, clay, om]), meta(['sand', 'silt', 'clay', 'om']))
    expect(report.pairs).toEqual([])
    expect(report.groups).toHaveLength(1)
    expect([...report.groups![0].members].sort()).toEqual(['clay', 'sand', 'silt'])
    expect(report.suggested).toHaveLength(1)
  })

  it('분산이 작은 네 번째 성분(자갈)이 있어도 놓치지 않는다', () => {
    const { normal } = rng(2)
    const n = 200
    const sand = Array.from({ length: n }, () => 40 + 15 * normal())
    const clay = Array.from({ length: n }, () => 20 + 8 * normal())
    const gravel = Array.from({ length: n }, () => 5 + 2 * normal())
    const silt = sand.map((value, i) => 100 - value - clay[i] - gravel[i])
    const report = proposeRedundancy(columnsToRows([sand, silt, clay, gravel]), meta(['sand', 'silt', 'clay', 'gravel']))
    expect(report.groups).toHaveLength(1)
    expect(report.groups![0].members).toContain('gravel')
    expect(report.suggested).toHaveLength(1)
  })

  it('두 묶음이 섞이지 않고 각각 하나씩 빼자고 한다', () => {
    const { normal } = rng(3)
    const n = 150
    const sand = Array.from({ length: n }, () => 40 + 12 * normal())
    const clay = Array.from({ length: n }, () => 20 + 6 * normal())
    const silt = sand.map((value, i) => 100 - value - clay[i] + 0.3 * normal())
    const a1 = Array.from({ length: n }, () => 30 + 8 * normal())
    const a2 = Array.from({ length: n }, () => 30 + 8 * normal())
    const a3 = a1.map((value, i) => 100 - value - a2[i] + 0.3 * normal())
    const keys = ['sand', 'silt', 'clay', 'a1', 'a2', 'a3']
    const report = proposeRedundancy(columnsToRows([sand, silt, clay, a1, a2, a3]), meta(keys))
    expect(report.groups).toHaveLength(2)
    const sets = report.groups!.map((group) => [...group.members].sort().join(','))
    expect(sets.sort()).toEqual(['a1,a2,a3', 'clay,sand,silt'])
    // 자동 제안 둘 다 검증을 통과한다
    const resolved = resolveExclusions(report, report.suggested)
    expect(resolved.map((entry) => entry.key).sort()).toEqual([...report.suggested].sort())
    // 같은 묶음에서 둘을 빼려 하면 그 묶음에서는 빼지 않는다
    const twoFromTexture = resolveExclusions(report, ['sand', 'silt', 'a1'])
    expect(twoFromTexture.map((entry) => entry.key)).toEqual(['a1'])
  })

  it('정확히 종속인 다른 묶음이 있어도 무관한 지표에 R² 1을 붙이지 않는다', () => {
    const { normal } = rng(4)
    const n = 60
    const a = Array.from({ length: n }, () => 30 + 8 * normal())
    const b = Array.from({ length: n }, () => 30 + 8 * normal())
    const c = a.map((value, i) => 100 - value - b[i])
    const d = Array.from({ length: n }, () => 20 + 5 * normal())
    const e = Array.from({ length: n }, () => 15 + 4 * normal())
    const f = d.map((value, i) => 50 - value - e[i])
    const report = proposeRedundancy(columnsToRows([a, b, c, d, e, f]), meta(['a', 'b', 'c', 'd', 'e', 'f']))
    expect(report.groups).toHaveLength(2)
    for (const group of report.groups!) {
      const set = new Set(group.members)
      expect(set.has('a') || set.has('b') || set.has('c') ? ['a', 'b', 'c'].every((key) => set.has(key)) : ['d', 'e', 'f'].every((key) => set.has(key))).toBe(true)
      expect(group.members).toHaveLength(3)
      expect(group.memberR2.every((r2) => r2 >= GROUP_R2_THRESHOLD)).toBe(true)
    }
  })

  it('행 수가 지표 수 이하이면(가짜 종속) 묶음을 찾지 않는다', () => {
    const { normal } = rng(5)
    for (const [n, p] of [[30, 30], [32, 32], [30, 31]]) {
      const columns = Array.from({ length: p }, () => Array.from({ length: n }, () => normal()))
      const report = proposeRedundancy(columnsToRows(columns), meta(columns.map((_, i) => `x${i}`)))
      expect(report.groups).toEqual([])
    }
  })

  it('서로 독립인 지표는 묶음이 없다(n 32·p 25)', () => {
    const { normal } = rng(6)
    for (let trial = 0; trial < 10; trial += 1) {
      const columns = Array.from({ length: 25 }, () => Array.from({ length: 32 }, () => normal()))
      expect(proposeRedundancy(columnsToRows(columns), meta(columns.map((_, i) => `x${i}`))).groups).toEqual([])
    }
  })
})
