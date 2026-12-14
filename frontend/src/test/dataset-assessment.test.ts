import { describe, expect, it } from 'vitest'
import fieldsPayload from '../../public/shi-fields-v0.1.json'
import { ASSESSMENT_DOMAINS, assessDataset, indicatorRegionCsv, regionAssessmentCsv, weakIndicators } from '../observed/dataset-assessment'
import { regionMeanCis } from '../observed/shi-frameworks'
import { computeShi, defaultBasisChoices, defaultSpecs, normalizeShiFields, scoreMatrix, type ShiSettings } from '../observed/shi-recompute'

const data = normalizeShiFields(fieldsPayload)
const settings: ShiSettings = {
  included: data.indicators.map((_, i) => i % 3 !== 0),
  weighting: 'equal',
  integration: 'additive',
  gradeCuts: [...data.gradeCutsDefault],
  basis: defaultBasisChoices(data),
  specs: defaultSpecs(data),
}

describe('6 건강성 평가: 평가체계를 만든 자료 전체에 적용한 집계', () => {
  const a = assessDataset(data, settings, 200)
  it('4단계와 6단계의 권역별 부트스트랩 신뢰구간이 일치한다', () => {
    const expected = regionMeanCis(a.result, data.regions, 200)
    for (const region of a.regions) expect(region.ci).toEqual(expected.get(region.region))
  })
  const result = computeShi(data, settings)

  it('전체·권역 SHI는 4·5단계와 같은 computeShi 값이다', () => {
    expect(a.result.overall.mean).toBe(result.overall.mean)
    expect(a.regions.map((r) => r.region)).toEqual(result.regional.map((r) => r.region))
    for (const r of a.regions) {
      const same = result.regional.find((x) => x.region === r.region)!
      expect(r.n).toBe(same.n)
      expect(r.mean).toBeCloseTo(same.mean, 1)
      expect(r.ci.lo).toBeLessThanOrEqual(r.mean)
      expect(r.ci.hi).toBeGreaterThanOrEqual(r.mean)
    }
  })

  it('권역 등급 수를 더하면 전체 등급 분포가 되고, 히스토그램 합은 포장 수다', () => {
    const totals = a.result.grades.map((_, i) => a.regions.reduce((sum, r) => sum + r.grades[i], 0))
    expect(totals).toEqual(a.result.grades.map((g) => g.count))
    expect(a.histogram.reduce((s, v) => s + v, 0)).toBe(a.result.overall.n)
  })

  it('지표×권역 칸은 그 권역 포장들의 지표 점수 평균(0–100)이고 고른 지표만 담는다', () => {
    const scores = scoreMatrix(data, settings)
    expect(a.indicators).toHaveLength(settings.included.filter(Boolean).length)
    const k = 0
    const col = 0
    const region = a.regions[col].region
    const fields = data.regions.flatMap((r, f) => (r === region ? [f] : []))
    const expected = fields.reduce((s, f) => s + scores[f][a.indicators[k].index], 0) / fields.length * 100
    expect(a.matrix[k][col]).toBeCloseTo(expected, 6)
  })

  it('영역 점수는 그 영역 고른 지표 점수의 평균이고, 고른 지표가 없는 영역은 비운다', () => {
    for (const domain of ASSESSMENT_DOMAINS) {
      const picked = a.indicators.flatMap((ind, k) => (ind.domain === domain ? [a.overallScores[k]] : []))
      if (picked.length === 0) expect(a.overallDomains[domain]).toBeNull()
      else expect(a.overallDomains[domain]).toBeCloseTo(picked.reduce((s, v) => s + v, 0) / picked.length, 6)
    }
    const onlyChemical = { ...settings, included: data.indicators.map((ind) => ind.domain === 'chemical') }
    const b = assessDataset(data, onlyChemical, 50)
    expect(b.overallDomains.physical).toBeNull()
    expect(b.regions[0].domains.biological).toBeNull()
  })

  it('점수 낮은 지표는 그 권역에서 가장 낮은 고른 지표 2개다', () => {
    const r = a.regions[0]
    const lowest = Math.min(...a.matrix.map((row) => row[0]))
    expect(r.weakest).toHaveLength(2)
    expect(r.weakest[0].score).toBeCloseTo(lowest, 6)
    expect(r.weakest[0].score).toBeLessThanOrEqual(r.weakest[1].score)
  })

  it('권역 상세 지표 점수는 행렬과 같고 원값 중앙값·낮음 이하 포장 비율은 원행으로 계산한다', () => {
    const scores = scoreMatrix(data, settings)
    const col = 0
    const region = a.regions[col]
    const fields = data.regions.flatMap((name, index) => name === region.region ? [index] : [])
    a.indicators.forEach((ind, k) => {
      const detail = region.indicatorDetails[k]
      const raw = fields.map((f) => data.rawValues[f][ind.index]).sort((x, y) => x - y)
      const mid = raw.length / 2
      const expectedMedian = raw.length % 2 ? raw[Math.floor(mid)] : (raw[mid - 1] + raw[mid]) / 2
      expect(detail.meanScore).toBe(a.matrix[k][col])
      expect(detail.rawMedian).toBeCloseTo(expectedMedian, 6)
      expect(detail.lowRatio).toBeCloseTo(fields.filter((f) => scores[f][ind.index] * 100 < a.result.gradeCuts[1]).length / fields.length, 6)
    })
  })

  it('취약지표는 낮음 경계 미만 전부, 없으면 낮은 3개만 고른다', () => {
    expect(weakIndicators([12, 25, 39, 40, 85], [20, 40, 60, 80])).toEqual([0, 1, 2])
    expect(weakIndicators([80, 72, 55, 90], [20, 40, 60, 80])).toEqual([2, 1, 0])
    expect(weakIndicators([80, 72], [20, 40, 60, 80])).toEqual([1, 0])
  })

  it('권역 없는 단일 권역·한 지표와 비가법 통합에서도 상세 집계가 유지된다', () => {
    const local = { ...data, regions: data.regions.map(() => '전체') }
    for (const integration of ['nemerow', 'area'] as const) {
      const one = assessDataset(local, { ...settings, integration, included: data.indicators.map((_, i) => i === 0) }, 20)
      expect(one.regions).toHaveLength(1)
      expect(one.regions[0].indicatorDetails).toHaveLength(1)
      expect(one.regions[0].indicatorDetails[0].meanScore).toBe(one.matrix[0][0])
    }
  })

  it('CSV는 화면 표와 같은 행·열을 담는다', () => {
    const regionRows = regionAssessmentCsv(a).trimEnd().split('\r\n')
    expect(regionRows).toHaveLength(a.regions.length + 1)
    expect(regionRows[0].startsWith('권역,포장 수,SHI 평균')).toBe(true)
    const matrixRows = indicatorRegionCsv(a).trimEnd().split('\r\n')
    expect(matrixRows).toHaveLength(a.indicators.length + 1)
    expect(matrixRows[0].split(',')).toHaveLength(3 + a.regions.length)
  })
})
