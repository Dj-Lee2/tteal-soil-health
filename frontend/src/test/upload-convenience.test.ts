import { describe, expect, it } from 'vitest'
import cp949Fixture from './fixtures/cp949-upload.json'
import { INDICATOR_CATALOGS } from '../workspace/catalog'
import { DatasetImportError, inspectLocalDatasetCsv } from '../workspace/csv-import'
import { decodeCsvBytes } from '../workspace/text-decode'

function hexBytes(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g)!.map((pair) => Number.parseInt(pair, 16)))
}

function value(row: number, column: number): number {
  return ((row + 1) * (column + 3) * 7919 + column * 104729) % 997 / 120 + column / 10 + 0.25
}

function uplandCsv(rows = 32): string[][] {
  const headers = ['토지이용', '권역', ...INDICATOR_CATALOGS.upland.map((indicator) => indicator.displayName)]
  return [headers, ...Array.from({ length: rows }, (_, r) => ['밭', r % 2 ? '충청' : '호남', ...INDICATOR_CATALOGS.upland.map((_, c) => String(value(r, c)))])]
}

const join = (table: string[][]) => table.map((row) => row.join(',')).join('\n')

describe('업로드 편의 — 인코딩·제목 줄·오류 위치', () => {
  it('한국어 엑셀 기본 CSV(CP949)를 알아보고 한글 지표 열을 읽는다', () => {
    const bytes = hexBytes(cp949Fixture.hex)
    // UTF-8로만 읽으면 한글이 깨진다(예전 동작)
    expect(new TextDecoder('utf-8').decode(bytes)).not.toContain('유기물')
    const decoded = decodeCsvBytes(bytes)
    expect(decoded.encoding).toBe('cp949')
    expect(decoded.text.startsWith('토지이용,권역,유기물,유효인산,pH')).toBe(true)
    const result = inspectLocalDatasetCsv(decoded.text, { fileName: '엑셀기본.csv' })
    expect(result.dataset.landUse).toBe('upland')
    expect(result.dataset.indicators.map((indicator) => indicator.displayName)).toEqual(expect.arrayContaining(['유기물', '유효인산', 'pH']))
    expect(result.dataset.regionCount).toBe(2)
  })

  it('UTF-8(BOM 포함)·UTF-16 유니코드 텍스트는 그대로 읽는다', () => {
    const text = '토지이용,유기물\n밭,1.5\n'
    const utf8 = new TextEncoder().encode(`\uFEFF${text}`)
    expect(decodeCsvBytes(utf8)).toMatchObject({ encoding: 'utf-8' })
    expect(decodeCsvBytes(utf8).text.replace(/^\uFEFF/, '')).toBe(text)
    const utf16 = new Uint8Array(2 + text.length * 2)
    utf16.set([0xff, 0xfe])
    for (let i = 0; i < text.length; i += 1) {
      utf16[2 + i * 2] = text.charCodeAt(i) & 0xff
      utf16[3 + i * 2] = text.charCodeAt(i) >> 8
    }
    expect(decodeCsvBytes(utf16)).toEqual({ text: `\uFEFF${text}`.slice(1), encoding: 'utf-16' })
  })

  it('맨 위 제목·설명 줄은 건너뛰고 알아보는 열 이름이 있는 줄을 열 이름으로 쓴다', () => {
    const table = uplandCsv()
    const withTitle = `2024년 유기농 포장 토양 분석 결과,,\n분석기관: 시험연구소,,\n${join(table)}`
    const result = inspectLocalDatasetCsv(withTitle, { fileName: '보고서.csv' })
    expect(result.preview.skippedLeadingRows).toBe(2)
    expect(result.dataset.completeRows).toBe(32)
    expect(result.dataset.indicators).toHaveLength(INDICATOR_CATALOGS.upland.length)
    // 첫 줄이 열 이름이면 예전과 같다
    expect(inspectLocalDatasetCsv(join(table), { fileName: '보통.csv' }).preview.skippedLeadingRows).toBe(0)
  })

  it('서식만 남은 빈 오른쪽 열은 빼고, 비어 있는 열 이름은 어느 칸인지 알린다', () => {
    const table = uplandCsv().map((row) => [...row, ''])
    expect(inspectLocalDatasetCsv(join(table), { fileName: '빈열.csv' }).dataset.completeRows).toBe(32)
    const named = uplandCsv()
    named[0][3] = ''
    try {
      inspectLocalDatasetCsv(join(named), { fileName: '빈이름.csv' })
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(DatasetImportError)
      expect((error as DatasetImportError).details).toEqual(['1행 D열'])
    }
  })

  it('숫자가 아닌 칸을 처음 하나에서 멈추지 않고 모두 행·지표·값으로 알린다', () => {
    const table = uplandCsv()
    table[3][4] = '<0.01'
    table[10][6] = '"6,5"'
    try {
      inspectLocalDatasetCsv(join(table), { fileName: '오류.csv' })
      expect.unreachable()
    } catch (error) {
      const importError = error as DatasetImportError
      expect(importError.code).toBe('invalid_numeric_value')
      expect(importError.message).toContain('2칸')
      expect(importError.message).toContain('검출한계')
      // 위치만 담는다(파일 칸 값은 화면에 옮기지 않음)
      expect(importError.details).toEqual([
        `4행 ${INDICATOR_CATALOGS.upland[2].displayName}`,
        `11행 ${INDICATOR_CATALOGS.upland[4].displayName}`,
      ])
    }
    // 제목 줄을 건너뛴 파일도 행 번호는 파일의 실제 줄 번호다
    const titled = uplandCsv()
    titled[1][2] = 'abc'
    try {
      inspectLocalDatasetCsv(`제목,,\n${join(titled)}`, { fileName: '제목오류.csv' })
      expect.unreachable()
    } catch (error) {
      expect((error as DatasetImportError).details).toEqual([`3행 ${INDICATOR_CATALOGS.upland[0].displayName}`])
    }
  })
})
