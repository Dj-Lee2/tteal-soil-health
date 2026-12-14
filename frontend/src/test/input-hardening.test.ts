import { describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { inspectEvaluationCsv, inspectLocalDatasetCsv, DatasetImportError } from '../workspace/csv-import'
import { inspectEvaluationXlsx, inspectLocalDatasetXlsx } from '../workspace/xlsx-import'

const table = (headers: string[], row: (i: number) => string[], count = 32) => [headers.join(','), ...Array.from({ length: count }, (_, i) => row(i).join(','))].join('\n')

describe('파일 입력 안전성', () => {
  it('불가능한 측정값의 행을 연구 완전사례에서 제외하고 관측 범위 밖은 남긴다', () => {
    const text = table(['토지이용', 'pH', '유기물', 'EC', '내수성입단율'], (i) => ['밭', i === 0 ? '46023' : i === 1 ? '-1' : `${6 + i / 100}`, `${20 + i}`, i === 2 ? '999' : `${1 + i / 100}`, i === 3 ? '500' : `${40 + i / 10}`])
    const { dataset, preview } = inspectLocalDatasetCsv(text, { fileName: 'values.csv' })
    expect(dataset.completeRows).toBe(29)
    expect(dataset.excludedRows).toBe(3)
    expect(dataset.values.some((row) => row[0] > 14 || row[0] < 0 || row[3] > 100)).toBe(false)
    expect(preview.valueWarnings.find((w) => w.name === 'pH')?.impossible).toEqual([2, 3])
    expect(preview.valueWarnings.find((w) => w.name === '내수성입단율')?.impossible).toEqual([5])
    expect(preview.valueWarnings.find((w) => w.name === 'EC')?.outside).toEqual([4])
    const evaluation = inspectEvaluationCsv(text, 'upland')
    expect(evaluation.rows[3].invalidReasons?.water_stable_aggregates).toBe('불가능한 값')
  })

  it('제외 뒤 완전사례가 부족하면 기존 부족 오류를 알린다', () => {
    const text = table(['토지이용', 'pH', '유기물'], (i) => ['밭', i < 2 ? '15' : `${6 + i / 100}`, `${20 + i}`], 11)
    expect(() => inspectLocalDatasetCsv(text, { fileName: 'small.csv' })).toThrow(/완전사례.*9개/)
  })

  it('위도와 함께 있는 경도 및 동경 소수 경도는 좌표로 제외하고 추가 지표 후보에도 넣지 않는다', () => {
    for (const headers of [['토지이용', '위도', '경도', 'pH', '유기물'], ['토지이용', '경도', 'GPS', 'pH', '유기물']]) {
      const text = table(headers, (i) => headers.map((h) => h === '토지이용' ? '밭' : h === '위도' ? '36.4' : h === '경도' ? '127.12' : h === 'GPS' ? `${37.1 + i / 1000}` : h === 'pH' ? `${6 + i / 100}` : `${20 + i}`))
      const result = inspectLocalDatasetCsv(text, { fileName: 'gps.csv' })
      expect(result.dataset.indicators.map((x) => x.displayName)).not.toContain('경도')
      expect(result.dataset.ignoredColumns).toContain('경도')
      expect(result.preview.locationColumns).toContain('경도')
      expect(result.preview.customCandidates).not.toContain('경도')
      expect(result.preview.auxiliaryCandidates).not.toContain('경도')
      expect(inspectEvaluationCsv(text, 'upland').keys).not.toContain('soil_hardness')
    }
    const text = table(['토지이용', '경도', 'pH', '유기물'], (i) => ['밭', `${127.123 + i / 1000}`, `${6 + i / 100}`, `${20 + i}`])
    expect(inspectLocalDatasetCsv(text, { fileName: 'gps.csv' }).dataset.indicators.map((x) => x.key)).not.toContain('soil_hardness')
  })

  it('명시적인 토양 경도와 좌표가 아닌 양식의 경도를 지표로 유지한다', () => {
    for (const name of ['토양 경도', '경도(kg/cm²)', '경도']) {
      const text = table(['토지이용', name, 'pH', '유기물'], (i) => ['밭', `${2 + i / 100}`, `${6 + i / 100}`, `${20 + i}`])
      expect(inspectLocalDatasetCsv(text, { fileName: 'soil.csv' }).dataset.indicatorKeys).toContain('soil_hardness')
      expect(inspectEvaluationCsv(text, 'upland').keys).toContain('soil_hardness')
    }
  })

  it('xlsx 압축 해제 합계 50MB 초과는 읽기 전에 거절한다', () => {
    const bomb = zipSync({ 'xl/worksheets/sheet1.xml': strToU8(' '.repeat(50 * 1024 * 1024 + 1)) }, { level: 1 })
    for (const parse of [() => inspectLocalDatasetXlsx(bomb, { fileName: 'big.xlsx' }), () => inspectEvaluationXlsx(bomb, 'upland')]) {
      expect(parse).toThrow(DatasetImportError)
      expect(parse).toThrow('파일이 너무 큽니다')
    }
  })
})

