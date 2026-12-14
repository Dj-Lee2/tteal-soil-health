import { describe, expect, it } from 'vitest'
import fieldsPayload from '../../public/shi-fields-v0.1.json'
import {
  DEFAULT_GRADE_CUTS,
  defaultBasisChoices,
  defaultSpecs,
  normalizeShiFields,
  type ShiSettings,
} from '../observed/shi-recompute'
import {
  basisDecomposition,
  boundaryMarginCount,
  bootstrapMeanCi,
  buildCompareGrid,
  COMPARE_ROWS,
  evaluateFramework,
  gridToCsv,
  gridToJson,
  frameworksKey,
  hasLegacyFrameworks,
  legacyFrameworksKey,
  loadFrameworks,
  rSquared,
  regionMeanCis,
  sensitivityIndex,
  summarizeStages,
  tdsReference,
  topGrade,
} from '../observed/shi-frameworks'

const data = normalizeShiFields(fieldsPayload)

function baseSettings(): ShiSettings {
  return {
    included: data.indicators.map(() => true),
    weighting: 'equal',
    integration: 'additive',
    gradeCuts: DEFAULT_GRADE_CUTS,
    basis: defaultBasisChoices(data),
    specs: defaultSpecs(data),
    weightingSemanticsVersion: 'selected-set-v2',
  }
}

