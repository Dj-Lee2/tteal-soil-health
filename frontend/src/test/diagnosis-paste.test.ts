import { describe, expect, it } from 'vitest'
import { parseDiagnosisPaste } from '../observed/diagnosis-paste'
import { datasetTemplateHeaders } from '../workspace/dataset-template'
import { INDICATOR_CATALOGS } from '../workspace/catalog'
import uplandFields from '../../public/shi-fields-v0.1.json'
import paddyFields from '../../public/shi-fields-paddy-v0.1.json'

const indicators = [
  { key: 'ph', displayName: 'pH' },
  { key: 'organic_matter', displayName: '유기물' },
  { key: 'available_phosphorus', displayName: '유효인산' },
  { key: 'ec', displayName: 'EC' },
]
const order = indicators.map((indicator) => indicator.key)

describe('내 포장 진단 — 붙여 넣기', () => {
  it('한 칸 값은 보통 입력으로 둔다(null)', () => {
    expect(parseDiagnosisPaste('6.5', indicators, order, 'ph')).toBeNull()
    expect(parseDiagnosisPaste('  ', indicators, order, 'ph')).toBeNull()
  })

  it('엑셀 한 행(탭 구분 값)은 붙여 넣은 칸부터 화면 순서대로 채운다', () => {
    expect(parseDiagnosisPaste('25.1\t310\t0.42\n', indicators, order, 'organic_matter')).toEqual({
      values: { organic_matter: '25.1', available_phosphorus: '310', ec: '0.42' },
      filled: 3, skipped: 0, mode: 'in-order',
    })
    // 화면 칸보다 많으면 남는 값은 버리고, 숫자가 아닌 칸은 비워 두고 센다
    expect(parseDiagnosisPaste('6.1,n.d.,"1,234",0.3,9', indicators, order, 'ph')).toEqual({
      values: { ph: '6.1', available_phosphorus: '1234', ec: '0.3' },
      filled: 3, skipped: 1, mode: 'in-order', remaining: 1,
    })
  })

  it('미선택 지표가 화면에서 뒤로 이동해도 양식 전체 행은 열 순서로 연결한다', () => {
    const templateOrder = ['ph', 'organic_matter', 'available_phosphorus', 'ec']
    const screenOrder = ['organic_matter', 'ph', 'available_phosphorus', 'ec']
    expect(parseDiagnosisPaste('밭\t충남\t6.5\t20\t310\t0.42', indicators, screenOrder, 'organic_matter', templateOrder)).toEqual({
      values: { ph: '6.5', organic_matter: '20', available_phosphorus: '310', ec: '0.42' },
      filled: 4, skipped: 0, mode: 'template-order',
    })
  })

  it('양식 값 한 줄은 앞쪽 토지이용·권역을 건너뛰고 첫 숫자부터 채운다', () => {
    expect(parseDiagnosisPaste('논\t충남\t\t1.25\t18.5\tN.D.\t6.3', indicators, order, 'ph')).toEqual({
      values: { ph: '1.25', organic_matter: '18.5', ec: '6.3' },
      filled: 3, skipped: 1, mode: 'in-order',
    })
  })

  it('열 이름 줄 + 값 줄은 이름(별칭·단위 괄호 포함)으로 찾아 채운다 — 순서·여분 열 무관', () => {
    const text = '시료번호\t유효인산(mg/kg)\t산도 pH\t유기물(g/kg)\t메모\nA-01\t287\t6.3\t22\t밭 동쪽\n'
    const outcome = parseDiagnosisPaste(text.replace('산도 pH', 'pH'), indicators, order, 'ec')
    expect(outcome).toEqual({
      values: { available_phosphorus: '287', ph: '6.3', organic_matter: '22' },
      filled: 3, skipped: 0, mode: 'by-name',
    })
  })

  it.each([
    ['upland', uplandFields], ['paddy', paddyFields],
  ] as const)('%s 양식 값 한 행과 열 이름+값 두 행은 모든 지표에 같은 값을 채운다', (landUse, artifact) => {
    const headers = datasetTemplateHeaders(landUse)
    const sorted = ['physical', 'chemical', 'biological'].flatMap((domain) => artifact.indicators.filter((item) => item.domain === domain))
    expect(headers.slice(0, 3)).toEqual(['토지이용', '권역', '토성'])
    expect(headers.slice(3).map((header) => header.replace(/\s+\([^)]*\)$/, ''))).toEqual(sorted.map((item) => INDICATOR_CATALOGS[landUse].find((ind) => ind.key === item.key)!.displayName))
    const names = sorted.map((item, i) => ({ key: item.key, displayName: headers[i + 3] }))
    const keys = sorted.map((item) => item.key)
    const values = sorted.map((_, i) => String(i + 1.25))
    const row = [landUse === 'paddy' ? '논' : '밭', '충남', '사양토', ...values].join('\t')
    const byOrder = parseDiagnosisPaste(row, names, keys, keys[0])
    const byName = parseDiagnosisPaste(`${headers.join('\t')}\n${row}`, names, keys, keys[0])
    expect(byOrder?.filled).toBe(keys.length)
    expect(byOrder?.values).toEqual(byName?.values)
  })

  it('선택 지표 10개 한 줄은 영역별 접힌 미선택 지표를 건너뛴다', () => {
    const selected = ['aggregate_stability', 'bulk_density', 'ec', 'ph', 'organic_matter', 'exchangeable_k', 'available_phosphorus', 'cec', 'beta_glucosidase', 'dehydrogenase']
    const all = ['aggregate_stability', 'bulk_density', 'hardness', 'ec', 'water_holding_capacity', ...selected.slice(3)]
    const names = all.map((key) => ({ key, displayName: key }))
    const values = ['20', '1.2', '1.2', '6.8', '28', '0.9', '620', '12', '90', '30']
    const outcome = parseDiagnosisPaste(values.join('\t'), names, all, selected[0], undefined, selected)
    expect(outcome?.values).toEqual(Object.fromEntries(selected.map((key, i) => [key, values[i]])))
    expect(outcome?.filled).toBe(10)
    expect(outcome?.remaining).toBeUndefined()
    const extra = parseDiagnosisPaste([...values, '99', '100'].join('\t'), names, all, selected[0], undefined, selected)
    expect(extra?.remaining).toBe(2)
    const hidden = parseDiagnosisPaste('7\t8\t9', names, all, 'hardness', undefined, selected)
    expect(hidden?.values).toEqual({ hardness: '7', ec: '8', water_holding_capacity: '9' })
  })

  it('두 줄이어도 아는 열 이름이 없으면 첫 줄을 값으로 본다', () => {
    expect(parseDiagnosisPaste('6.0\t20\n7.0\t30', indicators, order, 'ph')).toMatchObject({
      values: { ph: '6.0', organic_matter: '20' }, mode: 'in-order',
    })
  })
})
