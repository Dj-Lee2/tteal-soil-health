import { describe, expect, it } from 'vitest'
import uplandPayload from '../../public/shi-fields-v0.1.json'
import paddyPayload from '../../public/shi-fields-paddy-v0.1.json'
import { parseMdsSelectionProvenance, selectionPrepIsStale } from '../observed/mds-selection'
import { displayMethodLabel, EO_MDS, eoMethodLabel, matchingPreset, presetCoverage, selectionMatchesPreset } from '../observed/indicator-sets'

const upland = uplandPayload.indicators.map((indicator) => indicator.key)
const paddy = paddyPayload.indicators.map((indicator) => indicator.key)

describe('EO-MDS 지표 세트', () => {
  it('밭 기준 자료에는 10개 모두, 논에는 EC가 없어 9개가 있다', () => {
    expect(presetCoverage(EO_MDS, upland)).toEqual({ present: [...EO_MDS.keys], missing: [] })
    const p = presetCoverage(EO_MDS, paddy)
    expect(p.present).toHaveLength(9)
    expect(p.missing).toEqual(['ec'])
  })

  it('물리 2·화학 6·생물 2이고 모든 지표에 약어가 있다', () => {
    const domainOf = new Map(uplandPayload.indicators.map((indicator) => [indicator.key, indicator.domain]))
    const count = (d: string) => EO_MDS.keys.filter((key) => domainOf.get(key) === d).length
    expect([count('physical'), count('chemical'), count('biological')]).toEqual([2, 6, 2])
    expect(EO_MDS.keys.every((key) => EO_MDS.labels[key])).toBe(true)
  })

  it('선택이 세트(자료에 있는 지표만)와 정확히 같을 때만 같은 세트로 본다', () => {
    const paddyPresent = presetCoverage(EO_MDS, paddy).present
    expect(selectionMatchesPreset(EO_MDS, paddyPresent, paddy)).toBe(true)
    expect(selectionMatchesPreset(EO_MDS, [...paddyPresent, 'total_nitrogen'], paddy)).toBe(false)
    expect(selectionMatchesPreset(EO_MDS, paddyPresent.slice(1), paddy)).toBe(false)
    expect(selectionMatchesPreset(EO_MDS, [], ['total_nitrogen'])).toBe(false)
    expect(matchingPreset(EO_MDS.keys, upland)).toBe(EO_MDS)
  })

  it('직접 고르기 기록 이름은 세트와 같을 때만 EO-MDS를 밝히고, 예전 이름은 지금 이름으로 읽는다', () => {
    expect(eoMethodLabel(EO_MDS.keys, upland)).toBe('직접 고르기(EO-MDS와 같음)')
    expect(eoMethodLabel(['ph'], upland)).toBe('직접 고르기')
    expect(displayMethodLabel('전문가 지정(EO)')).toBe('직접 고르기')
    expect(displayMethodLabel('전문가 지정(EO) · EO-MDS')).toBe('직접 고르기(EO-MDS와 같음)')
    expect(displayMethodLabel('EO-MDS')).toBe('EO-MDS')
  })

  it('EO-MDS 선발 기록(methodKey eo_mds)은 저장·읽기가 되고 전처리가 바뀌어도 낡지 않는다', () => {
    const provenance = { schemaVersion: 'mds-selection-provenance-v1' as const, methodKey: 'eo_mds' as const, artifactSha256: 'a', sourceSha256: 's', inputMode: 'raw' as const, preprocessing: [] }
    expect(parseMdsSelectionProvenance(provenance)?.methodKey).toBe('eo_mds')
    expect(parseMdsSelectionProvenance({ ...provenance, expert: { excluded: [] } })).toBeNull()
    expect(selectionPrepIsStale(provenance, { ph: { outlier: 'iqr', transform: 'log' } }, 'preprocessed')).toBe(false)
  })
})