describe('framework comparison', () => {
  it('isolates v2 framework semantics and detects legacy v1 saves', () => {
    window.localStorage.clear()
    expect(frameworksKey('upland')).toBe('shi.frameworks.v2')
    window.localStorage.setItem(legacyFrameworksKey('upland'), JSON.stringify([{
      id: 'old',
      name: '이전 영역균형',
      settings: { ...baseSettings(), weighting: 'domain_balanced' },
    }]))
    expect(loadFrameworks(frameworksKey('upland'))).toEqual([])
    expect(hasLegacyFrameworks('upland')).toBe(true)

    const current = {
      schemaVersion: 'shi-framework-v2',
      calculationVersion: 'selected-set-weighting-v2',
      sourceSha256: data.sourceSha256,
      id: 'current',
      name: '현재 규칙',
      settings: baseSettings(),
      appliedMds: null,
    }
    window.localStorage.setItem(frameworksKey('upland'), JSON.stringify([current]))
    expect(loadFrameworks(frameworksKey('upland'))).toEqual([current])

    const { sourceSha256: _missing, ...withoutSource } = current
    window.localStorage.setItem(frameworksKey('upland'), JSON.stringify([withoutSource]))
    expect(loadFrameworks(frameworksKey('upland'))).toEqual([])

    window.localStorage.setItem(frameworksKey('upland'), JSON.stringify([{
      ...current,
      settings: { weightingSemanticsVersion: 'selected-set-v2' },
    }]))
    expect(loadFrameworks(frameworksKey('upland'))).toEqual([])

    window.localStorage.setItem(frameworksKey('upland'), JSON.stringify([{
      ...current,
      settings: {
        ...baseSettings(),
        weighting: 'variance_ratio',
        weightOverrides: { variance_ratio: data.indicators.map(() => 1) },
      },
      appliedMds: null,
    }]))
    expect(loadFrameworks(frameworksKey('upland'))).toEqual([])
  })

  it('summarizes each stage of a framework', () => {
    const s = summarizeStages(data, baseSettings())
    expect(s.indicators).toBe(`${data.indicators.length} / ${data.indicators.length}`)
    expect(s.weighting).toBe('균등')
    expect(s.integration).toBe('단순가법')
    expect(s.grades).toBe('0 · 20 · 40 · 60 · 80 · 100')
    expect(s.curve).toBe('선형')
    // default basis mixes literature (chemical) and cohort (physical/biological)
    expect(s.scoring).toContain('문헌 기준')
    expect(s.scoring).toContain('관측 분포 기준')
    expect(s.scoring).not.toContain('임계값 조정')
  })

  it('non-additive integration reports no applied weighting', () => {
    for (const integration of ['nemerow', 'area'] as const) {
      expect(summarizeStages(data, { ...baseSettings(), weighting: 'critic', integration }).weighting).toBe('해당 없음')
    }
  })

  it('distinguishes the scoring function family and tuned thresholds', () => {
    const cnd = summarizeStages(data, { ...baseSettings(), curve: 'cnd' })
    expect(cnd.curve).toBe('CND')
    expect(summarizeStages(data, { ...baseSettings(), curve: 'nonlinear' }).curve).toBe('비선형 시그모이드')

    const specs = defaultSpecs(data)
    specs[0] = { ...specs[0], upper: specs[0].upper * 1.5 + 1 }
    expect(summarizeStages(data, { ...baseSettings(), specs }).scoring).toContain('임계값 조정 1')
    // 제외한 지표의 임계값은 지수에 반영되지 않으므로 세지 않는다
    const dropped = { ...baseSettings(), specs, included: data.indicators.map((_, i) => i !== 0) }
    expect(summarizeStages(data, dropped).scoring).not.toContain('임계값 조정')
  })

  it('counts card-level curve overrides that diverge from the global family', () => {
    const overrides = data.indicators.map(() => null as 'cnd' | null)
    overrides[0] = 'cnd'
    const s = summarizeStages(data, { ...baseSettings(), curveOverrides: overrides })
    expect(s.curve).toBe('선형 · 지표별 1')
    // an override equal to the global family changes nothing, so it is not counted
    const same = data.indicators.map(() => null as 'linear' | null)
    same[0] = 'linear'
    expect(summarizeStages(data, { ...baseSettings(), curveOverrides: same }).curve).toBe('선형')
    // an override on an excluded indicator does not affect the index either
    const excluded = { ...baseSettings(), curveOverrides: overrides, included: data.indicators.map((_, i) => i !== 0) }
    expect(summarizeStages(data, excluded).curve).toBe('선형')
  })

  it('reflects a dropped indicator and a method change in the summary', () => {
    const settings = { ...baseSettings(), included: data.indicators.map((_, i) => i !== 0), weighting: 'domain_balanced' as const }
    const s = summarizeStages(data, settings)
    expect(s.indicators).toBe(`${data.indicators.length - 1} / ${data.indicators.length}`)
    expect(s.excluded).toHaveLength(1)
    expect(s.weighting).toBe('영역균형')
  })

  it('evaluates a framework to the reproducible default index', () => {
    const fr = evaluateFramework(data, { id: 'x', name: '기본', settings: baseSettings() })
    expect(fr.result.overall.mean).toBeCloseTo(53.77, 1)
    expect(topGrade(fr.result)).toContain('보통')
    expect(fr.result.indices).toHaveLength(814)
  })

  it('computes ⑤ validation metrics: sensitivity index and R² vs TDS', () => {
    const tds = tdsReference(data)
    expect(tds.indices).toHaveLength(814)
    // SI = 권역 max/min > 1 (권역 지수가 다르므로)
    const si = sensitivityIndex(tds)
    expect(si).toBeGreaterThan(1)
    // R² of TDS against itself is 1; a reduced MDS framework is < 1
    expect(rSquared(tds.indices, tds.indices)).toBeCloseTo(1, 10)
    expect(rSquared([1, 2, 3, 4], [2, 4, 6, 8])).toBeCloseTo(1, 10) // linear → R²=1
    const reduced = evaluateFramework(data, {
      id: 'r',
      name: '축소',
      settings: { ...baseSettings(), included: data.indicators.map((_, i) => i < 6) },
    })
    const r2 = rSquared(reduced.result.indices, tds.indices)
    expect(r2).toBeGreaterThan(0)
    expect(r2).toBeLessThan(1)
  })
})

