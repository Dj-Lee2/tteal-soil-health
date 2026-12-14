import { describe, expect, it } from 'vitest'
import { inspectLocalDatasetCsv, DatasetImportError } from '../workspace/csv-import'
import { pcaAdequacyWarning } from '../observed/mds-analysis'
import { methodStatusLabel } from '../observed/evaluation-presentation'
import { plainResearchNote } from '../observed/presentation'
import { indicatorDisplayName } from '../observed/indicator-names'
import { knownIndicator } from '../workspace/catalog'

// 10-13 직접 사용 UX 점검에서 고친 것(U1·P1·P2·P4·R1)의 순수 함수 쪽 회귀 시험.

function rows(n: number, region: (i: number) => string, blank?: (i: number) => boolean): string {
  const lines = []
  for (let i = 0; i < n; i += 1) {
    const ph = (5.5 + (i % 7) * 0.3).toFixed(2)
    const om = String(10 + ((i * 7) % 31))
    const p = String(100 + ((i * 13) % 97))
    lines.push([`P${i}`, region(i), ph, blank?.(i) ? '' : om, p].join(','))
  }
  return lines.join('\n')
}

describe('권역 열 찾기', () => {
  it("'시군' 열만 있으면 그 열로 권역을 나눈다", () => {
    const csv = `포장,시군,pH,유기물,유효인산\n${rows(40, (i) => ['홍천', '괴산', '나주', '상주'][i % 4])}`
    const result = inspectLocalDatasetCsv(csv, { fileName: 'a.csv', landUse: 'upland' })
    expect(result.dataset.regionCount).toBe(4)
    expect(result.preview.regionColumn).toBe('시군')
    expect(result.dataset.ignoredColumns).not.toContain('시군')
  })

  it("'권역' 열이 있으면 '시군'보다 먼저 쓴다(열 순서와 무관)", () => {
    const csv = `포장,시군,권역,pH,유기물,유효인산\n${rows(40, (i) => `${['홍천', '괴산'][i % 2]},${['강원', '충북'][i % 2]}`)}`
    const result = inspectLocalDatasetCsv(csv, { fileName: 'a.csv', landUse: 'upland' })
    expect(result.preview.regionColumn).toBe('권역')
    expect(new Set(result.dataset.regions)).toEqual(new Set(['강원', '충북']))
  })

  it('권역으로 쓸 열이 없으면 전체 한 권역이고 regionColumn은 null', () => {
    const csv = `포장,작물,pH,유기물,유효인산\n${rows(40, () => '배추')}`
    const result = inspectLocalDatasetCsv(csv, { fileName: 'a.csv', landUse: 'upland' })
    expect(result.dataset.regionCount).toBe(1)
    expect(result.preview.regionColumn).toBeNull()
  })
})

describe('행이 모자랄 때 안내', () => {
  it('지금 몇 행인지, 빈칸이 많은 지표와 그 열을 빼면 몇 행이 되는지 알려 준다', () => {
    const csv = `포장,권역,pH,유기물,유효인산\n${rows(12, () => '경기', (i) => i % 3 === 0)}`
    try {
      inspectLocalDatasetCsv(csv, { fileName: 'a.csv', landUse: 'upland' })
      throw new Error('should fail')
    } catch (error) {
      expect(error).toBeInstanceOf(DatasetImportError)
      const e = error as DatasetImportError
      expect(e.message).toContain('완전사례(결측 없는 행)가 8개(전체 12행)')
      expect(e.message).toContain('분석에 필요한 10행')
      expect(e.details).toEqual(['유기물 결측 4행 · 이 열을 제외하면 완전사례 12행'])
    }
  })

  it('완전사례 10~29행은 막지 않는다(30행 미만 안내는 화면에서)', () => {
    const csv = `포장,권역,pH,유기물,유효인산\n${rows(40, () => '경기', (i) => i % 3 === 0)}`
    const result = inspectLocalDatasetCsv(csv, { fileName: 'a.csv', landUse: 'upland' })
    expect(result.dataset.completeRows).toBe(26)
    expect(result.dataset.excludedRows).toBe(14)
  })

  it('값이 하나도 없는 지표 열은 측정하지 않은 지표로 보고 뺀다', () => {
    const body = rows(40, () => '경기').split('\n').map((line) => `${line},,`).join('\n')
    const result = inspectLocalDatasetCsv(`포장,권역,pH,유기물,유효인산,총질소,EC\n${body}`, { fileName: 'a.csv', landUse: 'upland' })
    expect(result.dataset.completeRows).toBe(40)
    expect(result.dataset.indicators.map((indicator) => indicator.displayName)).toEqual(['pH', '유기물', '유효인산'])
    expect(result.preview.emptyIndicators).toEqual(['총질소', 'EC'])
    expect(result.preview.missingPrimary).not.toContain('총질소')
    expect(result.dataset.ignoredColumns).not.toContain('총질소')
  })

  it('열 이름만 있는 파일은 값 행이 없다고 알린다', () => {
    expect(() => inspectLocalDatasetCsv('포장,권역,pH,유기물,유효인산\n', { fileName: 'a.csv', landUse: 'upland' }))
      .toThrow('측정값 행이 없습니다')
  })

  it('지표 칸을 비워 둔 양식은 값을 넣으라고 알린다', () => {
    const csv = `토지이용,권역,pH,유기물,유효인산\n${Array.from({ length: 5 }, () => '밭,,,,').join('\n')}`
    expect(() => inspectLocalDatasetCsv(csv, { fileName: 'a.csv', landUse: 'upland' })).toThrow('지표 열에 측정값이 하나도 없습니다')
  })
})

