import { describe, expect, it } from 'vitest'
import fieldsPayload from '../../public/shi-fields-v0.1.json'
import { computeShi, defaultBasisChoices, defaultSpecs, normalizeShiFields, type ShiSettings } from '../observed/shi-recompute'
import { assessDataset } from '../observed/dataset-assessment'
import { cohortMedians, diagnoseField } from '../observed/diagnosis'
import { bootstrapMeanCi, stratifiedBootstrapMeanCi } from '../observed/shi-frameworks'

// 2026-11-13 연구자 결정: 단순가법이면 영역 점수 = 영역 안 재정규화 가중 평균(SHI = Σ W_d·D_d), 전체 CI는 권역 층화 부트스트랩.
const data = normalizeShiFields(fieldsPayload)
const base: ShiSettings = {
  included: data.indicators.map(() => true), weighting: 'entropy', integration: 'additive',
  gradeCuts: [...data.gradeCutsDefault], basis: defaultBasisChoices(data), specs: defaultSpecs(data),
}
const domains = ['physical', 'chemical', 'biological'] as const

describe('영역 점수 가법 분해', () => {
  it('6 건강성 평가: 엔트로피 가중에서도 권역·전체 SHI 평균 = Σ 영역 가중 × 영역 점수', () => {
    const a = assessDataset(data, base, 50)
    expect(a.decomposable).toBe(true)
    const total = domains.reduce((s, d) => s + (a.domainWeights[d] ?? 0), 0)
    expect(total).toBeCloseTo(1, 12)
    const recon = domains.reduce((s, d) => s + (a.domainWeights[d] ?? 0) * (a.overallDomains[d] ?? 0), 0)
    const mean = a.result.indices.reduce((s, v) => s + v, 0) / a.result.indices.length
    expect(recon).toBeCloseTo(mean, 9)
    for (const r of a.regions) {
      const rr = domains.reduce((s, d) => s + (a.domainWeights[d] ?? 0) * (r.domains[d] ?? 0), 0)
      expect(rr).toBeCloseTo(r.mean, 9)
    }
  })

  it('내 포장 진단: 내 SHI = Σ 영역 가중 × 내 영역 점수', () => {
    const d = diagnoseField(data, base, cohortMedians(data))!
    const recon = d.domains.reduce((s, x) => s + (x.weight ?? 0) * (x.mine ?? 0), 0)
    expect(recon).toBeCloseTo(d.shi, 0) // 영역 점수·SHI 모두 소수 첫째 자리로 반올림된 값
    expect(d.domains.every((x) => x.decomposable)).toBe(true)
  })

  it('Nemerow·면적법은 분해 불가 — 영역 안 균등 평균(참고값)', () => {
    const s: ShiSettings = { ...base, weighting: 'equal', integration: 'nemerow' }
    const a = assessDataset(data, s, 50)
    expect(a.decomposable).toBe(false)
    const scores = a.overallScores
    const phys = a.indicators.flatMap((ind, k) => (ind.domain === 'physical' ? [scores[k]] : []))
    expect(a.overallDomains.physical).toBeCloseTo(phys.reduce((x, y) => x + y, 0) / phys.length, 9)
  })
})

describe('층화 부트스트랩', () => {
  it('층이 하나면 단순 부트스트랩과 같다', () => {
    const v = Array.from({ length: 60 }, (_, i) => (i * 37) % 100)
    expect(stratifiedBootstrapMeanCi(v, v.map(() => 'a'), 500, 3)).toEqual(bootstrapMeanCi(v, 500, 3))
  })

  it('층 사이 평균 차가 크면 단순 부트스트랩보다 좁다(층 구성 고정)', () => {
    const v = [...Array.from({ length: 50 }, (_, i) => 10 + (i % 5)), ...Array.from({ length: 50 }, (_, i) => 90 + (i % 5))]
    const strata = v.map((_, i) => (i < 50 ? 'a' : 'b'))
    const s = stratifiedBootstrapMeanCi(v, strata, 1000, 1)
    const n = bootstrapMeanCi(v, 1000, 1)
    expect(s.hi - s.lo).toBeLessThan((n.hi - n.lo) / 5)
    const mean = v.reduce((x, y) => x + y, 0) / v.length
    expect(s.lo).toBeLessThanOrEqual(mean)
    expect(s.hi).toBeGreaterThanOrEqual(mean)
  })

  it('전체 SHI 평균이 층화 CI 안에 든다', () => {
    const r = computeShi(data, { ...base, weighting: 'equal' })
    const ci = stratifiedBootstrapMeanCi(r.indices, data.regions, 1000)
    expect(ci.lo).toBeLessThan(r.overall.mean)
    expect(ci.hi).toBeGreaterThan(r.overall.mean)
  })
})