describe('framework comparison export (F15)', () => {
  const current = evaluateFramework(data, { id: '__current__', name: '현재 설정', settings: baseSettings() })
  const reduced = evaluateFramework(data, {
    id: 'r',
    name: '축소 6지표',
    settings: {
      ...baseSettings(),
      included: data.indicators.map((_, i) => i < 6),
      weighting: 'commonality',
      weightOverrides: {
        commonality: data.weightingSchemes.commonality,
        variance_ratio: data.weightingSchemes.variance_ratio,
      },
    },
  })
  const columns = [current, reduced]
  const si = [sensitivityIndex(current.result), sensitivityIndex(reduced.result)]
  const r2 = [1, rSquared(reduced.result.indices, current.result.indices)]

  it('builds a grid that mirrors the on-screen matrix (stage rows + SI + R²)', () => {
    const { headers, rows } = buildCompareGrid(columns, si, r2)
    expect(headers).toEqual(['단계', '현재 설정', '축소 6지표'])
    // 단계 행(COMPARE_ROWS) + 민감도 SI + R² 두 지표 행
    expect(rows).toHaveLength(COMPARE_ROWS.length + 2)
    expect(rows.every((r) => r.length === headers.length)).toBe(true)
    // 첫 행은 지표 선발, 값은 화면 요약과 동일
    expect(rows[0][0]).toBe('2 지표 선발')
    expect(rows[0][2]).toBe(`6 / ${data.indicators.length}`)
    const siRow = rows[rows.length - 2]
    expect(siRow[0]).toBe('5 민감도 SI')
    expect(siRow[1]).toBe(si[0].toFixed(2))
    expect(rows[rows.length - 1][0]).toBe('5 R² vs TDS')
    expect(rows[rows.length - 1][1]).toBe('1.000')
  })

  it('serializes CSV with RFC-4180 escaping and CRLF rows', () => {
    const csv = gridToCsv(['단계', 'a,b', 'q"x'], [['행', '개행\n포함', '평범']])
    const lines = csv.split('\r\n')
    expect(lines[0]).toBe('단계,"a,b","q""x"')
    expect(lines[1]).toBe('행,"개행\n포함",평범')
    expect(csv.endsWith('\r\n')).toBe(true)
  })

  it('serializes self-describing JSON with column order and aligned values', () => {
    const { headers, rows } = buildCompareGrid(columns, si, r2)
    const parsed = JSON.parse(gridToJson(headers, rows))
    expect(parsed.kind).toBe('shi-framework-compare')
    expect(parsed.columns).toEqual(['현재 설정', '축소 6지표'])
    expect(parsed.rows).toHaveLength(rows.length)
    expect(parsed.rows[0]).toEqual({ stage: '2 지표 선발', values: rows[0].slice(1) })
    // values 길이는 columns 길이와 일치(이름 중복에도 안전한 배열 정렬)
    expect(parsed.rows.every((r: { values: string[] }) => r.values.length === parsed.columns.length)).toBe(true)
  })
})

describe('basis decomposition (이원 표기)', () => {
  it('splits included indicators into absolute(literature) and relative(cohort) means', () => {
    const settings = baseSettings()
    const { result } = evaluateFramework(data, { id: 'x', name: 'x', settings })
    const split = basisDecomposition(result, settings)
    const litCount = settings.basis.filter((b) => b === 'literature').length
    expect(split.literature?.count).toBe(litCount)
    expect(split.cohort?.count).toBe(data.indicators.length - litCount)
    // 균등가중 가법이면 전체 SHI는 두 부분 평균의 개수비 가중 평균과 일치한다
    const lit = split.literature!
    const coh = split.cohort!
    const combined = (lit.mean * lit.count + coh.mean * coh.count) / (lit.count + coh.count)
    expect(combined).toBeCloseTo(result.overall.mean, 0)
    // 제외 지표는 어느 그룹에도 들어가지 않는다
    const excluded = { ...settings, included: settings.included.map((_, i) => i !== 0) }
    const { result: resultExcluded } = evaluateFramework(data, { id: 'y', name: 'y', settings: excluded })
    const splitExcluded = basisDecomposition(resultExcluded, excluded)
    expect((splitExcluded.literature?.count ?? 0) + (splitExcluded.cohort?.count ?? 0)).toBe(data.indicators.length - 1)
  })
})

describe('reference version (기준분포 동결 표기)', () => {
  it('parses reference_version from the artifact and tolerates its absence', () => {
    expect(data.referenceVersion).toBe('밭 2025-07 코호트 · v0.2')
    const legacy = { ...(fieldsPayload as Record<string, unknown>) }
    delete legacy.reference_version
    expect(normalizeShiFields(legacy).referenceVersion).toBeNull()
  })
})

