import { describe, expect, it } from 'vitest'
import distributionPayload from '../../public/distribution-fields-v0.1.json'
import paddyPayload from '../../public/shi-fields-paddy-v0.1.json'
import fieldsPayload from '../../public/shi-fields-v0.1.json'
import { assessDataset, regionAssessmentCsv } from '../observed/dataset-assessment'
import { computeShi, defaultBasisChoices, defaultSpecs, normalizeShiFields, type ShiSettings } from '../observed/shi-recompute'
import { bootstrapMeanCi, regionMeanCis, stratifiedBootstrapMeanCi, usableClusters } from '../observed/shi-frameworks'

const width = (ci: { lo: number; hi: number }) => ci.hi - ci.lo

describe('시군 묶음 재표집 신뢰구간', () => {
  it('묶음 번호가 없으면 종전(포장 단위) 결과와 똑같다', () => {
    const v = Array.from({ length: 60 }, (_, i) => (i * 37) % 23)
    const strata = v.map((_, i) => (i < 25 ? 'a' : 'b'))
    expect(stratifiedBootstrapMeanCi(v, strata, 500, 3, null)).toEqual(stratifiedBootstrapMeanCi(v, strata, 500, 3))
    expect(stratifiedBootstrapMeanCi(v, v.map(() => 'a'), 500, 3, null)).toEqual(bootstrapMeanCi(v, 500, 3))
  })

  it('포장마다 묶음이 다르면 포장 단위와 같은 구간이다', () => {
    const v = Array.from({ length: 40 }, (_, i) => (i * 13) % 17)
    const strata = v.map(() => 'a')
    expect(stratifiedBootstrapMeanCi(v, strata, 400, 5, v.map((_, i) => i))).toEqual(stratifiedBootstrapMeanCi(v, strata, 400, 5))
  })

  it('묶음 안이 닮은 자료는 묶음 재표집 구간이 포장 재표집보다 넓다', () => {
    // 묶음 10개 × 20포장, 묶음 평균이 크게 다르고 묶음 안 변동은 작다.
    const clusters = Array.from({ length: 200 }, (_, i) => Math.floor(i / 20))
    const v = clusters.map((c, i) => c * 5 + (i % 3) * 0.1)
    const strata = v.map(() => 'a')
    const field = stratifiedBootstrapMeanCi(v, strata, 1000, 1)
    const cluster = stratifiedBootstrapMeanCi(v, strata, 1000, 1, clusters)
    expect(width(cluster)).toBeGreaterThan(width(field) * 2)
    const mean = v.reduce((a, b) => a + b, 0) / v.length
    expect(cluster.lo).toBeLessThan(mean)
    expect(cluster.hi).toBeGreaterThan(mean)
  })

  it('크기가 다른 묶음은 합 ÷ 포장 수로 평균을 내 범위를 벗어나지 않는다', () => {
    const clusters = [0, 0, 0, 0, 0, 0, 1, 2, 2]
    const v = [10, 10, 10, 10, 10, 10, 40, 20, 20]
    const ci = stratifiedBootstrapMeanCi(v, v.map(() => 'a'), 800, 2, clusters)
    expect(ci.lo).toBeGreaterThanOrEqual(10)
    expect(ci.hi).toBeLessThanOrEqual(40)
  })

  it('묶음이 하나뿐인 층은 포장 단위로 되돌려 폭이 0이 되지 않는다', () => {
    const v = [1, 5, 9, 13, 2, 6]
    const ci = stratifiedBootstrapMeanCi(v, v.map(() => 'a'), 500, 1, v.map(() => 7))
    expect(width(ci)).toBeGreaterThan(0)
    expect(ci).toEqual(stratifiedBootstrapMeanCi(v, v.map(() => 'a'), 500, 1))
  })

  it('묶음 번호는 행 수와 맞고 실제로 포장을 묶을 때만 쓴다', () => {
    expect(usableClusters([0, 0, 1], 3)).toBe(true)
    expect(usableClusters([0, 1, 2], 3)).toBe(false)
    expect(usableClusters([0, 0], 3)).toBe(false)
    expect(usableClusters(null, 3)).toBe(false)
    expect(usableClusters([], 0)).toBe(false)
  })

  it('제공 자료 밭: 평균·등급은 그대로이고 시군 묶음 구간이 포장 구간을 감싼다', () => {
    const data = normalizeShiFields(fieldsPayload)
    const clusters = (distributionPayload as { cluster_index: number[] }).cluster_index
    expect(usableClusters(clusters, data.regions.length)).toBe(true)
    const settings: ShiSettings = {
      included: data.indicators.map(() => true),
      weighting: 'equal',
      integration: 'additive',
      gradeCuts: [...data.gradeCutsDefault],
      basis: defaultBasisChoices(data),
      specs: defaultSpecs(data),
    }
    const field = assessDataset(data, settings, 1000)
    const cluster = assessDataset(data, settings, 1000, clusters)
    expect(cluster.result.overall.mean).toBe(field.result.overall.mean)
    expect(cluster.regions.map((r) => r.mean)).toEqual(field.regions.map((r) => r.mean))
    expect(cluster.regions.map((r) => r.grades)).toEqual(field.regions.map((r) => r.grades))
    expect(width(cluster.overallCi)).toBeGreaterThan(width(field.overallCi))
    expect(cluster.overallCi.lo).toBeLessThan(cluster.result.overall.mean)
    expect(cluster.overallCi.hi).toBeGreaterThan(cluster.result.overall.mean)
    const result = computeShi(data, settings)
    const cis = regionMeanCis(result, data.regions, 1000, clusters)
    for (const region of cluster.regions) expect(region.ci).toEqual(cis.get(region.region))
    expect(regionAssessmentCsv(cluster, '시군 묶음').split('\n')[0]).toContain('CI 재표집 단위')
    expect(regionAssessmentCsv(field).split('\n')[0]).not.toContain('CI 재표집 단위')
  })
})

describe('논 유효규산 문헌 기준 표기', () => {
  it('단위와 출처를 보충하고 기준값은 그대로 둔다', () => {
    const data = normalizeShiFields(paddyPayload)
    const silicate = data.indicators.find((ind) => ind.key === 'available_silicate')!
    expect(silicate.literatureNote).toBe('목표 157 mg/kg 이상(흙토람 논토양 적정범위)')
    expect(silicate.literatureSpec?.upper).toBe(157)
    expect(silicate.evidence).toHaveLength(1)
    expect(silicate.evidence[0].url).toBe('https://soil.rda.go.kr/soilact/composition.do')
    const phosphorus = data.indicators.find((ind) => ind.key === 'available_phosphorus')!
    expect(phosphorus.evidence.length).toBeGreaterThan(1)
  })
})
