import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearMdsHandoff,
  DEFAULT_NA_OPTIONS,
  loadNaOptions,
  loadScreenNaOptions,
  mdsHandoffKey,
  naOptionsKey,
  peekMdsHandoff,
  readAppliedSelectionProvenance,
  saveMdsHandoff,
  saveNaOptions,
  takeMdsHandoff,
  type MdsHandoff,
} from '../observed/mds-selection'

const pcaHandoff: MdsHandoff = {
  schemaVersion: 'mds-handoff-v2',
  method: 'PCA-MDS · 직접 3성분',
  indicators: [{ key: 'ph', name: 'pH' }, { key: 'organic_matter', name: '유기물' }],
  weighting: 'variance_ratio',
  provenance: {
    schemaVersion: 'mds-selection-provenance-v1',
    methodKey: 'pca',
    artifactSha256: 'sha256:fixture',
    sourceSha256: 'sha256:source-fixture',
    inputMode: 'preprocessed',
    preprocessing: [{ key: 'ph', requestedOutlier: 'trim1', outlier: 'winsor1', transform: 'none', substituted: true }],
    pca: {
      corr: 'spearman',
      retention: 'manual',
      manualComponents: 3,
      retainedComponents: 3,
      selection: 'top',
      loadingThreshold: 0.5,
      redundancyR: 0.7,
      selectedComponents: [{ key: 'ph', component: 0 }, { key: 'organic_matter', component: 1 }],
      varianceRatios: [0.5, 0.3, 0.2],
    },
  },
  weightOverrides: {
    commonality: [{ key: 'ph', value: 0.6 }, { key: 'organic_matter', value: 0.4 }],
    variance_ratio: [{ key: 'ph', value: 0.5 }, { key: 'organic_matter', value: 0.3 }],
  },
}

const eoHandoff: MdsHandoff = {
  schemaVersion: 'mds-handoff-v2',
  method: '전문가 지정(EO)',
  indicators: [{ key: 'ec', name: 'EC' }],
  provenance: {
    schemaVersion: 'mds-selection-provenance-v1',
    methodKey: 'eo',
    artifactSha256: 'sha256:fixture',
    sourceSha256: 'sha256:source-fixture',
    inputMode: 'preprocessed',
    preprocessing: [],
  },
}

