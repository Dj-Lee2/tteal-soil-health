import { afterEach, describe, expect, it } from 'vitest'
import { DatasetImportError, inspectLocalDatasetCsv } from '../workspace/csv-import'
import {
  clearAllLocalAuxiliary,
  clearLocalAuxiliary,
  getLocalAuxiliary,
  registerLocalAuxiliary,
} from '../workspace/auxiliary'
import { canonicalLocalDatasetContent } from '../workspace/hash'
import { createLocalDatasetRecord, parseWorkspaceV2State } from '../workspace/store'
import { PROVIDED_DATASETS } from '../workspace/catalog'

afterEach(() => clearAllLocalAuxiliary())

function value(row: number, column: number): string {
  return String(((row + 1) * (column + 3) * 7919 + column * 104729) % 997 / 120 + column / 10 + 0.25)
}

/** 밭 pH·유기물·EC + 보조 열. 행마다 indicators(row)가 빈칸이면 그 행은 완전사례에서 빠진다. */
function csv(headers: string[], rows: number, cells: (row: number) => string[]): string {
  return [headers, ...Array.from({ length: rows }, (_, row) => cells(row))].map((line) => line.join(',')).join('\n')
}

const BASE = ['토지이용', 'pH', '유기물', 'EC']
const base = (row: number) => ['밭', value(row, 0), value(row, 1), value(row, 2)]