describe('PCA 적합성 경고', () => {
  it('Bartlett p ≥ 0.05면 경고한다', () => {
    expect(pcaAdequacyWarning({ kmo: 0.538, bartlettP: 0.461 })).toContain('p = 0.461')
  })
  it('KMO < 0.5면 경고한다', () => {
    expect(pcaAdequacyWarning({ kmo: 0.42, bartlettP: 0.0001 })).toContain('KMO 표본 적합도가 0.42')
  })
  it('제공 자료 수준(KMO 0.676, p<0.001)이면 경고하지 않는다', () => {
    expect(pcaAdequacyWarning({ kmo: 0.676, bartlettP: 1e-9 })).toBeNull()
  })
})

describe('방법별 상태 말(도구 안내와 같게)', () => {
  it('계산하는 방법은 탐색용, 결과를 내지 않는 검증만 준비 중', () => {
    expect(methodStatusLabel('available', 'scoring')).toBe('사용 가능')
    expect(methodStatusLabel('blocked', 'integration')).toBe('탐색용')
    expect(methodStatusLabel('blocked', 'comparison_diagnostic')).toBe('탐색용')
    expect(methodStatusLabel('insufficient_evidence', 'scoring')).toBe('탐색용')
    expect(methodStatusLabel('exploratory_only', 'comparison_diagnostic')).toBe('탐색용')
    expect(methodStatusLabel('insufficient_evidence', 'validation')).toBe('준비 중')
    expect(methodStatusLabel('blocked', 'validation')).toBe('준비 중')
  })
})

describe('C·D 묶음(10-13 2차)', () => {
  it('단위 줄(2행)을 건너뛰고 행 번호를 맞춘다', () => {
    const csv = `포장,권역,pH,유기물,유효인산\n,,(1:5),g/kg,mg/kg\n${rows(40, () => '경기')}`
    const result = inspectLocalDatasetCsv(csv, { fileName: 'a.csv', landUse: 'upland' })
    expect(result.preview.unitRowSkipped).toBe(true)
    expect(result.dataset.completeRows).toBe(40)
    const bad = `포장,권역,pH,유기물,유효인산\n,,(1:5),g/kg,mg/kg\nP0,경기,abc,10,100\n${rows(39, () => '경기')}`
    try { inspectLocalDatasetCsv(bad, { fileName: 'a.csv', landUse: 'upland' }); throw new Error('should fail') } catch (error) {
      expect((error as DatasetImportError).details?.[0]).toBe('3행 pH')
    }
  })

  it('숫자가 있는 첫 행은 단위 줄로 보지 않는다', () => {
    const csv = `포장,권역,pH,유기물,유효인산\n${rows(40, () => '경기')}`
    expect(inspectLocalDatasetCsv(csv, { fileName: 'a.csv', landUse: 'upland' }).preview.unitRowSkipped).toBe(false)
  })

  it("'Av.P2O5' 열을 유효인산으로 알아본다", () => {
    const csv = `포장,권역,pH,유기물,Av.P2O5\n${rows(40, () => '경기')}`
    const result = inspectLocalDatasetCsv(csv, { fileName: 'a.csv', landUse: 'upland' })
    expect(result.dataset.indicatorKeys).toContain('available_phosphorus')
  })

  it('효소 약어에 한글 이름을 붙이되 AP는 그대로(전체 명칭 미확인)', () => {
    expect(indicatorDisplayName('DHA')).toBe('탈수소효소(DHA)')
    expect(indicatorDisplayName('URE')).toBe('우레아제(URE)')
    expect(indicatorDisplayName('β-Glu')).toBe('β-글루코시다아제(β-Glu)')
    expect(indicatorDisplayName('AP')).toBe('AP')
    expect(indicatorDisplayName('유기물')).toBe('유기물')
    expect(knownIndicator('dehydrogenase_activity')?.displayName).toBe('탈수소효소(DHA)')
  })

  it('예전 약어 열 이름(DHA·URE·β-Glu)도 그대로 알아본다', () => {
    const csv = `포장,권역,DHA,URE,β-Glu\n${rows(40, () => '경기')}`
    const keys = inspectLocalDatasetCsv(csv, { fileName: 'a.csv', landUse: 'upland' }).dataset.indicatorKeys
    expect(keys).toEqual(expect.arrayContaining(['dehydrogenase_activity', 'urease_activity', 'beta_glucosidase_activity']))
  })

  it('제공 자료 기록 문장을 쉬운 말로 바꾸고, 모르는 문장은 그대로 둔다', () => {
    expect(plainResearchNote('결측을 대치하지 않고 10개 포장을 완전사례 PCA에서만 제외함')).toBe('결측값을 대치하지 않고, 결측이 있는 10개 포장을 완전사례 분석에서 제외했습니다.')
    expect(plainResearchNote('결측을 대치하지 않고 1개 포장(urease 결측)을 완전사례 PCA에서만 제외함')).toContain('결측이 있는 1개 포장을')
    expect(plainResearchNote('Pearson r=-0.99847; 두 변수를 PCA에 동시에 투입하지 않음')).toContain('r = -0.998')
    expect(plainResearchNote('800행 중 500행만 측정 — 후보 포함 시 완전사례가 799→499로 붕괴해 후보에서 제외, ec_partial_context로 보존')).not.toContain('ec_partial_context')
    expect(plainResearchNote('채취일자에서 확인: 2022년 626개, 2023년 198개')).toBe('채취일자에서 확인: 2022년 626개, 2023년 198개')
  })
})