describe('bootstrap mean CI (불확실성 · 부트스트랩 95% CI)', () => {
  // deterministic uniform sample on [0, 10] — same distribution at any n so widths compare fairly
  const uniform = (n: number) => Array.from({ length: n }, (_, i) => ((i + 0.5) / n) * 10)

  it('contains the sample mean', () => {
    const values = uniform(200)
    const mean = values.reduce((s, v) => s + v, 0) / values.length
    const ci = bootstrapMeanCi(values, 1000, 42)
    expect(ci.lo).toBeLessThanOrEqual(mean)
    expect(ci.hi).toBeGreaterThanOrEqual(mean)
    expect(ci.lo).toBeLessThan(ci.hi)
  })

  it('narrows as the sample grows', () => {
    const small = bootstrapMeanCi(uniform(40), 1000, 1)
    const large = bootstrapMeanCi(uniform(400), 1000, 1)
    expect(large.hi - large.lo).toBeLessThan(small.hi - small.lo)
  })

  it('is deterministic for a fixed seed and moves with the seed', () => {
    const values = uniform(120)
    expect(bootstrapMeanCi(values, 500, 7)).toEqual(bootstrapMeanCi(values, 500, 7))
    // a different seed draws different resamples → a different (but valid) interval
    const other = bootstrapMeanCi(values, 500, 8)
    const base = bootstrapMeanCi(values, 500, 7)
    expect(other.lo === base.lo && other.hi === base.hi).toBe(false)
  })

  it('has zero width for a constant array', () => {
    const ci = bootstrapMeanCi(Array(100).fill(7), 500, 3)
    expect(ci.lo).toBe(7)
    expect(ci.hi).toBe(7)
  })

  it('produces a real 전체 SHI interval that brackets the published mean', () => {
    const { result } = evaluateFramework(data, { id: 'x', name: '기본', settings: baseSettings() })
    const ci = bootstrapMeanCi(result.indices, 1000)
    expect(ci.lo).toBeLessThan(result.overall.mean)
    expect(ci.hi).toBeGreaterThan(result.overall.mean)
    // 재표집 CI라 폭이 좁다(814포장) — 몇 점 이내
    expect(ci.hi - ci.lo).toBeLessThan(5)
  })

  it('widens regional CIs where the regional n is smaller', () => {
    const { result } = evaluateFramework(data, { id: 'x', name: '기본', settings: baseSettings() })
    const cis = regionMeanCis(result, data.regions, 800)
    expect(cis.size).toBe(result.regional.length)
    for (const region of result.regional) {
      const ci = cis.get(region.region)
      expect(ci).toBeDefined()
      expect(ci!.lo).toBeLessThanOrEqual(region.mean)
      expect(ci!.hi).toBeGreaterThanOrEqual(region.mean)
    }
    // 표본이 가장 작은 권역의 CI 폭이 가장 큰 권역보다 넓다
    const byN = [...result.regional].sort((a, b) => a.n - b.n)
    const widthOf = (name: string) => { const c = cis.get(name)!; return c.hi - c.lo }
    expect(widthOf(byN[0].region)).toBeGreaterThan(widthOf(byN[byN.length - 1].region))
  })
})

describe('grade boundary margin (등급 경계 여유)', () => {
  it('counts plots within ±margin of any grade cut', () => {
    const indices = [18, 19, 21, 22, 50, 78, 82]
    // cuts 20/40/60/80: 18,19,21,22 near 20 · 78,82 near 80 · 50 is 10 away from 40/60
    expect(boundaryMarginCount(indices, [20, 40, 60, 80], 2)).toBe(6)
  })

  it('reflects a change in the cuts', () => {
    const indices = [18, 19, 21, 22, 50, 78, 82]
    // moving a cut to 50 pulls the 50-point plot into the boundary band
    expect(boundaryMarginCount(indices, [50, 60, 70, 80], 2)).toBe(3) // 50, 78, 82
  })

  it('counts a plot near two boundaries only once', () => {
    // value 21 is within ±2 of both 20 and 23 — still one plot
    expect(boundaryMarginCount([21], [20, 23], 2)).toBe(1)
  })

  it('reports zero when no plot is near a boundary', () => {
    expect(boundaryMarginCount([5, 30, 55, 95], [20, 40, 60, 80], 2)).toBe(0)
  })
})
