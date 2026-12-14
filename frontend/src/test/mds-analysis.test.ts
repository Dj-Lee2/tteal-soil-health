import { describe, expect, it } from 'vitest'
import distPayload from '../../public/distribution-fields-v0.1.json'
import { mdsCandidateIndicators, normalizeDistribution } from '../observed/distribution-stats'
import {
  correlationMatrix,
  correlationNetwork,
  eigenvectorCentrality,
  networkEigenvectorCentrality,
  jacobiEigen,
  runNetworkMds,
  runPca,
  runRmds,
  selectedPcaWeightSources,
} from '../observed/mds-analysis'

const indicators = normalizeDistribution(distPayload)
const columns = indicators.map((d) => d.values)
const mdsIndicators = mdsCandidateIndicators(indicators)
const mdsColumns = mdsIndicators.map((d) => d.values)

describe('MDS analysis engine', () => {
  it('jacobi eigendecomposition matches known symmetric matrices', () => {
    const diag = jacobiEigen([[2, 0], [0, 3]])
    expect(diag.values[0]).toBeCloseTo(3, 6)
    expect(diag.values[1]).toBeCloseTo(2, 6)
    const near = jacobiEigen([[1, 0.998], [0.998, 1]])
    expect(near.values[0]).toBeCloseTo(1.998, 6)
    expect(near.values[1]).toBeCloseTo(0.002, 6)
  })

  it('preserves narrow-spread Pearson signs and network thresholds near a large offset', () => {
    const offset = 999_999_999_999.5
    const ulp = 0.000_122_070_312_5
    const column = (levels: number[]) => levels.map((level) => offset + level * ulp)
    const signA = column([0, 1, 2, 0, 0, 1, 2, -2, 2, 1, -1, 2, 1, 0, -2, -2, 2, 2, 2, -2, -2, -1, -1, 2, -1, 2, 2, 2, 1, 0])
    const signB = column([0, -2, -1, -2, -2, -1, 0, -1, -2, 0, 1, 0, -1, 0, 0, 1, -1, -1, 2, 0, 1, 0, -2, 1, -2, -2, -2, 0, -2, -1])
    expect(correlationMatrix([signA, signB])[0][1]).toBeCloseTo(-0.171_106_038_366_519_66, 12)

    const thresholdA = column([-1, 1, 2, 0, -1, -1, 0, -1, -2, 1, 1, 2, -2, -1, 0, 2, -1, -2, 1, -2, 0, 0, 1, -2, 1, -1, -2, -1, 0, 0])
    const thresholdB = column([-2, 1, 2, 0, 1, 0, 2, -1, -2, 1, 1, 2, -2, 0, 0, 0, -1, -2, -1, -1, -1, 0, -1, -2, 2, -2, -2, -2, 1, -2])
    expect(correlationMatrix([thresholdA, thresholdB])[0][1]).toBeCloseTo(0.697_691_851_583_814_3, 12)
    expect(correlationNetwork([thresholdA, thresholdB], 0.7).pairs).toHaveLength(0)
  })

  it('rejects constant columns at the analysis boundary', () => {
    expect(() => correlationMatrix([[1, 1, 1], [1, 2, 3]])).toThrow(/변이가 있는 지표/)
  })

  it('correlation matrix is symmetric with unit diagonal', () => {
    const c = correlationMatrix(columns)
    expect(c).toHaveLength(indicators.length)
    for (let i = 0; i < c.length; i += 1) {
      expect(c[i][i]).toBeCloseTo(1, 10)
      for (let j = 0; j < c.length; j += 1) expect(c[i][j]).toBeCloseTo(c[j][i], 10)
    }
  })

  it('PCA eigenvalues sum to the indicator count and descend', () => {
    const pca = runPca(columns)
    expect(pca.eigenvalues).toHaveLength(indicators.length)
    const sum = pca.eigenvalues.reduce((s, v) => s + v, 0)
    expect(sum).toBeCloseTo(indicators.length, 4)
    for (let k = 1; k < pca.eigenvalues.length; k += 1) {
      expect(pca.eigenvalues[k - 1]).toBeGreaterThanOrEqual(pca.eigenvalues[k] - 1e-9)
    }
    expect(pca.cumulative[pca.cumulative.length - 1]).toBeCloseTo(1, 6)
    expect(pca.retained).toBeGreaterThanOrEqual(1)
    expect(pca.selected.length).toBeGreaterThan(0)
    // each representative is a distinct indicator with a real loading on its component
    expect(new Set(pca.selected.map((s) => s.index)).size).toBe(pca.selected.length)
    for (const s of pca.selected) expect(Math.abs(s.loading)).toBeCloseTo(Math.abs(pca.loadings[s.index][s.component]), 12)
  })

  it('excludes the declared bulk-density-collinear context indicator from PCA-MDS input', () => {
    expect(mdsIndicators).toHaveLength(21)
    expect(mdsIndicators.some((indicator) => indicator.key === 'porosity')).toBe(false)
    expect(mdsIndicators.some((indicator) => indicator.key === 'bulk_density')).toBe(true)

    const pca = runPca(mdsColumns)
    expect(pca.retained).toBe(6)
    expect(pca.selected.map((selected) => mdsIndicators[selected.index].key)).toEqual([
      'cation_exchange_capacity',
      'water_stable_aggregates',
      'exchangeable_ca',
      'organic_matter',
      'exchangeable_na',
      'available_phosphorus',
    ])
  })

  it('PCA stays finite for extreme finite magnitudes and rejects non-finite inputs', () => {
    const huge = Array.from({ length: 32 }, (_, index) => (index + 1) * 1e304)
    const hugeColumns = [
      huge,
      huge.map((value) => -0.5 * value),
      huge.map((value, index) => value * (1 + (index % 3) * 0.01)),
    ]
    const pca = runPca(hugeColumns)
    const sources = selectedPcaWeightSources(pca)
    expect([
      ...pca.eigenvalues,
      ...pca.varianceRatio,
      ...pca.cumulative,
      ...pca.loadings.flat(),
      ...pca.selected.map((selected) => selected.loading),
      ...sources.commonality,
      ...sources.varianceRatio,
    ].every(Number.isFinite)).toBe(true)
    expect(correlationNetwork(hugeColumns, 0.7).pairs.every((pair) => Number.isFinite(pair.r))).toBe(true)
    expect(() => runPca([[1, 2, Number.POSITIVE_INFINITY], [2, 3, 4]])).toThrow(/유한한 숫자/)
  })

  it('retains exactly the components with eigenvalue > 1 (Kaiser, the default rule)', () => {
    const pca = runPca(columns, {})
    const overOne = pca.eigenvalues.filter((v) => v > 1).length
    expect(pca.retained).toBe(Math.max(1, overOne))
    expect(pca.retentionReason).toBe(`Kaiser λ>1 (${pca.retained}개)`)
    // 경계 바로 아래 성분은 유지하지 않는다
    if (pca.retained < pca.eigenvalues.length) {
      expect(pca.eigenvalues[pca.retained]).toBeLessThanOrEqual(1)
    }
  })

  it('retains an explicit valid number of components for researcher scenarios', () => {
    const manual = runPca(mdsColumns, { retention: 'manual', manualComponents: 3 })
    expect(manual.retained).toBe(3)
    expect(manual.retentionReason).toBe('직접 지정 (3개)')
    expect(manual.selected).toHaveLength(3)
    expect(manual.cumulative[manual.retained - 1]).toBeGreaterThan(0)

    expect(() => runPca(mdsColumns, { retention: 'manual', manualComponents: 0 })).toThrow(/1~21/)
    expect(() => runPca(mdsColumns, { retention: 'manual', manualComponents: 22 })).toThrow(/1~21/)
  })

  it('uses each selected indicator’s represented component for variance-ratio weights', () => {
    const pca = runPca(mdsColumns, { retention: 'manual', manualComponents: 21 })
    const sources = selectedPcaWeightSources(pca)

    expect(sources.varianceRatio).toHaveLength(pca.selected.length)
    expect(pca.selected.some((selected) => selected.component >= 6)).toBe(true)
    pca.selected.forEach((selected, index) => {
      expect(sources.varianceRatio[index]).toBeCloseTo(pca.varianceRatio[selected.component], 12)
    })
  })

  it('Spearman correlation differs from Pearson, and both drive PCA', () => {
    const p = correlationMatrix(columns, 'pearson')
    const s = correlationMatrix(columns, 'spearman')
    let differs = false
    for (let i = 0; i < columns.length && !differs; i += 1) {
      for (let j = i + 1; j < columns.length; j += 1) {
        if (Math.abs(p[i][j] - s[i][j]) > 0.01) {
          differs = true
          break
        }
      }
    }
    expect(differs).toBe(true)
    expect(runPca(columns, { corr: 'spearman' }).eigenvalues).toHaveLength(indicators.length)
  })

  it('selection rules change how many representatives come out', () => {
    const top = runPca(columns, { selection: 'top' })
    const andrews = runPca(columns, { selection: 'andrews' })
    const threshold = runPca(columns, { selection: 'threshold', loadingThreshold: 0.4 })
    expect(andrews.selected.length).toBeGreaterThanOrEqual(top.selected.length)
    expect(threshold.selected.length).toBeGreaterThan(0)
    expect(new Set(threshold.selected.map((s) => s.index)).size).toBe(threshold.selected.length)
  })

  it('detects the near-duplicate bulk_density ~ porosity pair and clusters it', () => {
    const bd = indicators.findIndex((d) => d.key === 'bulk_density')
    const po = indicators.findIndex((d) => d.key === 'porosity')
    const c = correlationMatrix(columns)
    expect(Math.abs(c[bd][po])).toBeGreaterThan(0.99)
    const net = correlationNetwork(columns, 0.9)
    const found = net.pairs.some((p) => (p.i === bd && p.j === po) || (p.i === po && p.j === bd))
    expect(found).toBe(true)
    const cluster = net.clusters.find((c) => c.members.includes(bd) && c.members.includes(po))
    expect(cluster).toBeTruthy()
    expect(cluster!.members).toContain(cluster!.representative)
  })

  it('RMDS runs PCA within each domain and unions the representatives', () => {
    const domains = indicators.map((d) => d.domain)
    const rmds = runRmds(columns, domains)
    const uniqueDomains = new Set(domains)
    expect(rmds.domains).toHaveLength(uniqueDomains.size)
    // every representative stays inside its own domain and maps to a global index
    for (const dom of rmds.domains) {
      for (const s of dom.selected) {
        expect(dom.indices).toContain(s.index)
        expect(indicators[s.index].domain).toBe(dom.domain)
      }
    }
    // combined selection = union of per-domain selections, all distinct indices
    const flat = rmds.domains.flatMap((d) => d.selected.map((s) => s.index))
    expect([...rmds.selected].map((s) => s.index).sort()).toEqual([...flat].sort())
    expect(new Set(rmds.selected.map((s) => s.index)).size).toBe(rmds.selected.length)
    expect(rmds.selected.length).toBeGreaterThan(0)
  })

  it('eigenvector centrality is nonnegative, max-normalized, and ranks a hub above a leaf', () => {
    // star graph: node 0 connected to 1,2,3 → center is most central
    const star = [
      [1, 0.9, 0.9, 0.9],
      [0.9, 1, 0, 0],
      [0.9, 0, 1, 0],
      [0.9, 0, 0, 1],
    ]
    const c = eigenvectorCentrality(star)
    expect(Math.max(...c)).toBeCloseTo(1, 6)
    expect(c.every((v) => v >= 0)).toBe(true)
    expect(c[0]).toBeGreaterThan(c[1])
    expect(c[1]).toBeCloseTo(c[2], 6)
  })

  it('network eigenvector centrality uses only the significant edges, per connected component', () => {
    // 두 덩어리(0-1-2 경로, 3-4)와 고립 지표 5. 완전 |r| 행렬이 아니라 간선만 쓴다.
    const pairs = [
      { i: 0, j: 1, r: 0.8, p: 0.001 }, { i: 1, j: 2, r: -0.6, p: 0.001 }, { i: 3, j: 4, r: 0.5, p: 0.01 },
    ]
    const c = networkEigenvectorCentrality(6, pairs)
    expect(c[1]).toBeCloseTo(1, 9) // 경로의 가운데가 가장 중심
    expect(c[0]).toBeGreaterThan(c[2]) // 더 센 간선(0.8)에 붙은 끝이 0.6 쪽보다 높다
    expect(c[3]).toBeCloseTo(1, 9) // 둘만 있는 덩어리도 각자 최댓값 1
    expect(c[4]).toBeCloseTo(1, 9)
    expect(c[5]).toBe(0) // 간선 없는 지표
    // networkx eigenvector_centrality_numpy(가중 |r|, 자기 고리 1) 값과 같음: 경로 0-1-2
    expect(c[0]).toBeCloseTo(0.8, 6)
    expect(c[2]).toBeCloseTo(0.6, 6)
  })

  it('NA-MDS represents each correlation community by its most central member', () => {
    const na = runNetworkMds(columns, 0.7)
    expect(na.centrality).toHaveLength(indicators.length)
    expect(Math.max(...na.centrality)).toBeCloseTo(1, 6)
    // representatives are distinct and each is the highest-centrality node in its cluster
    for (const cl of na.clusters) {
      for (const m of cl.members) expect(na.centrality[cl.representative]).toBeGreaterThanOrEqual(na.centrality[m])
    }
    expect(new Set(na.selected.map((s) => s.index)).size).toBe(na.selected.length)
    // clustered members that are not representatives never appear in the MDS
    const repSet = new Set(na.selected.map((s) => s.index))
    for (const cl of na.clusters) {
      for (const m of cl.members) if (m !== cl.representative) expect(repSet.has(m)).toBe(false)
    }
    // selection is sorted by centrality (descending)
    for (let i = 1; i < na.selected.length; i += 1) {
      expect(na.selected[i - 1].centrality).toBeGreaterThanOrEqual(na.selected[i].centrality)
    }
  })
})
