import { describe, expect, it } from 'vitest'
import fields from '../../public/shi-fields-v0.1.json'
import paddyFields from '../../public/shi-fields-paddy-v0.1.json'
import { normalizeShiFields, type ShiSettings } from '../observed/shi-recompute'
import { defaultSettings } from '../context/WorkingFrameworkContext'
import { hasConsistentPcaWeighting, isVersionedShiSettings } from '../observed/shi-frameworks'
import type { AppliedMdsSelection } from '../observed/mds-selection'
import {
  PRESET_IDS, currentSettingsFrom, hasBuiltinFrameworks, presetHeadline, presetSettings, repairPresetSettings,
} from '../observed/preset-registry'

const data = normalizeShiFields(fields)
const paddy = normalizeShiFields(paddyFields)
const count = data.indicators.length
const pcaApplied = { method: 'PCA-MDS', matched: 5, dropped: [], provenance: { methodKey: 'pca', sourceSha256: data.sourceSha256 } } as unknown as AppliedMdsSelection
/** 2단계 PCA 선발을 적용한 현행 설정(지표 5개 + PCA 가중 벡터). */
const pcaCurrent: ShiSettings = {
  ...defaultSettings(data),
  included: data.indicators.map((_, i) => i < 5),
  weightOverrides: { commonality: Array<number>(count).fill(0.5), variance_ratio: Array<number>(count).fill(0.2) },
}

describe('내장 평가체계 고르기와 저장 검증', () => {
  it('세 내장 체계 모두 저장 검증을 통과한다(절대기준 포함)', () => {
    for (const id of PRESET_IDS) expect(isVersionedShiSettings(presetSettings(id, data)), id).toBe(true)
    expect(isVersionedShiSettings({ ...presetSettings('nias-v1', data), preset: 'unknown' })).toBe(false)
    expect(isVersionedShiSettings({ ...presetSettings('nias-absolute', data), weighting: 'equal' })).toBe(false)
  })

  it('현행 방식에서 PCA 선발을 쓰던 중 내장 체계로 바꿔도 작업 저장이 된다', () => {
    for (const id of PRESET_IDS) {
      const next = presetSettings(id, data, pcaCurrent, pcaCurrent)
      expect(hasConsistentPcaWeighting(next, pcaApplied), id).toBe(true)
      expect(isVersionedShiSettings(next), id).toBe(true)
      // 선발 기록은 돌아갈 현행 설정의 것이다 — 기록만 사라지면 그 설정의 PCA 가중 벡터가 근거를 잃는다.
      expect(hasConsistentPcaWeighting(next, null), id).toBe(false)
    }
  })

  it('내장 체계 자체는 선발 가중 벡터나 선발 기록을 가질 수 없다', () => {
    const preset = presetSettings('nias-v1', data)
    expect(hasConsistentPcaWeighting(preset, null)).toBe(true)
    expect(hasConsistentPcaWeighting(preset, pcaApplied)).toBe(false)
    expect(hasConsistentPcaWeighting({ ...preset, weightOverrides: pcaCurrent.weightOverrides }, pcaApplied)).toBe(false)
  })

  it('현행 방식으로 돌아가면 고르기 전 설정을, 없으면 기본 설정을 쓴다', () => {
    const viaPrevious = currentSettingsFrom(data, presetSettings('cash-v2', data, pcaCurrent, pcaCurrent))
    expect(viaPrevious).toBe(pcaCurrent)
    const bare = currentSettingsFrom(data, presetSettings('nias-absolute', data))
    expect(bare.preset).toBeUndefined()
    expect(bare.included.every(Boolean)).toBe(true)
    expect(bare.weighting).toBe('equal')
    expect(isVersionedShiSettings(bare)).toBe(true)
    expect(currentSettingsFrom(data, pcaCurrent)).toBe(pcaCurrent)
  })

  it('지표 선택이 내장 체계와 달라진 저장 설정은 같은 세부 선택으로 다시 만든다', () => {
    const v1 = presetSettings('nias-v1', data)
    expect(repairPresetSettings(data, v1)).toBe(v1)
    const broken: ShiSettings = { ...v1, included: pcaCurrent.included, weightOverrides: pcaCurrent.weightOverrides }
    const fixed = repairPresetSettings(data, broken)
    expect(fixed.preset).toBe('nias-v1')
    expect(fixed.included).toEqual(v1.included)
    expect(fixed.weightOverrides).toBeUndefined()
    expect(repairPresetSettings(data, pcaCurrent)).toBe(pcaCurrent)
  })

  it('머리 줄 이름: 체계 이름 · 가중 방식 · 세부 선택 변경', () => {
    expect(presetHeadline(defaultSettings(data))).toBeNull()
    expect(presetHeadline(presetSettings('nias-absolute', data))).toBe('v1 + EC·BD 절대기준 · 2025-07 기준 · 고정 가중치(재-PCA, 2025-07 기준)')
    expect(presetHeadline(presetSettings('nias-v1', data))).toBe('농과원 평가체계(안) v1 · 2025-07 기준 · 고정 가중치(재-PCA, 2025-07 기준)')
    expect(presetHeadline(presetSettings('cash-v2', data), '단순평균')).toContain('· 단순평균')
  })

  it('내장 체계를 고를 수 있는 자료는 제공 자료 밭뿐이다', () => {
    expect(hasBuiltinFrameworks(data, 'upland')).toBe(true)
    expect(hasBuiltinFrameworks(paddy, 'paddy')).toBe(false)
    expect(hasBuiltinFrameworks({ ...data, referenceVersion: 'local-1' }, 'upland')).toBe(false)
  })
})
