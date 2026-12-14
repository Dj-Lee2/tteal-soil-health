import { describe, expect, it } from 'vitest'
import uplandPayload from '../../public/shi-fields-v0.1.json'
import paddyPayload from '../../public/shi-fields-paddy-v0.1.json'
import framework from '../../public/model-design-framework-v0.1.json'
import evidence from '../../public/evidence-library-v0.1.json'
import { normalizeShiFields, scoreMatrix, scoreValue, defaultBasisChoices, defaultSpecs, type ShiSettings, type ShiFields, type CurveFamily } from '../observed/shi-recompute'
import { PROVIDED_DATASETS } from '../workspace/catalog'

// 2026-11-16 연구자 결정: 화학성 문헌 기준 = 흙토람 적정범위(기준 v0.2). docs/domain/scoring-references-v0.1.md ⑧
const upland = normalizeShiFields(uplandPayload)
const paddy = normalizeShiFields(paddyPayload)
const lit = (data: ShiFields, key: string) => data.indicators.find((indicator) => indicator.key === key)!.literatureSpec!

function scoreOf(data: ShiFields, key: string, value: number): number {
  const i = data.indicators.findIndex((indicator) => indicator.key === key)
  const settings: ShiSettings = {
    included: data.indicators.map(() => true), weighting: 'equal', integration: 'additive',
    gradeCuts: [...data.gradeCutsDefault], basis: defaultBasisChoices(data), specs: defaultSpecs(data),
  }
  const one = { ...data, rawValues: [data.rawValues[0].map((v, k) => (k === i ? value : v))] }
  return scoreMatrix(one, settings)[0][i] * 100
}

describe('흙토람 화학성 적정범위(기준 v0.2)', () => {
  it('밭: 유효인산 300–550, Ca 5.0–6.0, Mg 1.5–2.0, pH 6.0–7.0, K 0.50–0.80', () => {
    expect([lit(upland, 'available_phosphorus').optLow, lit(upland, 'available_phosphorus').optHigh]).toEqual([300, 550])
    expect(scoreOf(upland, 'available_phosphorus', 550)).toBe(100)
    expect(scoreOf(upland, 'available_phosphorus', 551)).toBeLessThan(100)
    expect(uplandPayload.indicators.find((item) => item.key === 'available_phosphorus')?.literature_note)
      .toBe('농촌진흥청 밭 적정범위(300–550 mg/kg)')
    expect([lit(upland, 'exchangeable_ca').optLow, lit(upland, 'exchangeable_ca').optHigh]).toEqual([5, 6])
    expect([lit(upland, 'exchangeable_mg').optLow, lit(upland, 'exchangeable_mg').optHigh]).toEqual([1.5, 2])
    expect([lit(upland, 'ph').optLow, lit(upland, 'ph').optHigh]).toEqual([6, 7])
    expect([lit(upland, 'exchangeable_k').optLow, lit(upland, 'exchangeable_k').optHigh]).toEqual([0.5, 0.8])
  })

  it('논: pH 5.5–6.5, 유효인산 80–120, K 0.20–0.30, Ca 5.0–6.0, Mg 1.5–2.0, 유효규산 157 이상', () => {
    expect([lit(paddy, 'ph').optLow, lit(paddy, 'ph').optHigh]).toEqual([5.5, 6.5])
    expect([lit(paddy, 'available_phosphorus').optLow, lit(paddy, 'available_phosphorus').optHigh]).toEqual([80, 120])
    expect([lit(paddy, 'exchangeable_k').optLow, lit(paddy, 'exchangeable_k').optHigh]).toEqual([0.2, 0.3])
    expect([lit(paddy, 'exchangeable_ca').optLow, lit(paddy, 'exchangeable_ca').optHigh]).toEqual([5, 6])
    expect([lit(paddy, 'exchangeable_mg').optLow, lit(paddy, 'exchangeable_mg').optHigh]).toEqual([1.5, 2])
    expect(lit(paddy, 'available_silicate').upper).toBe(157)
  })

  it('EC: 2.0 이하는 만점, 넘으면 감점(밭)', () => {
    expect(scoreOf(upland, 'ec', 0.5)).toBe(100)
    expect(scoreOf(upland, 'ec', 2.0)).toBe(100)
    expect(scoreOf(upland, 'ec', 2.2)).toBeLessThan(100)
    expect(scoreOf(upland, 'ec', 5)).toBe(0)
  })

  it('유기물: 20 이상 만점, 30 초과도 감점하지 않음(밭·논)', () => {
    for (const data of [upland, paddy]) {
      expect(scoreOf(data, 'organic_matter', 20)).toBe(100)
      expect(scoreOf(data, 'organic_matter', 60)).toBe(100)
      expect(scoreOf(data, 'organic_matter', 18)).toBeLessThan(100)
    }
  })

  it('밭 CEC: 적정범위 하한 10부터 만점, 아래에서 감점(네 함수 모두)', () => {
    expect(lit(upland, 'cation_exchange_capacity').upper).toBe(10)
    const spec = { ...lit(upland, 'cation_exchange_capacity'), literature: true }
    for (const curve of ['linear', 'nonlinear', 'cnd', 'aicc'] as CurveFamily[]) {
      for (const value of [10, 12.5, 15, 20]) expect(scoreValue(value, 'more', spec, curve)).toBe(1)
      expect(scoreValue(8, 'more', spec, curve)).toBeLessThan(1)
    }
    expect(lit(paddy, 'cation_exchange_capacity')).toBeNull()
  })

  it('공개 방법·근거는 실제 점수화와 통합 규칙을 명시한다', () => {
    const method = (id: string) => framework.methods.find((item) => item.method_id === id)!
    expect(method('pca_mds').formula_reference).toContain('병렬분석 95%')
    expect(method('cnd_score').formula_reference).toContain('Φ((x−μ)/σ)')
    expect(method('nonlinear_curve_family').summary).toContain('중앙값')
    expect(method('repca_weight')).toBeDefined()
    expect(method('nemerow_index').formula_reference).toContain('(n−1)/n×100')
    expect(method('area_index').formula_reference).toContain('((ΣS)²−ΣS²)/(n(n−1))×100')
    expect(method('sensitivity_index_si').summary).not.toContain('지표 배열 순서')
    expect(method('area_index').summary).toContain('순서와 무관')
    expect(framework.stage_gates[1].unlock_requirements.join(' ')).toContain('시군 단위 군집 부트스트랩')
    expect(evidence.indicators.find((item) => item.key === 'cation_exchange_capacity')?.scoring_candidate.note).toContain('10 이상 만점')
  })

  it('기준 버전 v0.2, 내 자료 양식이 고정하는 기준 해시가 지금 아티팩트와 같다', () => {
    expect(upland.referenceVersion).toBe('밭 2025-07 코호트 · v0.2')
    expect(paddy.referenceVersion).toBe('논 2025-07 코호트 · v0.2')
    expect(PROVIDED_DATASETS.find((d) => d.landUse === 'upland')!.referenceContentSha256).toBe(upland.contentSha256)
    expect(PROVIDED_DATASETS.find((d) => d.landUse === 'paddy')!.referenceContentSha256).toBe(paddy.contentSha256)
    expect(uplandPayload.reference_default.shi_mean).toBe(53.77)
    expect(paddyPayload.reference_default.shi_mean).toBe(50.45)
  })
})