describe('MDS hand-off', () => {
  beforeEach(() => {
    window.localStorage.clear()
    clearMdsHandoff()
  })
  afterEach(() => vi.restoreAllMocks())

  it('round-trips selection provenance, PCA weight sources, and peek does not consume it', () => {
    expect(saveMdsHandoff(pcaHandoff)).toBe(true)
    const peeked = peekMdsHandoff()
    expect(peeked?.schemaVersion).toBe('mds-handoff-v2')
    expect(peeked?.weighting).toBe('variance_ratio')
    expect(peeked?.provenance.methodKey).toBe('pca')
    expect(peeked?.provenance.methodKey === 'pca' && peeked.provenance.pca.retainedComponents).toBe(3)
    expect(peeked?.weightOverrides?.variance_ratio?.map((item) => item.value)).toEqual([0.5, 0.3])
    expect(peeked?.indicators.map((i) => i.key)).toEqual(['ph', 'organic_matter'])
    expect(peekMdsHandoff()).not.toBeNull()
  })

  it('isolates the v2 hand-off key from an old v1 payload', () => {
    expect(mdsHandoffKey('upland')).toBe('shi.mds.selection.v2')
    window.localStorage.setItem('shi.mds.selection.v1', JSON.stringify({
      method: 'PCA-MDS',
      indicators: [{ key: 'ph', name: 'pH' }],
      weighting: 'variance_ratio',
    }))
    expect(peekMdsHandoff()).toBeNull()
  })

  it('rejects provenance and weighting sources that cannot reproduce the selected scenario', () => {
    const invalidComponent = structuredClone(pcaHandoff)
    if (invalidComponent.provenance.methodKey === 'pca') {
      invalidComponent.provenance.pca.selectedComponents[0].component = 99
    }
    saveMdsHandoff(invalidComponent)
    expect(peekMdsHandoff()).toBeNull()

    const mismatchedIndicators = structuredClone(pcaHandoff)
    mismatchedIndicators.indicators = [{ key: 'ec', name: 'EC' }]
    saveMdsHandoff(mismatchedIndicators)
    expect(peekMdsHandoff()).toBeNull()

    const missingWeights = structuredClone(pcaHandoff)
    delete missingWeights.weightOverrides?.variance_ratio
    saveMdsHandoff(missingWeights)
    expect(peekMdsHandoff()).toBeNull()

    saveMdsHandoff({ ...eoHandoff, weighting: 'variance_ratio' })
    expect(peekMdsHandoff()).toBeNull()
  })

  it('drops an unknown weighting method from a v2 hand-off', () => {
    window.localStorage.setItem(mdsHandoffKey('upland'), JSON.stringify({ ...pcaHandoff, weighting: 'invented' }))
    expect(peekMdsHandoff()?.weighting).toBeUndefined()
  })

  it('take consumes the hand-off exactly once', () => {
    saveMdsHandoff(eoHandoff)
    expect(takeMdsHandoff()?.indicators[0].key).toBe('ec')
    expect(takeMdsHandoff()).toBeNull()
    expect(peekMdsHandoff()).toBeNull()
  })

  it('returns null when nothing is stored', () => {
    expect(peekMdsHandoff()).toBeNull()
    expect(takeMdsHandoff()).toBeNull()
  })

  it('reports storage failure instead of silently navigating without a hand-off', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota') })
    expect(saveMdsHandoff(pcaHandoff)).toBe(false)
  })

  it('carries the new PCA rules, rotation and preprocessing order, and rejects malformed values', () => {
    const extended = structuredClone(pcaHandoff)
    if (extended.provenance.methodKey === 'pca') {
      extended.provenance.pca.retention = 'cumulative'
      extended.provenance.pca.cumulativeTarget = 0.8
      extended.provenance.pca.selection = 'norm'
      extended.provenance.pca.rotation = 'varimax'
      extended.provenance.preprocessing = [{ key: 'ph', requestedOutlier: 'iqr', outlier: 'iqr', transform: 'log', substituted: false, order: 'transform_first' }]
    }
    expect(saveMdsHandoff(extended)).toBe(true)
    const peeked = peekMdsHandoff()
    expect(peeked?.provenance.methodKey === 'pca' && peeked.provenance.pca).toMatchObject({
      retention: 'cumulative', cumulativeTarget: 0.8, selection: 'norm', rotation: 'varimax',
    })
    expect(peeked?.provenance.preprocessing[0].order).toBe('transform_first')

    const missingTarget = structuredClone(extended)
    if (missingTarget.provenance.methodKey === 'pca') delete missingTarget.provenance.pca.cumulativeTarget
    saveMdsHandoff(missingTarget)
    expect(peekMdsHandoff()).toBeNull()

    const badRotation = structuredClone(extended) as unknown as { provenance: { pca: { rotation: string } } }
    badRotation.provenance.pca.rotation = 'promax'
    window.localStorage.setItem(mdsHandoffKey('upland'), JSON.stringify(badRotation))
    expect(peekMdsHandoff()).toBeNull()
  })

  it('records network-centrality and consensus selections under their own keys; old "network" still reads', () => {
    const na: MdsHandoff = {
      ...eoHandoff,
      method: '네트워크 중심성(NA) · 연결 정도 중심성',
      provenance: { ...eoHandoff.provenance, methodKey: 'na', network: { corr: 'spearman', threshold: 0.7, centrality: 'degree', alpha: 0.05 } },
    }
    saveMdsHandoff(na)
    const peekedNa = peekMdsHandoff()
    expect(peekedNa?.provenance.methodKey).toBe('na')
    expect(peekedNa?.provenance.methodKey !== 'pca' && peekedNa?.provenance.network?.centrality).toBe('degree')

    saveMdsHandoff({ ...eoHandoff, provenance: { ...eoHandoff.provenance, methodKey: 'network' } })
    expect(peekMdsHandoff()?.provenance.methodKey).toBe('network')

    const consensusProvenance = { ...eoHandoff.provenance, methodKey: 'consensus' as const, consensus: { minMethods: 2, methods: ['A', 'B', 'C', 'D'] } }
    const consensus: MdsHandoff = { ...eoHandoff, method: '방법 비교 · 2/4 이상', provenance: consensusProvenance }
    saveMdsHandoff(consensus)
    expect(peekMdsHandoff()?.provenance.methodKey).toBe('consensus')

    saveMdsHandoff({ ...consensus, provenance: { ...consensusProvenance, consensus: { minMethods: 5, methods: ['A', 'B'] } } })
    expect(peekMdsHandoff()).toBeNull()
    saveMdsHandoff({ ...consensus, provenance: { ...eoHandoff.provenance, methodKey: 'consensus' } })
    expect(peekMdsHandoff()).toBeNull()

    // 비교한 PCA·NA 설정이 함께 저장·복원된다.
    const withSettings = {
      ...consensusProvenance,
      consensus: {
        minMethods: 2,
        methods: ['PCA-MDS · 병렬분석 95% 5성분', '영역층화(RMDS)', 'NA'],
        pcaOptions: { corr: 'pearson' as const, retention: 'parallel' as const, manualComponents: 6, selection: 'norm' as const, loadingThreshold: 0.5, redundancyR: 0.7, rotation: 'varimax' as const },
        network: { corr: 'pearson' as const, threshold: 0.4, centrality: 'degree' as const, alpha: 0.05 },
      },
    }
    saveMdsHandoff({ ...consensus, provenance: withSettings })
    const peekedConsensus = peekMdsHandoff()
    expect(peekedConsensus?.provenance.methodKey !== 'pca' && peekedConsensus?.provenance.consensus).toMatchObject({
      pcaOptions: { retention: 'parallel', selection: 'norm', rotation: 'varimax' },
      network: { threshold: 0.4, centrality: 'degree' },
    })
    const badPca = structuredClone(withSettings)
    ;(badPca.consensus.pcaOptions as { retention: string }).retention = 'scree'
    saveMdsHandoff({ ...consensus, provenance: badPca })
    expect(peekMdsHandoff()).toBeNull()
  })

  it('network·consensus 칸은 제 방법에만 붙고, 새 na 기록은 설정이 있어야 읽힌다', () => {
    const network = { corr: 'pearson' as const, threshold: 0.7, centrality: 'eigenvector' as const, alpha: 0.05 }
    const eoProvenance = eoHandoff.provenance as Extract<MdsHandoff['provenance'], { methodKey: 'eo' | 'eo_mds' | 'rmds' | 'corrnet' | 'na' | 'network' | 'consensus' }>
    saveMdsHandoff({ ...eoHandoff, provenance: { ...eoProvenance, network } })
    expect(peekMdsHandoff()).toBeNull()
    saveMdsHandoff({ ...eoHandoff, provenance: { ...eoProvenance, methodKey: 'rmds', consensus: { minMethods: 1, methods: ['A', 'B'] } } })
    expect(peekMdsHandoff()).toBeNull()
    saveMdsHandoff({ ...eoHandoff, provenance: { ...eoProvenance, methodKey: 'na' } })
    expect(peekMdsHandoff()).toBeNull()
    // 예전 'network' 기록(설정 없음)은 그대로 읽힌다.
    saveMdsHandoff({ ...eoHandoff, provenance: { ...eoProvenance, methodKey: 'network' } })
    expect(peekMdsHandoff()?.provenance.methodKey).toBe('network')
  })

  it('NA 설정이 저장되지 않은 예전 프로젝트는 적용된 선발 기록의 NA 설정을 이어 쓴다', () => {
    const key = naOptionsKey('upland')
    const consensus = { ...eoHandoff.provenance, methodKey: 'consensus' as const, consensus: { minMethods: 2, methods: [] } }
    // 기본이 0.4로 바뀌기 전에 만든 방법 비교 기록(NA 설정 없음)은 그때 기본 0.7
    expect(loadScreenNaOptions(key, consensus).threshold).toBe(0.7)
    const network = { corr: 'spearman' as const, threshold: 0.55, centrality: 'degree' as const, alpha: 0.05 }
    expect(loadScreenNaOptions(key, { ...consensus, consensus: { ...consensus.consensus, network } }))
      .toEqual({ corr: 'spearman', threshold: 0.55, centrality: 'degree' })
    expect(loadScreenNaOptions(key, { ...eoHandoff.provenance, methodKey: 'na', network })).toEqual({ corr: 'spearman', threshold: 0.55, centrality: 'degree' })
    // 기록이 없거나 다른 방법이면 새 기본 0.4, 저장값이 있으면 저장값
    expect(loadScreenNaOptions(key, null).threshold).toBe(0.4)
    expect(loadScreenNaOptions(key, eoHandoff.provenance).threshold).toBe(0.4)
    saveNaOptions(key, { corr: 'pearson', threshold: 0.3, centrality: 'eigenvector' })
    expect(loadScreenNaOptions(key, consensus).threshold).toBe(0.3)
  })

  it('작업 중 평가체계에서 지금 적용된 선발 기록만 읽는다', () => {
    const key = 'soil.working.test.v3'
    expect(readAppliedSelectionProvenance(key)).toBeNull()
    window.localStorage.setItem(key, JSON.stringify({ schemaVersion: 'working-framework-v2', appliedMds: { provenance: pcaHandoff.provenance } }))
    expect(readAppliedSelectionProvenance(key)?.methodKey).toBe('pca')
    window.localStorage.setItem(key, JSON.stringify({ schemaVersion: 'working-framework-v2', appliedMds: null }))
    expect(readAppliedSelectionProvenance(key)).toBeNull()
    window.localStorage.setItem(key, '{broken')
    expect(readAppliedSelectionProvenance(key)).toBeNull()
  })

  it('NA 설정은 저장·복원되고 잘못된 값은 기본값으로 돌아간다', () => {
    const key = naOptionsKey('upland')
    expect(loadNaOptions(key)).toEqual(DEFAULT_NA_OPTIONS)
    expect(DEFAULT_NA_OPTIONS.threshold).toBe(0.4)
    // 예전에 0.7로 저장한 설정은 그대로 0.7
    saveNaOptions(key, { corr: 'pearson', threshold: 0.7, centrality: 'eigenvector' })
    expect(loadNaOptions(key).threshold).toBe(0.7)
    saveNaOptions(key, { corr: 'spearman', threshold: 0.4, centrality: 'betweenness' })
    expect(loadNaOptions(key)).toEqual({ corr: 'spearman', threshold: 0.4, centrality: 'betweenness' })
    window.localStorage.setItem(key, JSON.stringify({ corr: 'kendall', threshold: 3, centrality: 'pagerank' }))
    expect(loadNaOptions(key)).toEqual(DEFAULT_NA_OPTIONS)
    window.localStorage.setItem(key, '{broken')
    expect(loadNaOptions(key)).toEqual(DEFAULT_NA_OPTIONS)
  })
})
