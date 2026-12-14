import { describe, expect, it } from 'vitest'
import fields from '../../public/shi-fields-v0.1.json'
import { DEFAULT_GRADE_CUTS, GRADE_LABELS, NIAS_GRADE_LABELS, normalizeShiFields } from '../observed/shi-recompute'
import { CASH_DEFAULT, CASH_NAME, cashSettings, presetDiffers, presetName } from '../observed/cash-preset'
import { NIAS_DEFAULT, NIAS_NAME, NIAS_WEIGHTS, niasSettings } from '../observed/nias-preset'
import {
  BUILTIN_FRAMEWORKS, FRAMEWORK_IDS, FRAMEWORK_STATUS_LABEL, PRESET_IDS, frameworkIdOf, frameworkOf, frameworksByStatus,
  isFrameworkAvailable, presetChoiceValue, presetChoicesDiffer, presetDisplayName, presetSettings, updatePresetChoice,
} from '../observed/preset-registry'

const data = normalizeShiFields(fields)
const TEN = ['cation_exchange_capacity', 'organic_matter', 'exchangeable_k', 'ec', 'dehydrogenase_activity',
  'available_phosphorus', 'beta_glucosidase_activity', 'water_stable_aggregates', 'bulk_density', 'ph']

describe('내장 평가체계 레지스트리', () => {
  it('상태 기본값: 현행·CASH v2는 연구용, 농과원 v1은 확정', () => {
    expect(FRAMEWORK_IDS).toEqual(['current', 'nias-v1', 'nias-absolute', 'cash-v2'])
    expect(BUILTIN_FRAMEWORKS.current.status).toBe('research')
    expect(BUILTIN_FRAMEWORKS['nias-v1'].status).toBe('candidate')
    expect(BUILTIN_FRAMEWORKS['cash-v2'].status).toBe('candidate')
    expect(frameworksByStatus('confirmed')).toEqual([])
    expect(frameworksByStatus('research').map((fw) => fw.id)).toEqual(['current'])
    expect(FRAMEWORK_STATUS_LABEL).toEqual({ research: '연구용', candidate: '확정 전 후보 · 연구진 검토 중', confirmed: '확정' })
  })

  it('이름·버전·지표·가중치·등급 메타데이터가 동결값과 같다', () => {
    for (const id of FRAMEWORK_IDS) expect(BUILTIN_FRAMEWORKS[id].id).toBe(id)
    expect(BUILTIN_FRAMEWORKS.current.name).toBe('현행 방식')
    expect(BUILTIN_FRAMEWORKS['nias-v1'].name).toBe(NIAS_NAME)
    expect(BUILTIN_FRAMEWORKS['cash-v2'].name).toBe(CASH_NAME)
    expect(BUILTIN_FRAMEWORKS['nias-absolute'].status).toBe('candidate')
    expect(BUILTIN_FRAMEWORKS['nias-v1'].version).toBe('v1 · 2025-07')
    expect(BUILTIN_FRAMEWORKS['cash-v2'].version).toBe('v2 · 2025-07')
    expect(BUILTIN_FRAMEWORKS.current.indicatorKeys).toBeNull()
    for (const id of PRESET_IDS) {
      const fw = BUILTIN_FRAMEWORKS[id]
      expect(fw.indicatorKeys).toEqual(TEN)
      expect(fw.weights.fixed).toBe(NIAS_WEIGHTS)
      expect(fw.grades.cuts).toEqual(DEFAULT_GRADE_CUTS)
      expect(fw.grades.labels).toBe(NIAS_GRADE_LABELS)
      expect(fw.grades.siteLabels).toBe(GRADE_LABELS)
    }
    expect(BUILTIN_FRAMEWORKS['nias-v1'].scoring.curve).toBe('step')
    expect(BUILTIN_FRAMEWORKS['nias-v1'].weights.default).toBe('fixed')
    expect(BUILTIN_FRAMEWORKS['cash-v2'].scoring.curve).toBe('cnd')
    expect(BUILTIN_FRAMEWORKS['cash-v2'].weights.default).toBe('equal')
    expect(BUILTIN_FRAMEWORKS['nias-v1'].choices?.defaults).toBe(NIAS_DEFAULT)
    expect(BUILTIN_FRAMEWORKS['cash-v2'].choices?.defaults).toBe(CASH_DEFAULT)
  })

  it('적용 범위: 프리셋은 제공 자료 밭에서만, 현행은 언제나', () => {
    for (const id of PRESET_IDS) {
      expect(isFrameworkAvailable(id, data, 'upland')).toBe(true)
      expect(isFrameworkAvailable(id, data, 'paddy')).toBe(false)
      expect(isFrameworkAvailable(id, { referenceVersion: 'local-abc' }, 'upland')).toBe(false)
      expect(BUILTIN_FRAMEWORKS[id].availability.description).toBe('밭 814포장 제공 자료 전용')
    }
    expect(isFrameworkAvailable('cash-v2', { ...data, rawValues: data.rawValues.slice(1) }, 'upland')).toBe(false)
    expect(isFrameworkAvailable('cash-v2', { ...data, referenceVersion: '논 2025-07 코호트 · v0.2' }, 'upland')).toBe(false)
    expect(isFrameworkAvailable('current', { referenceVersion: 'local-abc' }, 'paddy')).toBe(true)
  })

  it('설정 생성은 기존 프리셋 함수와 같은 결과를 낸다', () => {
    expect(presetSettings('nias-v1', data)).toEqual(niasSettings(data))
    expect(presetSettings('cash-v2', data)).toEqual(cashSettings(data))
    const nias = niasSettings(data, { ...NIAS_DEFAULT, weak: 'lt40' })
    const cash = cashSettings(data, { ...CASH_DEFAULT, weights: 'fixed' })
    expect(presetSettings('nias-v1', data, nias, cash)).toEqual(niasSettings(data, nias.niasChoices, cash))
    expect(presetSettings('cash-v2', data, cash)).toEqual(cashSettings(data, cash.cashChoices))
    expect(presetChoiceValue('nias-v1', nias, 'weak')).toBe('lt40')
    expect(presetChoiceValue('cash-v2', nias, 'weights')).toBe('equal')
    expect(updatePresetChoice('cash-v2', data, cash, 'grades', 'site').cashChoices).toEqual({ ...CASH_DEFAULT, weights: 'fixed', grades: 'site' })
  })

  it('설정에서 평가체계·이름·세부 선택 차이를 찾는다', () => {
    const nias = niasSettings(data)
    const cash = cashSettings(data, { ...CASH_DEFAULT, log: 'off' })
    const current = nias.previousSettings ?? { ...nias, preset: undefined }
    expect(frameworkIdOf(current)).toBe('current')
    expect(frameworkOf(nias).id).toBe('nias-v1')
    for (const settings of [nias, cash, current]) {
      expect(presetDisplayName(settings)).toBe(presetName(settings))
      expect(presetChoicesDiffer(settings)).toBe(presetDiffers(settings))
    }
    expect(presetChoicesDiffer(cash)).toBe(true)
  })
})
