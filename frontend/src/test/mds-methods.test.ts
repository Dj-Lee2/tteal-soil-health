import { describe, expect, it } from 'vitest'
import distPayload from '../../public/distribution-fields-v0.1.json'
import engine from './fixtures/engine-reference.json'
import reference from './fixtures/stat-reference.json'
import { mdsCandidateIndicators, normalizeDistribution } from '../observed/distribution-stats'
import {
  betweennessCentrality,
  consensusSelection,
  correlationMatrix,
  correlationNetwork,
  degreeCentrality,
  invertMatrix,
  modularityCommunities,
  parallelAnalysisThresholds,
  pcaAdequacy,
  pcaMethodLabel,
  robustOutliers,
  runNetworkMds,
  runPca,
  runSelectionStability,
  selectedPcaWeightSources,
  selectionDiagnostics,
  varimax,
  type CorrelationPair,
} from '../observed/mds-analysis'
import { seededNormal, seededRandom } from '../observed/stat-dist'

const mdsIndicators = mdsCandidateIndicators(normalizeDistribution(distPayload))
const mdsColumns = mdsIndicators.map((d) => d.values)
const keyOf = (index: number) => mdsIndicators[index].key

function noise(p: number, n: number, seed: number): number[][] {
  const normal = seededNormal(seededRandom(seed))
  return Array.from({ length: p }, () => Array.from({ length: n }, () => normal()))
}

describe('성분 유지 규칙', () => {
  it('병렬분석 임계값이 분석 엔진(numpy)과 같은 분포를 낸다', () => {
    const ours = parallelAnalysisThresholds(814, 21)
    expect(ours).toHaveLength(21)
    // 난수 생성기가 달라 같은 수열은 아니지만 1,000회 95백분위는 몬테카를로 오차 안에서 같아야 한다
    for (let k = 0; k < 8; k += 1) expect(Math.abs(ours[k] - engine.engine_pa[k])).toBeLessThan(0.012)
    for (let k = 1; k < ours.length; k += 1) expect(ours[k]).toBeLessThanOrEqual(ours[k - 1])
    // 같은 seed는 같은 값
    expect(parallelAnalysisThresholds(814, 21)).toEqual(ours)
  })

  it('순수 잡음에서 Kaiser는 여러 성분을, 병렬분석은 0개(약한 구조)를 낸다', () => {
    const columns = noise(21, 814, 9)
    const kaiser = runPca(columns, { retention: 'kaiser' })
    const parallel = runPca(columns, { retention: 'parallel' })
    expect(kaiser.retained).toBeGreaterThanOrEqual(5)
    expect(parallel.weakStructure).toBe(true)
    expect(parallel.retained).toBe(1)
    expect(parallel.retentionReason).toMatch(/넘는 성분 없음/)
  })

  it('밭 21지표: 병렬분석 5개, Kaiser·Kaiser+5% 6개, 누적 80% 11개', () => {
    const parallel = runPca(mdsColumns, { retention: 'parallel' })
    expect(parallel.retained).toBe(5)
    expect(parallel.retentionReason).toBe('병렬분석 95% (5개)')
    expect(parallel.selected.map((s) => keyOf(s.index))).toEqual([
      'cation_exchange_capacity', 'water_stable_aggregates', 'exchangeable_ca', 'organic_matter', 'exchangeable_na',
    ])
    expect(runPca(mdsColumns, { retention: 'kaiser5' }).retained).toBe(6)
    const cumulative = runPca(mdsColumns, { retention: 'cumulative', cumulativeTarget: 0.8 })
    expect(cumulative.retained).toBe(11)
    expect(cumulative.cumulative[10]).toBeGreaterThanOrEqual(0.8)
    expect(cumulative.cumulative[9]).toBeLessThan(0.8)
  })

  it('미리 구한 병렬분석 임계값을 넘기면 다시 계산하지 않고 같은 결과', () => {
    const first = runPca(mdsColumns, { retention: 'parallel' })
    const again = runPca(mdsColumns, { retention: 'parallel' }, { parallelThresholds: first.parallelThresholds! })
    expect(again.retained).toBe(first.retained)
  })

  it('방법 이름', () => {
    expect(pcaMethodLabel({ retention: 'kaiser', cumulativeTarget: 0.8, rotation: 'none' }, 6)).toBe('PCA-MDS · Kaiser 6성분')
    expect(pcaMethodLabel({ retention: 'manual', cumulativeTarget: 0.8, rotation: 'none' }, 3)).toBe('PCA-MDS · 직접 3성분')
    expect(pcaMethodLabel({ retention: 'parallel', cumulativeTarget: 0.8, rotation: 'varimax' }, 5)).toBe('PCA-MDS · 병렬분석 5성분 · Varimax')
  })
})

