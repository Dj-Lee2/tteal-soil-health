import { describe, expect, it } from 'vitest'
import { gridToCsv } from '../observed/shi-frameworks'
import { compareCsv } from '../observed/function-compare'

describe('CSV 수식 보호', () => {
  it('문자열 첫 글자 = + - @ 탭 CR에는 작은따옴표를 붙이고 숫자 음수는 숫자로 둔다', () => {
    const csv = gridToCsv(['=name', 'negative', '+2'], [['=1+1', '-8.5', '-HYPERLINK()'], ['\tcmd', '-1e3', '\rcmd'], ['@SUM(1)', '+2.5', 'normal']])
    expect(csv).toContain("'=name,negative,+2")
    expect(csv).toContain("'=1+1,-8.5,'-HYPERLINK()")
    expect(csv).toContain("'\tcmd,-1e3")
    expect(csv).toContain("'@SUM(1),+2.5,normal")
    expect(csv).toContain("'\rcmd")
  })
  it('함수 비교 CSV의 요약·포장 머리글 구성 이름을 보호한다', () => {
    const fake = { rows: [{ config: { name: '=1+1' }, summary: { mean: 5, median: 5, grades: [1, 2] }, weakPerPlot: 0, noWeakRate: 1, indices: [5] }] } as unknown as Parameters<typeof compareCsv>[0]
    expect(compareCsv(fake)).toContain("'=1+1")
    expect(compareCsv(fake).split("'=1+1")).toHaveLength(3)
  })
})
