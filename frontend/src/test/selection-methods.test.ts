import { afterEach, describe, expect, it } from 'vitest'
import distFieldsArtifact from '../../public/distribution-fields-v0.1.json'
import { normalizeDistribution } from '../observed/distribution-stats'
import {
  consensusSelection,
  correlationNetwork,
  correlationNetworkSelection,
  DEFAULT_PCA_OPTIONS,
  runNetworkMds,
  runPca,
  runRmds,
} from '../observed/mds-analysis'
import {
  corrNetOptionsKey,
  DEFAULT_CORRNET_OPTIONS,
  DEFAULT_NA_OPTIONS,
  eoSelectionKey,
  loadScreenCorrNetOptions,
  loadScreenEoExcluded,
  loadScreenRmdsOptions,
  parseMdsSelectionProvenance,
  rmdsOptionsKey,
  saveEoExcluded,
  saveRmdsOptions,
  selectionPrepIsStale,
  type MdsSelectionProvenance,
} from '../observed/mds-selection'
import {
  buildMethodSelection,
  buildPcaSelection,
  consensusMethods,
  currentSelectionMode,
  mdsCandidates,
  selectionInputFrom,
  settingsFromProvenance,
  type SelectionSettings,
} from '../observed/node-flow'

const indicators = normalizeDistribution(distFieldsArtifact)
const distribution = { indicators, artifactSha256: 'a'.repeat(64), sourceSha256: 'b'.repeat(64) }
const settings: SelectionSettings = {
  pca: DEFAULT_PCA_OPTIONS,
  rmds: DEFAULT_PCA_OPTIONS,
  corrnet: DEFAULT_CORRNET_OPTIONS,
  na: DEFAULT_NA_OPTIONS,
  consensusMin: 2,
  eoExcluded: [],
}
const rawInput = selectionInputFrom(distribution, {}, 'raw')

afterEach(() => window.localStorage.clear())

describe('상관 네트워크 선발', () => {
  it('묶음마다 대표 하나 + 이어지지 않은 지표를 남긴다', () => {
    const columns = mdsCandidates(indicators).map((indicator) => indicator.values)
    const net = correlationNetwork(columns, 0.4)
    const sel = correlationNetworkSelection(columns, 0.4)
    const inCluster = new Set(net.clusters.flatMap((cluster) => cluster.members))
    expect(sel.selected).toHaveLength(net.clusters.length + columns.length - inCluster.size)
    for (const cluster of net.clusters) {
      expect(cluster.members.filter((member) => sel.selected.includes(member))).toEqual([cluster.representative])
    }
    // 실제 밭 자료(대표지표 후보 21개): |r|≥0.4 → 묶음 4개·13개, 0.7 → 20개
    expect(net.clusters).toHaveLength(4)
    expect(sel.selected).toHaveLength(13)
    expect(correlationNetworkSelection(columns, 0.7).selected).toHaveLength(20)
  })

  it('대표 자격을 주면 자격 있는 멤버 중에서 고른다', () => {
    const x = Array.from({ length: 50 }, (_, i) => i + (i % 3))
    const y = x.map((v, i) => v * 2 + (i % 2))
    const plain = correlationNetworkSelection([x, y], 0.9)
    expect(plain.selected).toEqual([0])
    expect(correlationNetworkSelection([x, y], 0.9, 'pearson', [false, true]).selected).toEqual([1])
  })

  it('단계 화면 계산과 같은 지표·같은 기록으로 넘긴다', () => {
    const handoff = buildMethodSelection('corrnet', rawInput, settings, 'commonality')
    const pool = mdsCandidates(indicators)
    const direct = correlationNetworkSelection(pool.map((indicator) => indicator.values), 0.4, 'pearson').selected.map((index) => pool[index].key)
    expect(handoff.indicators.map((pick) => pick.key)).toEqual(direct)
    expect(handoff.indicators.map((pick) => pick.key)).not.toContain('porosity')
    expect(handoff.provenance).toMatchObject({ methodKey: 'corrnet', correlation: { corr: 'pearson', threshold: 0.4, alpha: 0.05 } })
    // PCA가 아닌 선발에는 PCA 가중 근거가 없어 균등으로
    expect(handoff.weighting).toBe('equal')
    expect(handoff.weightOverrides).toBeUndefined()
  })

  it('여섯 방법 모두 같은 입력 — 업로드·제공 자료에서 뺀 지표(공극률)는 어느 방법에도 없다', () => {
    for (const method of ['pca', 'rmds', 'corrnet', 'na', 'eo', 'consensus'] as const) {
      expect(buildMethodSelection(method, rawInput, settings, 'equal').indicators.map((pick) => pick.key)).not.toContain('porosity')
    }
    expect(buildMethodSelection('eo', rawInput, settings, 'equal').indicators).toHaveLength(21)
  })
})