describe('보조 열(작물·생산량·인증연도) 불러오기', () => {
  it('열 이름으로 자동 인식하고 분석 행 순서로 값을 둔다(데이터셋에는 섞지 않음)', () => {
    const text = csv([...BASE, '작물', '생산량(kg/10a)', '최초 인증연도'], 12, (row) => [...base(row), row % 2 ? '배추' : '고추', String(100 + row), String(2010 + row)])
    const result = inspectLocalDatasetCsv(text, { fileName: 'aux.csv' })
    expect(result.preview.auxiliaryColumns).toMatchObject({ crop: '작물', yield: '생산량(kg/10a)', certificationYear: '최초 인증연도' })
    expect(result.auxiliary?.rowCount).toBe(12)
    expect(result.auxiliary?.crop?.values.slice(0, 2)).toEqual(['고추', '배추'])
    expect(result.auxiliary?.yield?.values[3]).toBe(103)
    expect(result.auxiliary?.certificationYear?.values[11]).toBe(2021)
    // 지표·키·무시 열·데이터셋 내용은 보조 열이 있든 없든 같다.
    const without = inspectLocalDatasetCsv(text, { fileName: 'aux.csv', auxiliaryColumns: { crop: null, yield: null, certificationYear: null } })
    expect(without.auxiliary).toBeNull()
    expect(result.dataset).toEqual(without.dataset)
    expect(result.dataset.indicatorKeys).toEqual(['ph', 'organic_matter', 'ec'])
    expect(JSON.stringify(result.dataset)).not.toContain('배추')
    // 해제한 인식 열도 지표 추가 후보가 되지 않는다.
    expect(result.preview.customCandidates).toEqual([])
    expect(without.preview.customCandidates).toEqual([])
  })

  it('수량·수확량·품목·인증연도 별칭을 알아본다', () => {
    for (const [crop, yieldName, year] of [['품목', '수량', '인증연도'], ['crop', '수확량', '인증 연도']]) {
      const text = csv([...BASE, crop, yieldName, year], 10, (row) => [...base(row), '콩', '5', '2020'])
      const { preview } = inspectLocalDatasetCsv(text, { fileName: 'alias.csv' })
      expect(preview.auxiliaryColumns).toMatchObject({ crop, yield: yieldName, certificationYear: year })
    }
  })

  it('완전사례가 아닌 행과 제목·단위 줄을 건너뛴 뒤에도 분석 행과 정렬된다', () => {
    const header = [...BASE, '작물', '수량', '인증연도']
    const lines = [
      ['밭 토양 조사 결과'],
      header,
      ['', '', 'g/kg', 'dS/m', '', '', ''],
      ...Array.from({ length: 14 }, (_, row) => {
        const cells = [...base(row), `작물${row}`, String(row * 10), String(2000 + row)]
        if (row === 2 || row === 7) cells[2] = '' // 유기물 결측 → 분석 행에서 빠짐
        return cells
      }),
    ]
    const result = inspectLocalDatasetCsv(lines.map((line) => line.join(',')).join('\n'), { fileName: 'skip.csv' })
    expect(result.preview.skippedLeadingRows).toBe(1)
    expect(result.preview.unitRowSkipped).toBe(true)
    expect(result.dataset.completeRows).toBe(12)
    expect(result.dataset.excludedRows).toBe(2)
    const kept = [0, 1, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13]
    expect(result.auxiliary?.crop?.values).toEqual(kept.map((row) => `작물${row}`))
    expect(result.auxiliary?.yield?.values).toEqual(kept.map((row) => row * 10))
    expect(result.auxiliary?.certificationYear?.values).toEqual(kept.map((row) => 2000 + row))
    // 분석 행의 pH와 같은 원본 행에서 왔다.
    expect(result.dataset.values.map((row) => row[0])).toEqual(kept.map((row) => Number(value(row, 0))))
  })

  it('빈칸·NA는 blank, 숫자로 쓸 수 없는 값은 분석을 막지 않고 빈칸으로 두며 원본 행 번호만 남긴다', () => {
    const yields = ['', 'NA', 'abc', '-3', '"1,234"', '0', '<1', '12.5', '7', '8', '9', '10']
    const years = ['2019', '', '19', '2020.5', 'n/a', '2021', '이천', '2022', '2023', '2024', '12345', '2018']
    const crops = ['  고추  ', '', 'NA', '-', 'x'.repeat(60), '배추', '배추', '배추', '배추', '배추', '배추', '배추']
    const text = csv([...BASE, '작물', '생산량', '인증연도'], 12, (row) => [...base(row), crops[row], yields[row], years[row]])
    const { auxiliary, dataset } = inspectLocalDatasetCsv(text, { fileName: 'invalid.csv' })
    expect(dataset.completeRows).toBe(12)
    expect(auxiliary?.yield?.values).toEqual([null, null, null, null, 1234, 0, null, 12.5, 7, 8, 9, 10])
    expect(auxiliary?.yield?.blankRows).toBe(2)
    expect(auxiliary?.yield?.invalidRows).toEqual([4, 5, 8])
    expect(auxiliary?.certificationYear?.values).toEqual([2019, null, null, null, null, 2021, null, 2022, 2023, 2024, null, 2018])
    expect(auxiliary?.certificationYear?.blankRows).toBe(2)
    expect(auxiliary?.certificationYear?.invalidRows).toEqual([4, 5, 8, 12])
    expect(auxiliary?.crop?.values.slice(0, 5)).toEqual(['고추', null, null, null, 'x'.repeat(40)])
    expect(auxiliary?.crop?.blankRows).toBe(3)
  })

  it('연구자가 고른 열을 쓰고, 지표·토지이용·권역 열이나 한 열 두 역할은 거부한다', () => {
    const text = csv([...BASE, '권역', '재배 작목', '단수'], 10, (row) => [...base(row), '충청', '콩', String(row)])
    const chosen = inspectLocalDatasetCsv(text, { fileName: 'pick.csv', auxiliaryColumns: { crop: '재배 작목', yield: '단수' } })
    expect(chosen.preview.auxiliaryColumns).toMatchObject({ crop: '재배 작목', yield: '단수', certificationYear: null })
    expect(chosen.preview.auxiliaryCandidates).toEqual(['재배 작목', '단수'])
    expect(chosen.preview.customCandidates).toEqual([])
    for (const bad of [{ yield: 'pH' }, { crop: '토지이용' }, { crop: '권역' }, { crop: '없는열' }, { crop: '단수', yield: '단수' }]) {
      expect(() => inspectLocalDatasetCsv(text, { fileName: 'pick.csv', auxiliaryColumns: bad })).toThrowError(DatasetImportError)
    }
    // 보조 열로 고른 열은 지표로 추가할 수 없다.
    expect(() => inspectLocalDatasetCsv(text, {
      fileName: 'pick.csv',
      auxiliaryColumns: { yield: '단수' },
      customIndicators: [{ column: '단수', domain: 'chemical', direction: 'more' }],
    })).toThrowError(expect.objectContaining({ code: 'invalid_custom_indicator' }))
  })

  it('중복 역할은 우선순위가 높은 최초 인증연도를 자동으로 사용한다', () => {
    const text = csv([...BASE, '인증연도', '최초 인증연도', '수량'], 10, (row) => [...base(row), '2020', '2018', String(row)])
    const auto = inspectLocalDatasetCsv(text, { fileName: 'amb.csv' })
    expect(auto.preview.auxiliaryAmbiguous).toEqual([])
    expect(auto.preview.auxiliaryColumns.certificationYear).toBe('최초 인증연도')
    expect(auto.preview.customCandidates).toEqual([])
  })

  it('혼합 생산량 단위를 kg/10a로 환산하고 관리 이력·수확연도를 보조로만 둔다', () => {
    const headers = [...BASE, '품목', '수확량', '생산량 단위', '인증연도', '조사연도', '유기물 자재', '투입량', '경운', '피복', '윤작']
    const text = csv(headers, 30, (row) => [...base(row), '콩', String(row % 2 ? 200 : 20), row % 2 ? 'kg/ha' : 'kg/10a', '2014', '2025', row % 2 ? '퇴비' : '없음', row % 2 ? '12' : '0', row % 2 ? '경운' : '무경운', row % 2 ? '있음' : '없음', row % 2 ? '있음' : '없음'])
    const { auxiliary, dataset, preview } = inspectLocalDatasetCsv(text, { fileName: 'management.csv' })
    expect(preview.auxiliaryColumns).toMatchObject({ yieldUnit: '생산량 단위', harvestYear: '조사연도', organicMaterial: '유기물 자재', inputAmount: '투입량', tillage: '경운', cover: '피복', rotation: '윤작' })
    expect(auxiliary?.yield?.values.slice(0, 2)).toEqual([20, 20])
    expect(auxiliary?.harvestYear?.values[0]).toBe(2025)
    expect(auxiliary?.management.inputAmount?.values.slice(0, 2)).toEqual([0, 12])
    expect(dataset.indicatorKeys).toEqual(['ph', 'organic_matter', 'ec'])
    expect(preview.customCandidates).toEqual([])
    expect(JSON.stringify(dataset)).not.toContain('퇴비')
  })

  it('단위 열 값이 불명확하면 생산량을 임의 환산하지 않고 해당 행만 생략한다', () => {
    const text = csv([...BASE, '작물', '수확량', '생산량 단위'], 10, (row) => [...base(row), '콩', '200', row === 1 ? 't/ha' : 'kg/ha'])
    const { auxiliary } = inspectLocalDatasetCsv(text, { fileName: 'unit.csv' })
    expect(auxiliary?.yield?.values.slice(0, 3)).toEqual([20, null, 20])
    expect(auxiliary?.yield?.invalidRows).toEqual([3])
  })

  it('보조 열이 없는 파일은 auxiliary가 null이다', () => {
    const result = inspectLocalDatasetCsv(csv(BASE, 10, base), { fileName: 'none.csv' })
    expect(result.auxiliary).toBeNull()
    expect(result.preview.auxiliaryColumns).toMatchObject({ crop: null, yield: null, certificationYear: null })
  })
})

