import { describe, expect, it } from 'vitest'
import { inspectLocalDatasetTable } from '../workspace/csv-import'
import { localShiFields } from '../workspace/ProjectDatasetContext'
import { normalizeShiFields } from '../observed/shi-recompute'
import payload from '../../public/shi-fields-v0.1.json'
import paddyPayload from '../../public/shi-fields-paddy-v0.1.json'
import { knownIndicator } from '../workspace/catalog'
import { datasetTemplateHeaders } from '../workspace/dataset-template'
import { createLocalDatasetRecord } from '../workspace/store'

describe('업로드 토성 맥락', () => {
  it('논 업로드는 토성을 붙여도 관측 분포를 기본으로, NRCS는 선택으로 둔다', () => {
    const rows = Array.from({ length: 30 }, (_, i) => ['논', '경기', '사양토', String(1.2 + i * 0.01)])
    const result = inspectLocalDatasetTable([['토지이용', '권역', '토성', '용적밀도'], ...rows], { fileName: 'paddy-texture.csv' })
    expect(result.dataset.landUse).toBe('paddy')
    const record = createLocalDatasetRecord({ ...result.dataset, measurementMethodConfirmed: false, referenceContentSha256: paddyPayload.content_sha256, sourceSha256: 'b'.repeat(64), contentSha256: 'c'.repeat(64), name: '논 시험', analysisUnit: 'independent_plot_row' })
    const fields = localShiFields(record, normalizeShiFields(paddyPayload))
    expect(fields.indicators[0].defaultBasis).toBe('cohort')
    expect(fields.indicators[0].literatureSpec).not.toBeNull()
    expect(fields.indicators[0].literatureNote).toContain('논 적용 주의')
    expect(knownIndicator('soil_hardness', 'paddy')?.unit).toBe('kg/cm²')
    expect(knownIndicator('bulk_density', 'paddy')?.unit).toBe('Mg/m³')
    expect(knownIndicator('exchangeable_ca', 'paddy')?.unit).toBe('cmol⁺/kg')
    expect(knownIndicator('available_silicate', 'paddy')?.unit).toBe('mg/kg')
    const headers = datasetTemplateHeaders('paddy')
    expect(headers).toContain('경도 (kg/cm²)')
    expect(headers).toContain('용적밀도 (Mg/m³)')
    expect(headers).toContain('우레아제(URE) (NH₄-N μg/g/2h)')
    expect(headers).toContain('양이온교환용량 (cmol⁺/kg)')
  })

  it('한글 토성과 입도만 있는 파일을 인식하되 분석 지표에 넣지 않는다', () => {
    const rows = Array.from({ length: 30 }, (_, i) => ['밭', '경기', i % 2 ? '사양토' : '', i % 2 ? '' : '65', i % 2 ? '' : '25', i % 2 ? '' : '10', String(1.2 + i * 0.01)])
    const result = inspectLocalDatasetTable([['토지이용', '권역', '토성', '모래 %', '미사 %', '점토 %', '용적밀도'], ...rows], { fileName: 'texture.csv' })
    expect(result.dataset.indicatorKeys).toEqual(['bulk_density'])
    expect(result.dataset.textures?.[0]).toMatchObject({ texture: 'sandy_loam', clay: 10 })
    expect(result.dataset.textures?.[1]).toMatchObject({ texture: 'sandy_loam' })
    const record = createLocalDatasetRecord({ ...result.dataset, measurementMethodConfirmed: false, referenceContentSha256: 'a'.repeat(64), sourceSha256: 'b'.repeat(64), contentSha256: 'c'.repeat(64), name: '시험', analysisUnit: 'independent_plot_row' })
    const fields = localShiFields(record, normalizeShiFields(payload))
    expect(fields.indicators[0].defaultBasis).toBe('literature')
    expect(fields.indicators[0].textureGroups).toBeDefined()
  })
})