describe('노드 흐름 = 단계 화면 계산(방법마다)', () => {
  it('PCA-MDS는 예전 buildPcaSelection과 같은 핸드오프', () => {
    const before = buildPcaSelection(distribution, {}, 'raw', DEFAULT_PCA_OPTIONS, 'equal').handoff
    expect(buildMethodSelection('pca', rawInput, settings, 'equal')).toEqual(before)
  })

  it('영역층화·NA·전문가 지정·방법 비교', () => {
    const candidates = mdsCandidates(indicators)
    const pool = mdsCandidates(indicators)
    const rmds = buildMethodSelection('rmds', rawInput, settings, 'equal')
    expect(rmds.indicators.map((pick) => pick.key)).toEqual(
      runRmds(candidates.map((indicator) => indicator.values), candidates.map((indicator) => indicator.domain), DEFAULT_PCA_OPTIONS).selected.map((s) => candidates[s.index].key),
    )
    expect(rmds.provenance).toMatchObject({ methodKey: 'rmds', rmds: { retention: 'kaiser', selection: 'top', rotation: 'none' } })

    const na = buildMethodSelection('na', rawInput, settings, 'equal')
    expect(na.indicators.map((pick) => pick.key)).toEqual(
      runNetworkMds(pool.map((indicator) => indicator.values), 0.4, 'pearson', 'eigenvector').selected.map((s) => pool[s.index].key),
    )

    const eo = buildMethodSelection('eo', rawInput, { ...settings, eoExcluded: ['ph', 'nope'] }, 'equal')
    expect(eo.indicators.map((pick) => pick.key)).not.toContain('ph')
    expect(eo.indicators).toHaveLength(pool.length - 1)
    expect(eo.provenance).toMatchObject({ methodKey: 'eo', expert: { excluded: ['ph'] } })

    const consensus = buildMethodSelection('consensus', rawInput, settings, 'equal')
    const methods = consensusMethods(candidates, settings)
    expect(methods).toHaveLength(4)
    expect(methods[2].label).toBe('상관 네트워크 · |r|≥0.40')
    expect(consensus.indicators.map((pick) => pick.key)).toEqual(consensusSelection(candidates.map((indicator) => indicator.key), methods, 2).selected)
    expect(consensus.method).toBe('방법 비교 · 2/4 이상')
    // PCA 결과는 방법 비교 안에서도 같은 함수
    const pca = runPca(candidates.map((indicator) => indicator.values), DEFAULT_PCA_OPTIONS)
    expect([...methods[0].keys].sort()).toEqual(pca.selected.map((s) => candidates[s.index].key).sort())
    for (const handoff of [rmds, na, eo, consensus]) {
      expect(parseMdsSelectionProvenance(handoff.provenance)).toEqual(handoff.provenance)
    }
  })

  it('10-06 전 세 방법 방법 비교 기록은 다시 선발해도 세 방법', () => {
    const now = buildMethodSelection('consensus', rawInput, { ...settings, consensusMin: 3 }, 'equal')
    const legacy = structuredClone(now.provenance) as MdsSelectionProvenance
    if (legacy.methodKey === 'pca' || !legacy.consensus) throw new Error('consensus record expected')
    delete legacy.consensus.correlation
    delete legacy.consensus.rmdsOptions
    legacy.consensus.methods = legacy.consensus.methods.filter((label: string) => !label.startsWith('상관 네트워크'))
    const restored = settingsFromProvenance(legacy, settings)
    const again = buildMethodSelection('consensus', rawInput, restored, 'equal')
    expect(again.method).toBe('방법 비교 · 3/3 이상')
    expect(again.provenance.methodKey === 'consensus' && again.provenance.consensus?.correlation).toBeUndefined()
  })

  it('영역층화 직접 지정 성분 수는 영역 지표 수로 자른다', () => {
    const rmds = buildMethodSelection('rmds', rawInput, { ...settings, rmds: { ...DEFAULT_PCA_OPTIONS, retention: 'manual', manualComponents: 6 } }, 'equal')
    expect(rmds.indicators.length).toBeGreaterThan(0)
  })

  it('기록의 설정으로 같은 결과를 다시 만든다(다시 선발 = 같은 방법·같은 설정)', () => {
    const custom: SelectionSettings = {
      ...settings,
      rmds: { ...DEFAULT_PCA_OPTIONS, corr: 'spearman', selection: 'andrews' },
      corrnet: { corr: 'spearman', threshold: 0.5 },
      na: { corr: 'pearson', threshold: 0.45, centrality: 'degree' },
      consensusMin: 3,
    }
    for (const method of ['rmds', 'corrnet', 'na', 'consensus'] as const) {
      const first = buildMethodSelection(method, rawInput, custom, 'equal')
      const restored = settingsFromProvenance(first.provenance, settings)
      expect(buildMethodSelection(method, rawInput, restored, 'equal')).toEqual(first)
    }
  })

  it('방법 키를 노드의 방법으로 읽는다(예전 network는 NA)', () => {
    const all = { included: [true, true] } as never
    expect(currentSelectionMode(all, 'network')).toBe('na')
    expect(currentSelectionMode(all, 'corrnet')).toBe('corrnet')
    expect(currentSelectionMode(all, 'eo')).toBe('eo')
    expect(currentSelectionMode(all, null)).toBe('all')
  })
})

