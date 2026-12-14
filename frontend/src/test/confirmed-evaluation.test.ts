import fixture from './fixtures/evaluation-upload.csv?raw'
import { describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import payload from '../../public/shi-fields-v0.1.json'
import { normalizeShiFields, computeShi } from '../observed/shi-recompute'
import { niasSettings } from '../observed/nias-preset'
import { BUILTIN_FRAMEWORKS, confirmedFrameworks, confirmedPresetSettings } from '../observed/preset-registry'
import { evaluateConfirmed, evaluationCsv, requiredColumns } from '../observed/confirmed-evaluation'
import { inspectEvaluationCsv, type EvaluationImport } from '../workspace/csv-import'
import { inspectEvaluationXlsx } from '../workspace/xlsx-import'

const template = normalizeShiFields(payload)
const framework = BUILTIN_FRAMEWORKS['nias-v1']
const provided: EvaluationImport = { landUse: 'upland', keys: template.indicators.map((i) => i.key),
  rows: template.rawValues.map((values, i) => ({ number: i + 1, name: null, region: template.regions[i], crop: null, values, invalid: [], yield: null, certificationYear: null, harvestYear: null, texture: null })),
  regionColumn: '권역', cropColumn: null, yieldColumn: null, yearColumn: null }

describe('확정 평가 일괄 모드', () => {
  it('상태와 적용 범위를 필터하고 v2 확정 변경만으로 두 체계가 나온다', () => {
    expect(confirmedFrameworks('upland')).toEqual([])
    expect(confirmedFrameworks('paddy')).toEqual([])
    const registry = { ...BUILTIN_FRAMEWORKS, 'cash-v2': { ...BUILTIN_FRAMEWORKS['cash-v2'], status: 'confirmed' as const } }
    expect(confirmedFrameworks('upland', registry).map((f) => f.id)).toEqual(['cash-v2'])
    const upload = inspectEvaluationCsv(fixture, 'upland')
    expect(evaluateConfirmed(upload, registry['cash-v2'], template).plots).toHaveLength(2)
  })
  it('제공 밭 814포장은 기존 v1 결과와 완전히 같다', () => {
    const result = evaluateConfirmed(provided, framework, template, true)
    expect(result.summary.n).toBe(814)
    expect(result.summary.mean).toBeCloseTo(47.02, 2)
    expect(result.summary.grades).toEqual([14, 203, 485, 112, 0])
    expect(result.plots.map((p) => p.shi)).toEqual(computeShi(template, niasSettings(template)).indices)
    expect(result.byRegion).not.toBeNull()
    expect(result.byCrop).toBeNull()
    expect(result.external).toBeNull()
  })
  it('업로드 밭에서 비숫자·결측 행을 분리하고 v1 산식을 그대로 쓴다', () => {
    const input = inspectEvaluationCsv(fixture, 'upland')
    const report = evaluateConfirmed(input, framework, template)
    expect(report.plots.map((p) => p.name)).toEqual(['포장 A', '포장 B'])
    expect(report.excluded).toEqual([{ number: 3, name: '포장 C', missing: ['용적밀도 (빈칸)'] }, { number: 4, name: '포장 D', missing: ['용적밀도 (숫자가 아닌 값)'] }])
    const indices = framework.indicatorKeys!.map((key) => template.indicators.findIndex((i) => i.key === key))
    const data = { ...template, indicators: indices.map((i) => template.indicators[i]), rawValues: input.rows.slice(0, 2).map((r) => framework.indicatorKeys!.map((key) => r.values[input.keys.indexOf(key)]!)), regions: ['경남', '경남'] }
    expect(report.plots.map((p) => p.shi)).toEqual(computeShi(data, confirmedPresetSettings('nias-v1', data)).indices)
    expect(report.byRegion).not.toBeNull()
    expect(report.byCrop).toEqual([{ name: '기타', summary: report.summary }])
    expect(report.external?.yield?.status).toBe('skipped')
    expect(report.external?.years?.status).toBe('skipped')
    const csv = evaluationCsv(report)
    expect(csv.startsWith('\uFEFF포장 이름,행 번호,SHI,등급')).toBe(true)
    expect(csv).toContain('포장 A,1,')
    expect(csv).toContain('농과원 평가체계(안) v1 · 2025-07 기준')
    expect(csv).not.toContain('포장 C,')
    expect(evaluationCsv({ ...report, plots: [{ ...report.plots[0], name: '=1+1' }] })).toContain("'=1+1,1,")
    expect(evaluationCsv(evaluateConfirmed(provided, framework, template, true))).not.toContain('포장 이름,')
  })
  it('없는 보조 열은 섹션 입력도 없고, 필요한 지표 열이 없으면 평가하지 않는다', () => {
    const lines = fixture.trim().split('\n').map((line) => line.split(','))
    const withNoAux = lines.map((line) => line.slice(5).join(',')).join('\n')
    const input = inspectEvaluationCsv(withNoAux, 'upland')
    const report = evaluateConfirmed(input, framework, template)
    expect(report.byRegion).toBeNull()
    expect(report.byCrop).toBeNull()
    expect(report.external).toBeNull()
    const absent = inspectEvaluationCsv(withNoAux.split('\n').map((line) => line.split(',').slice(1).join(',')).join('\n'), 'upland')
    expect(requiredColumns(absent, framework, template)).toEqual(['용적밀도'])
    expect(() => evaluateConfirmed(absent, framework, template)).toThrow('필요한 지표 열 없음')
    const allInvalid = inspectEvaluationCsv(withNoAux.split('\n').map((line, i) => i === 0 ? line : `문자,${line.split(',').slice(1).join(',')}`).join('\n'), 'upland')
    expect(evaluateConfirmed(allInvalid, framework, template).excluded).toHaveLength(4)
    expect(evaluateConfirmed(allInvalid, framework, template).summary.n).toBe(0)
  })
  it('엑셀에서도 CSV와 동일하게 불완전 행을 보존한다', () => {
    const workbook = '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="설명" r:id="rId1"/><sheet name="측정값" r:id="rId2"/></sheets></workbook>'
    const rels = '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>'
    const sheet = (lines: string[][]) => `<worksheet><sheetData>${lines.map((line, i) => `<row r="${i + 1}">${line.map((value, j) => `<c r="${String.fromCharCode(65 + j)}${i + 1}" t="inlineStr"><is><t>${value}</t></is></c>`).join('')}</row>`).join('')}</sheetData></worksheet>`
    const table = fixture.trim().split('\n').map((line) => line.split(','))
    const zip = zipSync({ 'xl/workbook.xml': strToU8(workbook), 'xl/_rels/workbook.xml.rels': strToU8(rels), 'xl/worksheets/sheet1.xml': strToU8(sheet([['설명']])), 'xl/worksheets/sheet2.xml': strToU8(sheet(table)) })
    const xlsx = inspectEvaluationXlsx(zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer, 'upland')
    const csv = inspectEvaluationCsv(fixture, 'upland')
    expect(xlsx).toEqual(csv)
    expect(evaluateConfirmed(xlsx, framework, template).excluded).toHaveLength(2)
  })
  it('불가능 측정값 네 사례는 평가 업로드에서도 계산 행에서 제외된다', () => {
    const values = [
      ['내수성입단율', '500', 'water_stable_aggregates'],
      ['내수성입단율', '1e308', 'water_stable_aggregates'],
      ['pH', '46023', 'ph'],
      ['용적밀도', '0', 'bulk_density'],
    ] as const
    for (const [header, value, key] of values) {
      const input = inspectEvaluationCsv(`${header}\n${value}`, 'upland')
      expect(input.rows[0].invalidReasons?.[key]).toBe(value === '1e308' ? '숫자가 아닌 값' : '불가능한 값')
      expect(input.rows[0].values[0]).toBeNull()
    }
  })
  it('불가능한 값은 이유별로 제외하고 범위 밖·단위만 경고하며 CSV 마지막 열에 기록한다', () => {
    const lines = fixture.trim().split('\n').map((line) => line.split(','))
    lines[0][9] = '유기물(%)'
    lines[1][5] = '13.2'; lines[1][6] = '72'
    lines[2][9] = '-5'
    lines[3][7] = '14.5'; lines[3][5] = '1.2'
    lines[4][8] = '<0.01'; lines[4][5] = '1.2'
    const input = inspectEvaluationCsv(lines.map((line) => line.join(',')).join('\n'), 'upland')
    expect(input.rows[0].outside).toEqual(expect.arrayContaining(['bulk_density', 'water_stable_aggregates']))
    expect(input.rows[1].invalidReasons?.organic_matter).toBe('불가능한 값')
    expect(input.rows[2].invalidReasons?.ph).toBe('불가능한 값')
    expect(input.rows[3].invalidReasons?.ec).toBe('숫자가 아닌 값')
    expect(input.unitWarnings).toContainEqual({ name: '유기물', found: '%', expected: 'g/kg' })
    const report = evaluateConfirmed(input, framework, template)
    expect(report.plots.map((plot) => plot.name)).toEqual(['포장 A'])
    expect(report.excluded.map((row) => row.missing)).toEqual([
      ['유기물 (불가능한 값)'], ['pH (불가능한 값)'], ['EC (숫자가 아닌 값)'],
    ])
    expect(report.outsideWarnings.find((item) => item.name === '용적밀도')?.plots).toEqual([{ number: 1, name: '포장 A' }])
    expect(report.unitWarnings).toHaveLength(1)
    const csv = evaluationCsv(report)
    expect(csv.trim().split('\n')[0]).toMatch(/,확인할 값\r?$/)
    expect(csv.split(/\r?\n/)[1]).toMatch(/,내수성입단율 · 용적밀도$/)
    expect(csv).not.toContain('<0.01')
    expect(csv).not.toContain('-5')
    expect(evaluateConfirmed(input, framework, template, true).outsideWarnings).toEqual([])
  })
  it('평가체계가 쓰지 않는 지표의 음수·단위는 결과에서 제외하지도 경고하지도 않는다', () => {
    const lines = fixture.trim().split('\n').map((line, i) => [...line.split(','), i ? '-5' : '총질소(%)'])
    const input = inspectEvaluationCsv(lines.map((line) => line.join(',')).join('\n'), 'upland')
    const report = evaluateConfirmed(input, framework, template)
    expect(input.keys).toContain('total_nitrogen')
    expect(report.plots).toHaveLength(2)
    expect(report.unitWarnings).toEqual([])
    expect(report.excluded).toHaveLength(2)
    expect(report.excluded.flatMap((row) => row.missing).join(' ')).not.toContain('총질소')
  })
  it('절대기준과 CASH 지표별 기준 문구가 토성·함수 분기를 따른다', () => {
    const input = inspectEvaluationCsv(fixture, 'upland')
    const absolute = evaluateConfirmed(input, BUILTIN_FRAMEWORKS['nias-absolute'], template)
    const details = absolute.plots[0].details
    expect(details.find((d) => d.indicator.key === 'ec')?.band).toBe('문헌 선형 · 2.0 이하 만점')
    expect(details.find((d) => d.indicator.key === 'bulk_density')?.band).toMatch(/→ \d+점/)
    expect(details.find((d) => d.indicator.key === 'organic_matter')?.band).toMatch(/→ \d+점/)
    const withTexture = { ...input, rows: input.rows.map((row) => ({ ...row, texture: { texture: 'loam' as const, clay: null } })) }
    expect(evaluateConfirmed(withTexture, BUILTIN_FRAMEWORKS['nias-absolute'], template).plots[0].details.find((d) => d.indicator.key === 'bulk_density')?.band).toBe('NRCS 토성별 문헌 선형')
    const cash = evaluateConfirmed(input, BUILTIN_FRAMEWORKS['cash-v2'], template)
    expect(cash.plots[0].details.find((d) => d.indicator.key === 'organic_matter')?.band).toMatch(/CND · .* 분포/)
    expect(cash.plots[0].details.find((d) => d.indicator.key === 'ec')?.band).toBe('문헌 선형')
  })
  it('엑셀 평가도 같은 단위·범위·불가능 판정을 받는다', () => {
    const table = fixture.trim().split('\n').map((line) => line.split(','))
    table[0][9] = '유기물(%)'; table[1][6] = '72'; table[2][9] = '-5'
    const sheet = `<worksheet><sheetData>${table.map((line, i) => `<row r="${i + 1}">${line.map((cell, j) => `<c r="${String.fromCharCode(65 + j)}${i + 1}" t="inlineStr"><is><t>${cell}</t></is></c>`).join('')}</row>`).join('')}</sheetData></worksheet>`
    const zip = zipSync({ 'xl/workbook.xml': strToU8('<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="측정값" r:id="rId1"/></sheets></workbook>'), 'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'), 'xl/worksheets/sheet1.xml': strToU8(sheet) })
    const input = inspectEvaluationXlsx(zip, 'upland')
    expect(input.rows[0].outside).toContain('water_stable_aggregates')
    expect(input.rows[1].invalidReasons?.organic_matter).toBe('불가능한 값')
    expect(input.unitWarnings?.[0].found).toBe('%')
  })
})