describe('Varimax', () => {
  it('분석 엔진 fit_varimax와 같은 회전축(제곱합·대표 지표)을 낸다', () => {
    for (const k of [3, 5, 6] as const) {
      const expected = engine[`varimax${k}` as 'varimax3' | 'varimax5' | 'varimax6']
      const pca = runPca(mdsColumns, { retention: 'manual', manualComponents: k, rotation: 'varimax' })
      expect(pca.rotation).toBe('varimax')
      const ss = pca.componentVarianceRatio.map((ratio) => ratio * 21)
      ss.forEach((value, c) => expect(value).toBeCloseTo(expected.rotated_ss[c], 5))
      pca.componentLoadings.forEach((row, j) => row.forEach((value, c) => expect(Math.abs(value)).toBeCloseTo(expected.abs_loadings[j][c], 5)))
      expect(pca.selected.map((s) => keyOf(s.index))).toEqual(expected.top)
    }
  })

  it('회전 전후 공통성이 같고, 1성분이면 회전하지 않는다', () => {
    const plain = runPca(mdsColumns, { retention: 'manual', manualComponents: 5 })
    const rotated = runPca(mdsColumns, { retention: 'manual', manualComponents: 5, rotation: 'varimax' })
    plain.norms.forEach((norm, j) => {
      const comm = rotated.componentLoadings[j].reduce((sum, v) => sum + v * v, 0)
      expect(comm).toBeCloseTo(norm * norm, 8)
    })
    expect(runPca(mdsColumns, { retention: 'manual', manualComponents: 1, rotation: 'varimax' }).rotation).toBe('none')
    // 공통성 가중은 회전과 무관
    const w1 = selectedPcaWeightSources(plain)
    const sel = rotated.selected.map((s) => s.index)
    const commonality = selectedPcaWeightSources(rotated).commonality
    sel.forEach((index, i) => expect(commonality[i]).toBeCloseTo(plain.norms[index] ** 2, 8))
    expect(w1.varianceRatio.every((v) => v > 0)).toBe(true)
  })

  it('varimax는 직교 회전이라 각 축 제곱합의 합이 보존된다', () => {
    const loadings = [[0.8, 0.3], [0.7, 0.4], [0.2, 0.9], [0.1, 0.8]]
    const r = varimax(loadings)
    const before = loadings.flat().reduce((s, v) => s + v * v, 0)
    const after = r.sumSquares.reduce((s, v) => s + v, 0)
    expect(after).toBeCloseTo(before, 10)
    expect(r.converged).toBe(true)
  })
})

