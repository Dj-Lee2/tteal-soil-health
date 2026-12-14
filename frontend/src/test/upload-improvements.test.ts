import { describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { inspectLocalDatasetCsv, DatasetImportError } from '../workspace/csv-import'
import { createDatasetTemplateXlsx } from '../workspace/xlsx-template'
import { inspectLocalDatasetXlsx } from '../workspace/xlsx-import'
import { localLiteratureSpec, localShiFields } from '../workspace/ProjectDatasetContext'
import { canonicalLocalDatasetContent, hasValidLocalDatasetContent, sha256Text } from '../workspace/hash'
import { PROVIDED_DATASETS } from '../workspace/catalog'
import { createLocalDatasetRecord, parseWorkspaceV2State } from '../workspace/store'
import { normalizeShiFields } from '../observed/shi-recompute'
import { uniqueProjectName } from '../workspace/project-name'
import upland from '../../public/shi-fields-v0.1.json'
import paddy from '../../public/shi-fields-paddy-v0.1.json'

const rows = Array.from({ length: 32 }, (_, i) => `밭,${6 + i / 100},${20 + i},${1 + i / 100}`).join('\n')

describe('업로드 검토', () => {
  it('물리적으로 불가능한 값은 완전사례에서 제외하고 관측 범위 밖은 경고한다', () => {
    const text = `토지이용,pH,유기물,EC\n${rows}`.replace('밭,6,20,1', '밭,65,-10,999')
    const result = inspectLocalDatasetCsv(text, { fileName: '이상.csv' })
    expect(result.dataset.completeRows).toBe(31)
    expect(result.dataset.excludedRows).toBe(1)
    expect(result.preview.valueWarnings.find((x) => x.name === 'pH')).toMatchObject({ impossible: [2], outside: [] })
    expect(result.preview.valueWarnings.find((x) => x.name === '유기물')).toMatchObject({ impossible: [2], outside: [] })
    expect(result.preview.valueWarnings.find((x) => x.name === 'EC')).toMatchObject({ impossible: [], outside: [2] })
  })

  it('열 이름의 다른 단위를 변환 없이 알린다', () => {
    const result = inspectLocalDatasetCsv(`토지이용,pH,유기물(%),EC\n${rows}`, { fileName: '단위.csv' })
    expect(result.preview.unitWarnings).toContainEqual({ name: '유기물', found: '%', expected: 'g/kg' })
    expect(result.dataset.values[0][1]).toBe(20)
  })

  it('괄호 외 대괄호·공백 단위도 확인하지만 같은 단위에는 경고하지 않는다', () => {
    expect(inspectLocalDatasetCsv(`토지이용,pH,유기물[mg/kg],EC\n${rows}`, { fileName: '대괄호.csv' }).preview.unitWarnings).toContainEqual({ name: '유기물', found: 'mg/kg', expected: 'g/kg' })
    expect(inspectLocalDatasetCsv(`토지이용,pH,유기물 g/kg,EC\n${rows}`, { fileName: '같은단위.csv' }).preview.unitWarnings).toEqual([])
  })

  it('빈 엑셀 양식은 지표가 없는 시트가 아니라 측정값 누락으로 알린다', () => {
    const bytes = createDatasetTemplateXlsx(['토지이용', '권역', 'pH', '유기물'], { sheetName: '밭 양식', landUseLabel: '밭' })
    expect(() => inspectLocalDatasetXlsx(bytes, { fileName: '빈양식.xlsx' })).toThrowError(DatasetImportError)
    try { inspectLocalDatasetXlsx(bytes, { fileName: '빈양식.xlsx' }) }
    catch (error) { expect((error as DatasetImportError).message).toContain('지표 열에 측정값이 하나도 없습니다') }
  })
  it('설명 시트를 건너뛰어 지표가 있는 첫 시트의 이름을 알려 준다', () => {
    const workbook = '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="설명" r:id="rId1"/><sheet name="분석자료" r:id="rId2"/></sheets></workbook>'
    const rels = '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>'
    const sheet = (lines: string[][]) => `<worksheet><sheetData>${lines.map((line, i) => `<row r="${i + 1}">${line.map((value, j) => `<c r="${String.fromCharCode(65 + j)}${i + 1}" t="inlineStr"><is><t>${value}</t></is></c>`).join('')}</row>`).join('')}</sheetData></worksheet>`
    const table = [['토지이용', 'pH', '유기물', 'EC'], ...rows.split('\n').map((r) => r.split(','))]
    const zip = zipSync({ 'xl/workbook.xml': strToU8(workbook), 'xl/_rels/workbook.xml.rels': strToU8(rels), 'xl/worksheets/sheet1.xml': strToU8(sheet([['설명', '파일 내용']])), 'xl/worksheets/sheet2.xml': strToU8(sheet(table)) })
    const result = inspectLocalDatasetXlsx(zip, { fileName: '시트.xlsx' })
    expect(result.preview.sheetName).toBe('분석자료')
    expect(result.dataset.completeRows).toBe(32)
  })
})

describe('내 자료 문헌 기준', () => {
  it('확인 시 제공 자료의 적정·만점값과 내 자료 백분위로 문헌 점수 경계를 만든다', () => {
    const template = normalizeShiFields(upland)
    const ph = template.indicators.find((x) => x.key === 'ph')!
    const om = template.indicators.find((x) => x.key === 'organic_matter')!
    expect(localLiteratureSpec(ph, 5.2, 8.3)).toEqual({ lower: 5.2, optLow: 6, optHigh: 7, upper: 8.3 })
    expect(localLiteratureSpec(om, 8, 43)).toEqual({ lower: 8, upper: 20, optLow: 8, optHigh: 20 })
    expect(localLiteratureSpec(normalizeShiFields(paddy).indicators.find((x) => x.key === 'bulk_density')!, 1, 2)).toBeNull()
  })
  it('측정법 확인값은 v3 해시에 포함되고 복원·변조 검사 뒤에만 문헌 기준을 연다', async () => {
    const inspected = inspectLocalDatasetCsv(`토지이용,pH,유기물,EC\n${rows}`, { fileName: '문헌.csv' })
    const base = { ...inspected.dataset, name: '문헌', analysisUnit: 'independent_plot_row' as const,
      sourceSha256: 'a'.repeat(64), referenceContentSha256: PROVIDED_DATASETS[0].referenceContentSha256 }
    const content = { ...base, measurementMethodConfirmed: true }
    const record = createLocalDatasetRecord({ ...content, contentSha256: await sha256Text(canonicalLocalDatasetContent(content)) }, { id: 'dataset-method', now: '2026-11-17T00:00:00Z' })
    const state = parseWorkspaceV2State({ schemaVersion: 'soil-workspace-v2', revision: 1, projects: [], localDatasets: [record], datasetTombstones: [] })
    expect(state?.localDatasets[0]).toEqual(record)
    expect(await hasValidLocalDatasetContent(record)).toBe(true)
    const local = localShiFields(record, normalizeShiFields(upland))
    expect(local.indicators.find((x) => x.key === 'ph')?.defaultBasis).toBe('literature')
    expect(local.indicators.find((x) => x.key === 'ph')?.literatureSpec?.optLow).toBe(6)
    const legacy = createLocalDatasetRecord({ ...base, contentSha256: await sha256Text(canonicalLocalDatasetContent(base)) }, { id: 'dataset-legacy', now: '2026-11-17T00:00:00Z' })
    expect(legacy.schemaVersion).toBe('local-dataset-v2')
    expect(localShiFields(legacy, normalizeShiFields(upland)).indicators.find((x) => x.key === 'ph')?.literatureSpec).toBeNull()
    const cohort = localShiFields({ ...record, measurementMethodConfirmed: false }, normalizeShiFields(upland))
    expect(cohort.indicators.find((x) => x.key === 'ph')?.literatureSpec).toBeNull()
    expect(local.referenceMean).toBeGreaterThan(cohort.referenceMean)
    expect(cohort.indicators.every((x) => x.defaultBasis === 'cohort')).toBe(true)
    expect(await hasValidLocalDatasetContent({ ...record, measurementMethodConfirmed: false })).toBe(false)
    expect(parseWorkspaceV2State({ schemaVersion: 'soil-workspace-v2', revision: 1, projects: [], localDatasets: [{ ...record, measurementMethodConfirmed: 'true' }], datasetTombstones: [] })).toBeNull()
  })
  it('중복 이름에는 비어 있는 다음 번호를 붙인다', () => {
    expect(uniqueProjectName('분석', ['분석', '분석 (3)'])).toBe('분석 (2)')
    expect(uniqueProjectName('분석', ['다른 분석'])).toBe('분석')
  })
})
