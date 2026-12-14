import { describe, expect, it } from 'vitest'
import payload from '../../public/shi-fields-v0.1.json'
import paddyPayload from '../../public/shi-fields-paddy-v0.1.json'
import { normalizeShiFields } from '../observed/shi-recompute'
import { niasSettings } from '../observed/nias-preset'
import { absoluteSettings } from '../observed/absolute-preset'
import { cashSettings } from '../observed/cash-preset'
import { diagnoseField } from '../observed/diagnosis'
import { diagnosisLiteratureNote, diagnosisWeakLabel, mayShowManagement } from '../observed/diagnosis-presentation'
import { impossibleMeasurementReason } from '../workspace/numeric-contract'

const data = normalizeShiFields(payload)
const index = (key: string) => data.indicators.findIndex((ind) => ind.key === key)
const one = (key: string, value: number, settings = niasSettings(data)) => {
  const row = data.indicators.map((_, i) => i === index(key) ? value : null)
  return diagnoseField(data, settings, row)!
}
const note = (key: string, value: number, settings = niasSettings(data)) => {
  const result = one(key, value, settings)
  return diagnosisLiteratureNote(data.indicators[index(key)], result.perIndicator[0], key === 'ec' ? 'dS/m' : key === 'exchangeable_k' || key === 'cation_exchange_capacity' ? 'cmol⁺/kg' : '', settings)
}

describe('진단 표시 기준(점수는 변경하지 않음)', () => {
  it('파일 올리기와 같은 불가능 입력 판정: 음수·pH·백분율·용적밀도·계산 안전 범위', () => {
    expect(impossibleMeasurementReason('ph', -1)).toMatch(/0 이상/)
    expect(impossibleMeasurementReason('ph', 46023)).toMatch(/14/)
    expect(impossibleMeasurementReason('water_stable_aggregates', 500)).toMatch(/100%/)
    expect(impossibleMeasurementReason('water_stable_aggregates', 1e308)).toMatch(/안전 범위/)
    expect(impossibleMeasurementReason('bulk_density', 0)).toMatch(/0 초과/)
    expect(impossibleMeasurementReason('water_stable_aggregates', 100)).toBeNull()
    expect(impossibleMeasurementReason('ph', 14)).toBeNull()
  })
  it('그림 1 EC 0.551은 20점이지만 문헌 적정 안: 관리 문구 대신 상대 구간 설명', () => {
    const result = one('ec', 0.551)
    expect(result.perIndicator[0].score).toBe(20)
    expect(result.constraints[0].key).toBe('ec')
    expect(note('ec', 0.551)).toContain('그림 1 구간 기준 낮은 쪽 · 문헌 적정범위(2 dS/m 이하) 안')
    expect(mayShowManagement(data.indicators[index('ec')], result.constraints[0])).toBe(false)
  })
  it('K 0.598과 CEC 11.1의 취약 계단도 문헌 안이면 관리 후보를 숨긴다', () => {
    for (const [key, value] of [['exchangeable_k', 0.598], ['cation_exchange_capacity', 11.1]] as const) {
      const result = one(key, value)
      expect(result.perIndicator[0].score).toBe(40)
      expect(result.constraints).toHaveLength(1)
      expect(note(key, value)).toContain('문헌 적정범위(')
      expect(mayShowManagement(data.indicators[index(key)], result.constraints[0])).toBe(false)
    }
  })
  it('K 6.73은 100점 그대로 문헌 적정범위 초과만 참고로 표시한다', () => {
    const result = one('exchangeable_k', 6.73)
    expect(result.perIndicator[0].score).toBe(100)
    expect(result.constraints).toHaveLength(0)
    expect(note('exchangeable_k', 6.73)).toBe('문헌 적정범위(0.5–0.8 cmol⁺/kg) 초과')
  })
  it('절대후보·CASH·현행과 문헌 없는 지표에서도 표시와 취약 기준이 일관된다', () => {
    const absolute = absoluteSettings(data)
    const cash = cashSettings(data)
    expect(note('ec', 0.551, absolute)).toBeNull()
    expect(note('ec', 0.551, cash)).toBeNull()
    expect(diagnosisWeakLabel(absolute)).toBe('40점 이하')
    expect(diagnosisWeakLabel(cash)).toBe('40점 미만')
    expect(diagnosisWeakLabel({ ...cash, preset: undefined, gradeCuts: [20, 65, 80, 90] })).toBe('65점 미만')
    const noLiterature = one('water_stable_aggregates', 1)
    expect(noLiterature.constraints).toHaveLength(1)
    expect(mayShowManagement(data.indicators[index('water_stable_aggregates')], noLiterature.constraints[0])).toBe(true)
  })
  it('논의 문헌 범위와 문헌 기준이 빠진 내 자료에서 안전하게 동작한다', () => {
    const paddy = normalizeShiFields(paddyPayload)
    const paddyK = paddy.indicators.find((indicator) => indicator.key === 'exchangeable_k')!
    const highK = one('exchangeable_k', 6.73).perIndicator[0]
    const scored = { ...highK, value: 0.6 }
    expect(diagnosisLiteratureNote(paddyK, scored, 'cmol⁺/kg', niasSettings(data))).toContain('0.2–0.3 cmol⁺/kg) 초과')
    const noSpec = { ...paddyK, literatureSpec: null }
    expect(diagnosisLiteratureNote(noSpec, scored, 'cmol⁺/kg', niasSettings(data))).toBeNull()
    expect(mayShowManagement(noSpec, { ...scored, weak: true })).toBe(true)
  })
})