describe('대표 선발 규칙', () => {
  it('Norm 값: 지표를 최대 적재 성분에 묶고 묶음마다 Norm 최대 지표를 고른다', () => {
    const pca = runPca(mdsColumns, { selection: 'norm' })
    expect(pca.selected.length).toBeGreaterThan(0)
    for (const s of pca.selected) {
      const row = pca.componentLoadings[s.index]
      const best = row.reduce((b, v, k) => (Math.abs(v) > Math.abs(row[b]) ? k : b), 0)
      expect(s.component).toBe(best)
      expect(Math.abs(row[best])).toBeGreaterThanOrEqual(0.5)
    }
    // 같은 묶음에서 Norm이 최대인 지표가 반드시 뽑힌다
    const byComponent = new Map<number, number[]>()
    pca.componentLoadings.forEach((row, j) => {
      const best = row.reduce((b, v, k) => (Math.abs(v) > Math.abs(row[b]) ? k : b), 0)
      if (Math.abs(row[best]) < 0.5) return
      byComponent.set(best, [...(byComponent.get(best) ?? []), j])
    })
    for (const [component, members] of byComponent) {
      const top = members.reduce((b, j) => (pca.norms[j] > pca.norms[b] ? j : b), members[0])
      expect(pca.selected.some((s) => s.component === component && s.index === top)).toBe(true)
    }
    expect(new Set(pca.selected.map((s) => s.index)).size).toBe(pca.selected.length)
  })

  it('Norm 값은 유지 성분 적재량 벡터 길이다', () => {
    const pca = runPca(mdsColumns)
    pca.norms.forEach((norm, j) => {
      const expected = Math.sqrt(pca.loadings[j].slice(0, pca.retained).reduce((s, v) => s + v * v, 0))
      expect(norm).toBeCloseTo(expected, 12)
    })
  })

  it('Andrews Σ|r|는 고적재 후보 중 상관합이 큰 지표를 먼저 본다', () => {
    // PC1에 세 지표가 같이 실리고, 그중 가운데 지표가 둘 모두와 강하게 상관
    const normal = seededNormal(seededRandom(5))
    const n = 300
    const base = Array.from({ length: n }, () => normal())
    const a = base.map((v) => v + 0.55 * normal())
    const b = base.map((v) => v + 0.3 * normal())
    const c = base.map((v) => v + 0.55 * normal())
    const d = Array.from({ length: n }, () => normal())
    const columns = [a, b, c, d]
    const corr = correlationMatrix(columns)
    const sum = (j: number) => [0, 1, 2].filter((m) => m !== j).reduce((s, m) => s + Math.abs(corr[j][m]), 0)
    expect(sum(1)).toBeGreaterThan(sum(0))
    const pca = runPca(columns, { retention: 'manual', manualComponents: 1, selection: 'andrews_sum', redundancyR: 0.5 })
    expect(pca.selected[0].index).toBe(1)
  })
})

describe('PCA 적합성·선발 점검', () => {
  it('KMO·MSA·Bartlett이 numpy 계산과 같다', () => {
    const k = reference.ref.kmo
    const corr = correlationMatrix(k.columns)
    const adequacy = pcaAdequacy(corr, k.columns[0].length)
    expect(adequacy.kmo).toBeCloseTo(k.kmo, 10)
    adequacy.msa!.forEach((value, i) => expect(value).toBeCloseTo(k.msa[i], 10))
    expect(adequacy.bartlettChi2).toBeCloseTo(k.bartlett_chi2, 8)
    expect(adequacy.bartlettDf).toBe(k.bartlett_df)
    expect(Math.abs(Math.log10(adequacy.bartlettP!) - Math.log10(k.bartlett_p))).toBeLessThan(0.01)
    const diag = selectionDiagnostics(corr, [0, 1, 2, 3, 4])
    diag.vif!.forEach((value, i) => expect(value).toBeCloseTo(k.vif[i], 8))
  })

  it('밭 21지표 KMO 0.676, 최대 VIF는 CEC', () => {
    const corr = correlationMatrix(mdsColumns)
    const adequacy = pcaAdequacy(corr, mdsColumns[0].length)
    expect(adequacy.kmo).toBeCloseTo(engine.kmo, 8)
    expect(adequacy.bartlettChi2).toBeCloseTo(engine.bartlett, 4)
    const all = selectionDiagnostics(corr, mdsColumns.map((_, i) => i))
    expect(Math.max(...all.vif!)).toBeCloseTo(engine.vif_max, 6)
  })

  it('완전히 겹치는 지표가 있으면 특이 행렬로 알려 준다', () => {
    const x = Array.from({ length: 40 }, (_, i) => Math.sin(i) + i / 10)
    const corr = correlationMatrix([x, x.map((v) => 2 * v + 1), x.map((v, i) => v * v + i)])
    expect(pcaAdequacy(corr, 40).singular).toBe(true)
    expect(selectionDiagnostics(corr, [0, 1]).singular).toBe(true)
  })

  it('반올림 잡음으로 피벗만 통과하는 사실상 특이 행렬도 특이로 본다(음수 VIF·가짜 Bartlett 방지)', () => {
    const x = Array.from({ length: 60 }, (_, i) => Math.sin(i * 1.3) * 5 + (i % 7))
    const y = Array.from({ length: 60 }, (_, i) => Math.cos(i * 0.7) * 3 + (i % 5))
    const nearCopy = x.map((v, i) => 2 * v + 1 + 1e-9 * Math.sin(i * 17))
    const corr = correlationMatrix([x, nearCopy, y])
    const adequacy = pcaAdequacy(corr, 60)
    const diag = selectionDiagnostics(corr, [0, 1, 2])
    if (!adequacy.singular) {
      expect(adequacy.kmo).not.toBeNull()
      expect(adequacy.msa!.every((v) => v > 0)).toBe(true)
    }
    if (diag.vif) expect(diag.vif.every((v) => v >= 1 - 1e-9)).toBe(true)
    // 역행렬이 있다고 답하면 대각이 모두 양수여야 한다.
    const inv = invertMatrix(corr)
    if (inv) expect(inv.inverse.every((row, i) => row[i] > 0)).toBe(true)
  })
})