describe('설정 저장·기록 하위호환', () => {
  const base: MdsSelectionProvenance = {
    schemaVersion: 'mds-selection-provenance-v1', methodKey: 'rmds', artifactSha256: 'x', sourceSha256: 'y', inputMode: 'raw', preprocessing: [],
  }

  it('예전 rmds·eo 기록(설정 없음)은 그대로 읽히고, 새 칸은 제 방법에만 붙는다', () => {
    expect(parseMdsSelectionProvenance(base)).toEqual(base)
    expect(parseMdsSelectionProvenance({ ...base, methodKey: 'eo' })).toEqual({ ...base, methodKey: 'eo' })
    expect(parseMdsSelectionProvenance({ ...base, methodKey: 'na', rmds: { ...DEFAULT_PCA_OPTIONS } })).toBeNull()
    expect(parseMdsSelectionProvenance({ ...base, methodKey: 'rmds', expert: { excluded: [] } })).toBeNull()
    expect(parseMdsSelectionProvenance({ ...base, methodKey: 'corrnet' })).toBeNull()
    expect(parseMdsSelectionProvenance({ ...base, methodKey: 'corrnet', correlation: { corr: 'pearson', threshold: 0.4, alpha: 0.05 } })?.methodKey).toBe('corrnet')
    // 예전 영역층화 기록은 그때 기본(함수 기본 = Kaiser)으로 다시 만든다
    expect(settingsFromProvenance(base, { ...settings, rmds: { ...DEFAULT_PCA_OPTIONS, retention: 'parallel' } }).rmds.retention).toBe('kaiser')
  })

  it('저장값 → 적용 기록 → 기본 순서로 화면 설정을 정한다', () => {
    expect(loadScreenCorrNetOptions(corrNetOptionsKey('t'), null)).toEqual(DEFAULT_CORRNET_OPTIONS)
    const applied = { ...base, methodKey: 'corrnet' as const, correlation: { corr: 'spearman' as const, threshold: 0.55, alpha: 0.05 } }
    expect(loadScreenCorrNetOptions(corrNetOptionsKey('t'), applied)).toEqual({ corr: 'spearman', threshold: 0.55 })
    window.localStorage.setItem(corrNetOptionsKey('t'), JSON.stringify({ corr: 'pearson', threshold: 0.6 }))
    expect(loadScreenCorrNetOptions(corrNetOptionsKey('t'), applied)).toEqual({ corr: 'pearson', threshold: 0.6 })

    saveRmdsOptions(rmdsOptionsKey('t'), { ...DEFAULT_PCA_OPTIONS, selection: 'norm' })
    expect(loadScreenRmdsOptions(rmdsOptionsKey('t'), null, DEFAULT_PCA_OPTIONS).selection).toBe('norm')

    expect(loadScreenEoExcluded(eoSelectionKey('t'), { ...base, methodKey: 'eo', expert: { excluded: ['ec'] } })).toEqual(['ec'])
    saveEoExcluded(eoSelectionKey('t'), ['ph'])
    expect(loadScreenEoExcluded(eoSelectionKey('t'), null)).toEqual(['ph'])
  })
})