describe('보조 열 메모리 등록부', () => {
  const text = csv([...BASE, '작물', '생산량'], 10, (row) => [...base(row), '민감작물', String(row)])

  it('데이터셋 ID로 저장하고 읽으며, 저장 기록·내용 해시에는 들어가지 않는다', () => {
    const { dataset: parsed, auxiliary } = inspectLocalDatasetCsv(text, { fileName: 'reg.csv' })
    const record = createLocalDatasetRecord({ ...parsed, name: 'x', analysisUnit: 'independent_plot_row', sourceSha256: 'a'.repeat(64), contentSha256: 'b'.repeat(64), referenceContentSha256: 'c'.repeat(64), measurementMethodConfirmed: false })
    expect(registerLocalAuxiliary(record.id, auxiliary, record)).toBe(true)
    const entry = getLocalAuxiliary(record.id)
    expect(entry).toMatchObject({ datasetId: record.id, contentSha256: 'b'.repeat(64), rowCount: 10 })
    expect(entry?.crop?.values[0]).toBe('민감작물')
    expect(Object.isFrozen(entry) && Object.isFrozen(entry?.yield?.values)).toBe(true)
    expect(JSON.stringify(record)).not.toContain('민감작물')
    expect(JSON.stringify(canonicalLocalDatasetContent({ ...parsed, referenceContentSha256: 'c'.repeat(64), analysisUnit: 'independent_plot_row' }))).not.toContain('민감작물')
    expect(getLocalAuxiliary('dataset-other')).toBeNull()
    clearLocalAuxiliary(record.id)
    expect(getLocalAuxiliary(record.id)).toBeNull()
  })

  it('행 수가 다르면 묶지 않고, 보조 열이 없으면 이전 항목을 지운다', () => {
    const { auxiliary } = inspectLocalDatasetCsv(text, { fileName: 'reg.csv' })
    expect(() => registerLocalAuxiliary('d1', auxiliary, { completeRows: 9, contentSha256: 'x' })).toThrow()
    expect(getLocalAuxiliary('d1')).toBeNull()
    registerLocalAuxiliary('d1', auxiliary, { completeRows: 10, contentSha256: 'x' })
    expect(registerLocalAuxiliary('d1', null, { completeRows: 10, contentSha256: 'x' })).toBe(false)
    expect(getLocalAuxiliary('d1')).toBeNull()
  })

  it('저장 기록에 보조 필드를 끼워 넣으면 작업공간 검증이 그 기록을 받아들이지 않는다', () => {
    // 등록부를 따로 두는 이유: 엄격한 작업공간 검증은 모르는 필드를 허용하지 않는다.
    const { dataset: parsed, auxiliary } = inspectLocalDatasetCsv(text, { fileName: 'reg.csv' })
    const record = createLocalDatasetRecord({ ...parsed, name: 'x', analysisUnit: 'independent_plot_row', sourceSha256: 'a'.repeat(64), contentSha256: 'b'.repeat(64), referenceContentSha256: PROVIDED_DATASETS[0].referenceContentSha256, measurementMethodConfirmed: false }, { id: 'dataset-aux', now: '2026-11-22T00:00:00Z' })
    const state = (localDatasets: unknown[]) => parseWorkspaceV2State({ schemaVersion: 'soil-workspace-v2', revision: 1, projects: [], localDatasets, datasetTombstones: [] })
    expect(state([record])?.localDatasets).toHaveLength(1)
    expect(state([{ ...record, auxiliary }])?.localDatasets ?? []).toHaveLength(0)
  })
})