describe('다변량 이상치(OGK)', () => {
  it('심은 이상치 행을 찾고 정상 자료는 기대 비율 정도만 표시한다', () => {
    const columns = noise(5, 400, 21)
    const before = robustOutliers(columns)!
    expect(before.flagged.length / 400).toBeLessThan(0.06)
    // 단변량으로는 평범하지만 결합이 어긋난 행(서로 반대 방향 2.5σ)
    const planted = columns.map((column) => [...column])
    planted[0][7] = 2.5
    planted[1][7] = -2.5
    planted[2][7] = 2.5
    planted[3][7] = -2.5
    planted[0][100] = 9
    const after = robustOutliers(planted)!
    expect(after.flagged).toContain(7)
    expect(after.flagged).toContain(100)
    expect(after.cutoff).toBeCloseTo(12.8325, 3) // χ²(5, 0.975)
  })

  it('행이 지표 수+2보다 적으면 계산하지 않는다', () => {
    expect(robustOutliers(noise(6, 7, 3))).toBeNull()
  })
})

describe('상관 네트워크', () => {
  it('군집 대표는 단위를 바꿔도 같다(평균 |r| 기준)', () => {
    const normal = seededNormal(seededRandom(8))
    const n = 200
    const base = Array.from({ length: n }, () => normal())
    const a = base.map((v) => v + 0.2 * normal())
    const b = base.map((v) => v + 0.4 * normal())
    const c = base.map((v) => v + 0.6 * normal())
    const plain = correlationNetwork([a, b, c], 0.5)
    const rescaled = correlationNetwork([a.map((v) => v * 1000), b, c.map((v) => v / 1000)], 0.5)
    expect(plain.clusters).toHaveLength(1)
    expect(plain.clusters[0].representative).toBe(rescaled.clusters[0].representative)
    expect(plain.clusters[0].representative).toBe(0)
  })

  it('작은 표본에서 유의하지 않은 간선은 빠진다', () => {
    const x = [1, 2, 3, 4, 5, 6]
    const y = [2, 1, 4, 3, 6, 4] // r≈0.75, n=6 → p≈0.08
    const net = correlationNetwork([x, y], 0.7)
    expect(net.pairs).toHaveLength(0)
    expect(net.nonsignificant).toBe(1)
  })

  it('degree·betweenness 중심성(별 모양·경로)', () => {
    const star: CorrelationPair[] = [1, 2, 3].map((j) => ({ i: 0, j, r: 0.9, p: 0 }))
    expect(degreeCentrality(4, star)).toEqual([1, 1 / 3, 1 / 3, 1 / 3])
    const path: CorrelationPair[] = [{ i: 0, j: 1, r: 0.9, p: 0 }, { i: 1, j: 2, r: 0.9, p: 0 }, { i: 2, j: 3, r: 0.9, p: 0 }]
    const bc = betweennessCentrality(4, path)
    expect(bc[0]).toBe(0)
    expect(bc[3]).toBe(0)
    expect(bc[1]).toBeCloseTo(1, 12)
    expect(bc[2]).toBeCloseTo(1, 12)
  })

  it('NA는 고른 중심성으로 커뮤니티 대표를 고른다', () => {
    const net = runNetworkMds(mdsColumns, 0.6, 'pearson', 'degree')
    expect(net.centralityKind).toBe('degree')
    for (const cluster of net.clusters) {
      for (const m of cluster.members) expect(net.degree[cluster.representative]).toBeGreaterThanOrEqual(net.degree[m])
    }
  })
})