describe('선발 뒤 전처리 바뀜(B)', () => {
  const recorded: MdsSelectionProvenance = {
    schemaVersion: 'mds-selection-provenance-v1', methodKey: 'na', artifactSha256: 'x', sourceSha256: 'y', inputMode: 'preprocessed',
    preprocessing: [{ key: 'ph', requestedOutlier: 'trim1', outlier: 'winsor1', transform: 'log', substituted: true }],
    network: { corr: 'pearson', threshold: 0.4, centrality: 'eigenvector', alpha: 0.05 },
  }

  it('같으면 false, 원값↔전처리·지표별 방법이 다르면 true', () => {
    expect(selectionPrepIsStale(recorded, { ph: { outlier: 'trim1', transform: 'log' } }, 'preprocessed')).toBe(false)
    expect(selectionPrepIsStale(recorded, { ph: { outlier: 'trim1', transform: 'log' } }, 'raw')).toBe(true)
    expect(selectionPrepIsStale(recorded, { ph: { outlier: 'trim1', transform: 'sqrt' } }, 'preprocessed')).toBe(true)
    expect(selectionPrepIsStale(recorded, { ph: { outlier: 'trim1', transform: 'log' }, ec: { outlier: 'winsor5', transform: 'none' } }, 'preprocessed')).toBe(true)
    // 원값으로 고른 선발: 전처리를 저장만 하고 원값으로 보면 그대로, 전처리를 쓰면 바뀜
    const raw = { ...recorded, inputMode: 'raw' as const, preprocessing: [] }
    expect(selectionPrepIsStale(raw, {}, 'preprocessed')).toBe(false)
    expect(selectionPrepIsStale(raw, { ph: { outlier: 'none', transform: 'log' } }, 'raw')).toBe(false)
    expect(selectionPrepIsStale(raw, { ph: { outlier: 'none', transform: 'log' } }, 'preprocessed')).toBe(true)
    // 지금 자료에 없는 저장 키(다른 자료에서 남은 전처리)는 비교에서 뺀다
    expect(selectionPrepIsStale(raw, { ghost: { outlier: 'winsor5', transform: 'none' } }, 'preprocessed', new Set(['ph']))).toBe(false)
    expect(selectionPrepIsStale(recorded, { ph: { outlier: 'trim1', transform: 'log' }, ghost: { outlier: 'winsor5', transform: 'none' } }, 'preprocessed', new Set(['ph']))).toBe(false)
    // 전문가 지정은 값으로 고르지 않는다
    expect(selectionPrepIsStale({ ...raw, methodKey: 'eo', network: undefined }, { ph: { outlier: 'none', transform: 'log' } }, 'preprocessed')).toBe(false)
  })
})
