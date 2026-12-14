import { describe, expect, it } from 'vitest'
import fieldsPayload from '../../public/shi-fields-v0.1.json'
import { DEFAULT_PCA_OPTIONS, runPca } from '../observed/mds-analysis'
import { fileSafeName } from '../observed/download'
import { fieldResultCsv, indicatorResultCsv, pcaLoadingsCsv } from '../observed/result-export'
import {
  computeShi,
  defaultBasisChoices,
  defaultSpecs,
  effectiveCurve,
  normalizeShiFields,
  scoreValue,
  type ShiSettings,
} from '../observed/shi-recompute'

const data = normalizeShiFields(fieldsPayload)
const settings: ShiSettings = {
  included: data.indicators.map((_, i) => i % 3 !== 0),
  weighting: 'critic',
  integration: 'additive',
  gradeCuts: [...data.gradeCutsDefault],
  basis: defaultBasisChoices(data),
  specs: defaultSpecs(data),
}

/** RFC 4180 한 줄(따옴표 안 쉼표 없음 가정) */
const rowsOf = (csv: string) => csv.trimEnd().split('\r\n').map((line) => line.split(','))

describe('결과 내려받기(CSV)', () => {
  it('포장별 CSV는 화면과 같은 SHI·등급·점수를 분석 행 순서로 담는다', () => {
    const result = computeShi(data, settings)
    const rows = rowsOf(fieldResultCsv(data, settings, result))
    const included = data.indicators.filter((_, i) => settings.included[i])
    expect(rows[0]).toEqual(['분석 행', '권역', 'SHI', '등급', ...included.map((indicator) => `${indicator.displayName} 점수`)])
    expect(rows).toHaveLength(data.rawValues.length + 1)
    // 등급 집계가 화면의 등급 분포와 같다
    const counts = new Map<string, number>()
    for (const row of rows.slice(1)) counts.set(row[3], (counts.get(row[3]) ?? 0) + 1)
    for (const grade of result.grades) expect(counts.get(grade.label) ?? 0).toBe(grade.count)
    // 한 포장 값 대조
    const f = 123
    expect(rows[f + 1][0]).toBe(String(f + 1))
    expect(rows[f + 1][1]).toBe(data.regions[f])
    expect(Number(rows[f + 1][2])).toBeCloseTo(result.indices[f], 2)
    const firstIncluded = data.indicators.findIndex((_, i) => settings.included[i])
    const score = scoreValue(data.rawValues[f][firstIncluded], data.indicators[firstIncluded].direction, settings.specs[firstIncluded], effectiveCurve(settings, firstIncluded))
    expect(Number(rows[f + 1][4])).toBeCloseTo(score * 100, 1)
  })

  it('지표별 CSV는 고른 지표에만 가중치가 있고 합이 100%다', () => {
    const result = computeShi(data, settings)
    const rows = rowsOf(indicatorResultCsv(settings, result))
    expect(rows[0]).toEqual(['지표', '영역', '방향', '고름', '점수 함수', '가중치(%)', '평균 점수'])
    const body = rows.slice(1)
    expect(body).toHaveLength(data.indicators.length)
    const weights = body.filter((row) => row[3] === '예').map((row) => Number(row[5]))
    expect(weights).toHaveLength(settings.included.filter(Boolean).length)
    expect(weights.reduce((sum, value) => sum + value, 0)).toBeCloseTo(100, 1)
    expect(body.filter((row) => row[3] !== '예').every((row) => row[5] === '')).toBe(true)
    // 내부 코드(physical·more 등)가 아니라 화면 이름
    expect(body.some((row) => /physical|chemical|biological|^more$|^less$/.test(`${row[1]}|${row[2]}`))).toBe(false)
    expect(body.some((row) => /is-better|optimum-range/.test(row[4]))).toBe(false)
    // 단순가법이 아니면 가중치 칸은 비운다(통합 방법이 가중치를 쓰지 않음)
    const nemerow = computeShi(data, { ...settings, integration: 'nemerow' })
    expect(rowsOf(indicatorResultCsv({ ...settings, integration: 'nemerow' }, nemerow)).slice(1).every((row) => row[5] === '')).toBe(true)
  })

  it('PCA 적재량 CSV는 화면 표와 같은 적재량·공통성·대표 표시를 담는다', () => {
    const columns = data.indicators.map((_, j) => data.rawValues.map((row) => row[j]))
    const pca = runPca(columns, DEFAULT_PCA_OPTIONS)
    const names = data.indicators.map((indicator) => indicator.displayName)
    const rows = rowsOf(pcaLoadingsCsv(names, pca))
    expect(rows[0]).toEqual(['지표', ...Array.from({ length: pca.retained }, (_, k) => `PC${k + 1}`), '공통성', 'Norm', '대표'])
    expect(rows).toHaveLength(names.length + 3)
    expect(Number(rows[1][1])).toBeCloseTo(pca.componentLoadings[0][0], 4)
    expect(rows.slice(1, names.length + 1).filter((row) => row.at(-1) !== '')).toHaveLength(pca.selected.length)
    expect(rows.at(-2)?.[0]).toBe('고유값')
    expect(Number(rows.at(-1)?.[1])).toBeCloseTo(pca.varianceRatio[0] * 100, 2)
  })

  it('파일 이름에 쓸 수 없는 글자는 뺀다', () => {
    expect(fileSafeName('내 토양/2024:분석*?')).toBe('내 토양 2024 분석')
    expect(fileSafeName('   ')).toBe('토양건강성')
  })
})
