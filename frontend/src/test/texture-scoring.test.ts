import { describe, expect, it } from 'vitest'
import payload from '../../public/shi-fields-v0.1.json'
import paddyPayload from '../../public/shi-fields-paddy-v0.1.json'
import { normalizeShiFields, defaultBasisChoices, defaultSpecs, computeShi, scoreMatrix, scoreValue, scoringSpec, type ShiSettings } from '../observed/shi-recompute'
import { normalizeTexture, textureClass, bulkDensitySpec, textureGroup, groupedBulkDensityReferences } from '../observed/soil-texture'

const data = normalizeShiFields(payload)
const bulk = data.indicators.findIndex((i) => i.key === 'bulk_density')
const settings: ShiSettings = { included: data.indicators.map(() => true), basis: defaultBasisChoices(data), specs: defaultSpecs(data), weighting: 'equal', integration: 'additive', gradeCuts: [20, 40, 60, 80] }

describe('토성별 용적밀도', () => {
  it('대소문자·한글 토성을 정규화하고 45% 초과 식토를 구분한다', () => {
    expect(normalizeTexture('SANDY LOAM')).toBe('sandy_loam')
    expect(normalizeTexture('사양토')).toBe('sandy_loam')
    expect(bulkDensitySpec('clay', 45)).toMatchObject({ lower: 1.1, upper: 1.58 })
    expect(bulkDensitySpec('clay', 46)).toMatchObject({ lower: 1.1, upper: 1.47 })
    expect(textureGroup('sandy_loam')).toBe('coarse')
    expect(textureGroup('silty_clay_loam')).toBe('fine')
  })
  it('논 799행은 묶음 분포를 기본으로 쓰고 NRCS는 선택 기준이다', () => {
    const paddy = normalizeShiFields(paddyPayload)
    const i = paddy.indicators.findIndex((ind) => ind.key === 'bulk_density')
    const indicator = paddy.indicators[i]
    expect(indicator.defaultBasis).toBe('cohort')
    expect(indicator.literatureNote).toContain('밭작물 기준, 논 적용 주의')
    expect(paddy.textures).toHaveLength(799)
    expect(indicator.textureGroups?.coarse.n).toBe(297)
    expect(indicator.textureGroups?.medium.n).toBe(400)
    expect(indicator.textureGroups?.fine.n).toBe(102)
    const options: ShiSettings = { included: paddy.indicators.map(() => true), basis: defaultBasisChoices(paddy), specs: defaultSpecs(paddy), weighting: 'equal', integration: 'additive', gradeCuts: [20, 40, 60, 80] }
    const result = computeShi(paddy, options)
    expect(result.overall.mean).toBe(paddyPayload.reference_default.shi_mean)
    expect(Object.fromEntries(result.grades.map(({ label, count }) => [label, count]))).toEqual(paddyPayload.reference_default.grades)
    const group = indicator.textureGroups!.coarse
    const spec = scoringSpec(indicator, 'cohort', options.specs[i], { texture: 'sandy_loam', clay: 10 })
    expect(spec.lower).toBe(group.spec.lower)
    expect(spec.center?.median).toBe(group.median)
    expect(spec.center?.mean).toBe(group.mean)
    expect(spec.center?.sd).toBe(group.sd)
    expect(scoringSpec(indicator, 'literature', indicator.literatureSpec!, { texture: 'sandy_loam', clay: 10 }).lower).toBe(1.4)
  })

  it('USDA 삼각도에서 모래·미사·점토 비율로 분류한다', () => {
    expect(textureClass(65, 25, 10)).toBe('sandy_loam')
    expect(textureClass(40, 40, 20)).toBe('loam')
    expect(textureClass(10, 10, 80)).toBe('clay')
    expect(textureClass(20, 20, 20)).toBeNull()
  })
  it('토성별 문헌 만점·0점 경계와 가우시안 감쇠', () => {
    const ind = data.indicators[bulk]
    const spec = scoringSpec(ind, 'literature', settings.specs[bulk], { texture: 'sandy_loam', clay: 10 })
    expect(spec).toMatchObject({ lower: 1.4, upper: 1.8, literature: true })
    expect(scoreValue(1.4, 'less', spec, 'linear')).toBe(1)
    expect(scoreValue(1.8, 'less', spec, 'linear')).toBe(0)
    expect(scoreValue(1.8, 'less', spec, 'cnd')).toBeCloseTo(Math.exp(-2))
  })
  it('토성 묶음 분포는 각 묶음에서 구하고 n<30은 전체를 쓴다', () => {
    const groups = groupedBulkDensityReferences([1, 2, 3, 4, 5, 6], ['sand', 'sandy_loam', 'loam', 'loam', 'clay', null], 2)
    expect(groups.coarse.n).toBe(2)
    expect(groups.coarse.spec.lower).toBeCloseTo(1.05)
    expect(groups.medium.n).toBe(2)
    expect(groups.fine.fallback).toBe(true)
    expect(groups.fine.spec.lower).toBeCloseTo(1.25)
  })
  it('실측 행별 문헌 기준과 토성 없는 행의 전체 관측 분포 대체', () => {
    const custom = { ...data, rawValues: [data.rawValues[0], data.rawValues[0]], regions: ['A', 'A'], textures: [{ texture: 'sand' as const, clay: 5 }, null] }
    const matrix = scoreMatrix(custom, settings)
    expect(matrix[0][bulk]).toBe(scoreValue(custom.rawValues[0][bulk], 'less', scoringSpec(data.indicators[bulk], 'literature', settings.specs[bulk], custom.textures[0]), 'linear'))
    expect(matrix[1][bulk]).toBe(scoreValue(custom.rawValues[1][bulk], 'less', scoringSpec(data.indicators[bulk], 'cohort', data.indicators[bulk].cohortSpec), 'linear'))
  })
})
