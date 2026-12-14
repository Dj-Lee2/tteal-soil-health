import { describe, expect, it } from 'vitest'
import payload from '../../public/shi-fields-v0.1.json'
import engine from './fixtures/absolute-engine-v1.json'
import { absoluteSettings } from '../observed/absolute-preset'
import { cashSettings } from '../observed/cash-preset'
import { niasSettings } from '../observed/nias-preset'
import { evaluationFrameworks, BUILTIN_FRAMEWORKS, FRAMEWORK_IDS } from '../observed/preset-registry'
import { compareAll, compareOne, defaultCompareConfigs, invalidRule, TEN_KEYS } from '../observed/function-compare'
import { computeShi, normalizeShiFields } from '../observed/shi-recompute'
import { perturbFields } from '../observed/validation'

const reference = normalizeShiFields(payload)
const configs = defaultCompareConfigs(reference)

describe('확정 전 후보와 함수 비교', () => {
  it('확정이 없으면 후보 3개, 확정 상태로 승격하면 한 개만 표시한다', () => {
    expect(evaluationFrameworks('upland').map((f) => f.id)).toEqual(['nias-v1', 'nias-absolute', 'cash-v2'])
    expect(evaluationFrameworks('paddy')).toEqual([])
    const promoted = { ...BUILTIN_FRAMEWORKS, 'nias-absolute': { ...BUILTIN_FRAMEWORKS['nias-absolute'], status: 'confirmed' as const } }
    expect(FRAMEWORK_IDS.map((id) => promoted[id].status)).toContain('confirmed')
    expect(evaluationFrameworks('upland', promoted).map((f) => f.id)).toEqual(['nias-absolute'])
  })
  it('Python 절대 후보와 814포장 전부 1e-9 일치한다', () => {
    const browser = computeShi(reference, absoluteSettings(reference))
    expect(browser.indices).toHaveLength(814)
    browser.indices.forEach((v, i) => expect(Math.abs(v - engine[i])).toBeLessThan(1e-9))
    expect(browser.indices.reduce((s, v) => s + v, 0) / browser.indices.length).toBeCloseTo(59.288050342319764, 9)
    expect(browser.grades.map((g) => g.count)).toEqual([0, 61, 339, 384, 30])
  })
  it('시작 구성 세 개가 레지스트리 평가와 정확히 일치한다', () => {
    const baseline = [niasSettings(reference), absoluteSettings(reference), cashSettings(reference)]
    configs.slice(0, 3).forEach((config, i) => {
      const compared = compareOne(reference, reference, config)
      const evaluated = computeShi(reference, baseline[i])
      compared.indices.forEach((v, j) => expect(v).toBeCloseTo(evaluated.indices[j], 9))
    })
    const v1 = compareOne(reference, reference, configs[0])
    expect(v1.summary.mean).toBeCloseTo(47.02, 2)
    expect(v1.summary.grades).toEqual([14, 203, 485, 112, 0])
  })
  it('문헌 없는 지표, 계단·문헌 조합 및 0 이하 로그는 차단한다', () => {
    const om = reference.indicators.find((i) => i.key === 'organic_matter')!
    const dha = reference.indicators.find((i) => i.key === 'dehydrogenase_activity')!
    expect(invalidRule(dha, { curve: 'linear', basis: 'literature' })).toBeTruthy()
    expect(invalidRule(om, { curve: 'step', basis: 'literature' })).toBeTruthy()
    expect(invalidRule({ ...om, cohortMin: 0 }, { curve: 'log-cnd', basis: 'cohort' })).toBeTruthy()
  })
  it('내 밭 자료도 업로드 표본으로 재적합하지 않고 2025-07 기준을 쓴다', () => {
    const local = { ...reference, referenceVersion: 'local-v4', rawValues: reference.rawValues.slice(0, 3), regions: reference.regions.slice(0, 3), textures: reference.textures?.slice(0, 3) }
    const result = compareAll(local, reference, configs)
    expect(result.rows.every((row) => row.indices.length === 3)).toBe(true)
    result.rows.forEach((row, i) => row.indices.forEach((value, f) => expect(value).toBeCloseTo(compareOne(reference, reference, configs[i]).indices[f], 9)))
  })
  it('후보 복제 뒤 한 지표를 바꿔도 나머지 아홉 점수는 후보 그대로다', () => {
    const base = compareOne(reference, reference, configs[2])
    const edited = { ...configs[2], preset: undefined, rules: { ...configs[2].rules, ec: { curve: 'cnd' as const, basis: 'literature' as const } } }
    const changed = compareOne(reference, reference, edited)
    const ec = TEN_KEYS.indexOf('ec')
    changed.scores.forEach((row, f) => row.forEach((v, j) => { if (j !== ec) expect(v).toBe(base.scores[f][j]) }))
    expect(changed.indices.some((v, f) => Math.abs(v - base.indices[f]) > 1e-5)).toBe(true)
  })
  it('행렬의 대각선은 완전 일치이며 10개 지표만 쓴다', () => {
    const result = compareAll(reference, reference, configs)
    expect(result.rows).toHaveLength(4)
    result.rows.forEach((row, i) => {
      expect(row.meanScores).toHaveLength(10)
      expect(result.correlations[i][i]).toBeCloseTo(1, 10)
      expect(result.agreements[i][i]).toBe(1)
    })
  })
  it.skipIf(!import.meta.env.VITE_SOIL_COMPARE_METRICS)('814포장 비교표를 재현한다', () => {
    const result = compareAll(reference, reference, configs)
    const rows = result.rows.map((r, i) => ({ name: r.config.name, mean: r.summary.mean, median: r.summary.median, grades: r.summary.grades,
      weakPerPlot: r.weakPerPlot, weakRates: r.weakRates, ecWeak: r.weakRates[TEN_KEYS.indexOf('ec')], bdWeak: r.weakRates[TEN_KEYS.indexOf('bulk_density')],
      rho: result.correlations[i], stability: [0.05, 0.1].map((cv) => {
        let changed = 0
        for (let rep = 0; rep < 200; rep++) {
          const perturbed = perturbFields(reference, cv, 2000 * 1_000_003 + Math.round(cv * 1000) * 10_007 + rep)
          const after = compareOne(perturbed, reference, configs[i])
          changed += after.grades.filter((g, f) => g !== r.grades[f]).length / after.grades.length
        }
        return changed / 200
      }) }))
    console.log(JSON.stringify(rows, null, 2))
    expect(rows).toHaveLength(4)
  }, 120_000)
})