describe('방법 비교·안정성', () => {
  it('합의: 지정한 수 이상의 방법이 고른 지표만 남긴다', () => {
    const result = consensusSelection(['a', 'b', 'c', 'd'], [
      { label: 'A', keys: new Set(['a', 'b']) },
      { label: 'B', keys: new Set(['a', 'c']) },
      { label: 'C', keys: new Set(['a', 'b', 'd']) },
    ], 2)
    expect(result.selected).toEqual(['a', 'b'])
    expect(result.rows.find((row) => row.key === 'a')!.count).toBe(3)
    expect(result.jaccard[0][1]).toBeCloseTo(1 / 3, 12)
    expect(result.jaccard[1][1]).toBe(1)
  })

  it('브라우저 재표집: 같은 seed는 같은 결과, 구조가 뚜렷하면 대표가 안정적', async () => {
    const normal = seededNormal(seededRandom(2))
    const n = 120
    const f1 = Array.from({ length: n }, () => normal())
    const f2 = Array.from({ length: n }, () => normal())
    // 두 요인의 세기를 다르게 둔다(지표 3개 대 2개) — 같은 세기면 고유값이 겹쳐 축이 재표집마다 뒤바뀐다.
    const columns = [
      f1.map((v) => v + 0.3 * normal()), f1.map((v) => v + 0.6 * normal()), f1.map((v) => v + 0.6 * normal()),
      f2.map((v) => v + 0.3 * normal()), f2.map((v) => v + 0.6 * normal()),
    ]
    const clusters = Array.from({ length: n }, (_, i) => i)
    const options = { retention: 'manual' as const, manualComponents: 2 }
    const first = await runSelectionStability(columns, clusters, options, { iterations: 60, seed: 4 })
    const second = await runSelectionStability(columns, clusters, options, { iterations: 60, seed: 4 })
    expect(second.selectionFrequency).toEqual(first.selectionFrequency)
    expect(first.completed).toBe(60)
    expect(first.selectionFrequency[0]).toBeGreaterThan(0.9)
    // 요인 2의 두 지표는 PC2 적재가 거의 같아(0.944 대 0.939) 번갈아 뽑히지만, 매번 둘 중 하나만 뽑힌다
    expect(first.selectionFrequency[1] + first.selectionFrequency[2]).toBeLessThan(0.1)
    expect(Math.abs(first.selectionFrequency[3] + first.selectionFrequency[4] - 1)).toBeLessThan(0.05)
    expect(first.selectionCiLow[0]).toBeLessThanOrEqual(first.selectionFrequency[0])
    expect(first.retainedMedian).toBe(2)
  })
})

describe('네트워크 모듈성 군집', () => {
  it('약한 다리로 이어진 두 삼각형을 두 모듈로 나눈다', () => {
    const pair = (i: number, j: number, r: number) => ({ i, j, r, p: 0 })
    const { communities, modularity } = modularityCommunities(7, [
      pair(0, 1, 0.9), pair(1, 2, 0.9), pair(0, 2, 0.9),
      pair(3, 4, 0.9), pair(4, 5, 0.9), pair(3, 5, 0.9),
      pair(2, 3, 0.3),
    ])
    expect(communities).toEqual([[0, 1, 2], [3, 4, 5], [6]])
    expect(modularity).toBeGreaterThan(0.4)
    expect(modularityCommunities(3, []).communities).toEqual([[0], [1], [2]])
  })

  // 기대값: networkx 3 greedy_modularity_communities(weight=|r|)를 같은 21지표·같은 유의 간선에 돌린 결과
  // (~/.hermes/cache/scratch/soilreview/modularity_ref.py).
  it.each([
    [0.3, 0.5338, [[1, 15, 17], [2, 4, 8, 10, 12, 16, 20], [3, 7, 9], [5, 6, 11, 13], [18, 19]]],
    [0.4, 0.6271, [[5, 6, 11, 13], [7, 9], [8, 12, 16, 20], [18, 19]]],
    [0.5, 0.2945, [[5, 6, 11, 13], [16, 20]]],
  ])('실제 21지표 |r|≥%s에서 networkx와 같은 모듈을 만든다', (threshold, q, groups) => {
    const columns = mdsCandidateIndicators(normalizeDistribution(distPayload)).map((d) => d.values)
    const na = runNetworkMds(columns, threshold, 'pearson', 'eigenvector')
    expect(na.modularity).toBeCloseTo(q, 3)
    expect(na.clusters.map((c) => c.members).sort((a, b) => a[0] - b[0])).toEqual(groups)
    // 모듈 대표 + 간선 없는 지표 = 선발, 모든 지표가 정확히 한 번 대표되거나 모듈에 속한다
    const inModules = groups.reduce((sum, g) => sum + g.length, 0)
    expect(na.selected).toHaveLength(groups.length + columns.length - inModules)
  })
})
