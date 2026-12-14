// 노드 흐름(2026-10-02 연구자 요청: n8n처럼 통계 절차를 노드로 잇고, 노드에서 설정하면 결과가 바로 나오게).
// 계산은 새로 만들지 않는다 — 1~5단계 화면과 같은 함수(전처리 추천·PCA-MDS·computeShi)와 같은 저장소를 쓴다.
// 그래서 노드에서 바꾼 설정은 단계 화면에도 그대로 보이고, 그 반대도 같다.

import { describe as describeValues, recommendPreprocess, type DistIndicator } from './distribution-stats'
import {
  consensusSelection,
  correlationNetworkSelection,
  EDGE_ALPHA,
  pcaMethodLabel,
  runNetworkMds,
  runPca,
  runRmds,
  selectedPcaWeightSources,
  type CentralityKind,
  DEFAULT_PCA_OPTIONS,
  type PcaOptions,
  type PcaResult,
} from './mds-analysis'
import { loadScreenPcaOptions, pcaOptionsFromProvenance } from './pca-options-storage'
import {
  consensusMinKey,
  corrNetOptionsKey,
  eoSelectionKey,
  LEGACY_NA_OPTIONS,
  loadConsensusMin,
  loadScreenCorrNetOptions,
  loadScreenEoExcluded,
  loadScreenNaOptions,
  loadScreenRmdsOptions,
  naOptionsKey,
  pcaOptionsKey,
  rmdsOptionsKey,
  toConsensusPcaOptions,
  type CorrNetOptions,
  type MdsHandoff,
  type MdsInputMode,
  type MdsSelectionProvenance,
  type NaOptions,
  type PcaSelectionProvenance,
} from './mds-selection'
import { applyPrepToIndicators, setPrepChoice, type PrepMap } from './prep-selection'
import { EO_MDS, eoMethodLabel, presetCoverage, presetMethodLabel } from './indicator-sets'
import { specForBasis, type BasisChoice, type ShiFields, type ShiSettings, type WeightingKey } from './shi-recompute'

/** 점수 기준을 고르는 세 가지 방식(프리셋과 같은 규칙). */
export type BasisMode = 'default' | 'literature' | 'cohort'

export const BASIS_MODE_OPTIONS: { key: BasisMode; label: string }[] = [
  { key: 'default', label: '지표 기본' },
  { key: 'literature', label: '문헌 우선' },
  { key: 'cohort', label: '관측 분포' },
]

function basisFor(mode: BasisMode, indicator: ShiFields['indicators'][number]): BasisChoice {
  if (mode === 'default') return indicator.defaultBasis
  if (mode === 'literature') return indicator.literatureSpec ? 'literature' : 'cohort'
  return 'cohort'
}

/** 지금 설정이 세 방식 중 어디에 해당하는지(지표마다 손으로 바꿨으면 null). 여러 방식과 같으면 앞의 것. */
export function currentBasisMode(data: ShiFields, settings: ShiSettings): BasisMode | null {
  for (const option of BASIS_MODE_OPTIONS) {
    if (data.indicators.every((indicator, index) => settings.basis[index] === basisFor(option.key, indicator))) return option.key
  }
  return null
}

/** 점수 기준만 바꾼다(지표 선택·곡선·가중은 그대로). 기준값은 고른 기준의 기본값으로 돌린다. */
export function withBasisMode(data: ShiFields, settings: ShiSettings, mode: BasisMode): ShiSettings {
  const basis = data.indicators.map((indicator) => basisFor(mode, indicator))
  return { ...settings, basis, specs: data.indicators.map((indicator, index) => specForBasis(indicator, basis[index])) }
}

/** 노드·단계 화면이 고르는 선발 방법(기록의 예전 'network'는 네트워크 중심성 'na'로 읽는다). */
export type SelectionMethod = 'pca' | 'rmds' | 'corrnet' | 'na' | 'consensus' | 'eo' | 'eo_mds'
export type SelectionMode = 'all' | SelectionMethod | 'custom'

export const SELECTION_METHOD_OPTIONS: { key: SelectionMethod; label: string }[] = [
  { key: 'pca', label: 'PCA-MDS' },
  { key: 'rmds', label: '영역층화(RMDS)' },
  { key: 'corrnet', label: '상관 네트워크' },
  { key: 'na', label: '네트워크 중심성(NA)' },
  { key: 'eo_mds', label: 'EO-MDS' },
  { key: 'consensus', label: '방법 비교' },
  { key: 'eo', label: '직접 고르기' },
]

export const CENTRALITY_NAME: Record<CentralityKind, string> = { eigenvector: '고유벡터 중심성', degree: '연결 정도 중심성', betweenness: '매개 중심성' }

export function currentSelectionMode(settings: ShiSettings, appliedMethodKey: string | null): SelectionMode {
  if (appliedMethodKey === 'network') return 'na'
  if (appliedMethodKey && SELECTION_METHOD_OPTIONS.some((option) => option.key === appliedMethodKey)) return appliedMethodKey as SelectionMethod
  return settings.included.every(Boolean) ? 'all' : 'custom'
}

/** 평균 |왜도| — 전처리 노드의 한 줄 결과. */
export function meanAbsSkewness(indicators: DistIndicator[]): number {
  if (indicators.length === 0) return 0
  return indicators.reduce((sum, indicator) => sum + Math.abs(describeValues(indicator.values).skewness), 0) / indicators.length
}

/** 모든 후보 지표에 추천 전처리(정규성 점수가 가장 좋은 이상치 처리 + 변환). 1 분포·전처리의 '추천 전체 적용'과 같다. */
export function recommendedPrep(indicators: DistIndicator[]): PrepMap {
  return indicators.reduce<PrepMap>((map, indicator) => {
    const { outlier, transform, order } = recommendPreprocess(indicator.values)
    return setPrepChoice(map, indicator.key, { outlier, transform, order })
  }, {})
}

export interface DistributionInput {
  indicators: DistIndicator[]
  artifactSha256: string
  sourceSha256: string
}

export interface PcaSelection {
  handoff: MdsHandoff
  picks: { key: string; name: string }[]
  retained: number
  cumulative: number
}

/**
 * PCA 선발 기록 — 2단계 화면과 노드 흐름이 같은 형식으로 남긴다. 예전 기록과 같은 바이트가 되도록
 * 새 칸(누적 목표·회전)은 실제로 쓸 때만 넣는다.
 */
export function pcaProvenance(options: PcaOptions, pca: PcaResult, keys: readonly string[]): PcaSelectionProvenance {
  return {
    corr: options.corr,
    retention: options.retention,
    manualComponents: options.manualComponents,
    retainedComponents: pca.retained,
    selection: options.selection,
    loadingThreshold: options.loadingThreshold,
    redundancyR: options.redundancyR,
    selectedComponents: pca.selected.map((selected) => ({ key: keys[selected.index], component: selected.component })),
    varianceRatios: pca.componentVarianceRatio.slice(0, pca.retained),
    ...(options.retention === 'cumulative' ? { cumulativeTarget: options.cumulativeTarget } : {}),
    ...(pca.rotation === 'varimax' ? { rotation: 'varimax' as const } : {}),
  }
}

/**
 * 2 대표지표 선발의 PCA-MDS와 같은 입력·같은 계산으로 대표지표를 뽑고 3·4단계로 넘길 핸드오프를 만든다.
 * 입력 = MDS 후보 지표(중복 표시 제외) − 전처리 후 상수열, 전처리는 inputMode가 preprocessed일 때만.
 */
export function buildPcaSelection(
  input: DistributionInput,
  prep: PrepMap,
  inputMode: MdsInputMode,
  options: PcaOptions,
  weighting: WeightingKey,
): PcaSelection {
  const prepped = applyPrepToIndicators(input.indicators, prep)
  const usePrep = inputMode === 'preprocessed' && prepped.applied.length > 0
  const effective = usePrep ? prepped.indicators : input.indicators
  const candidates = effective
    .filter((indicator) => indicator.mdsStatus === 'mds_candidate')
    .filter((indicator) => !indicator.values.every((value) => value === indicator.values[0]))
  const pca = runPca(candidates.map((indicator) => indicator.values), options)
  const picks = pca.selected.map((selected) => ({ key: candidates[selected.index].key, name: candidates[selected.index].displayName }))
  const sources = selectedPcaWeightSources(pca)
  const preprocessing: MdsSelectionProvenance['preprocessing'] = usePrep
    ? prepped.applied.map((entry) => ({
        key: entry.key,
        requestedOutlier: prep[entry.key]?.outlier ?? entry.outlier,
        outlier: entry.outlier,
        transform: entry.transform,
        substituted: entry.substituted,
        ...(entry.order === 'transform_first' ? { order: entry.order } : {}),
      }))
    : []
  const handoff: MdsHandoff = {
    schemaVersion: 'mds-handoff-v2',
    method: pcaMethodLabel(options, pca.retained),
    indicators: picks,
    weighting,
    provenance: {
      schemaVersion: 'mds-selection-provenance-v1',
      methodKey: 'pca',
      artifactSha256: input.artifactSha256,
      sourceSha256: input.sourceSha256,
      inputMode: usePrep ? 'preprocessed' : 'raw',
      preprocessing,
      pca: pcaProvenance(options, pca, candidates.map((indicator) => indicator.key)),
    },
    weightOverrides: {
      commonality: pca.selected.map((selected, index) => ({ key: candidates[selected.index].key, value: sources.commonality[index] })),
      variance_ratio: pca.selected.map((selected, index) => ({ key: candidates[selected.index].key, value: sources.varianceRatio[index] })),
    },
  }
  return { handoff, picks, retained: pca.retained, cumulative: pca.cumulative[pca.retained - 1] ?? 0 }
}

/** 모든 선발 방법이 쓰는 설정(2단계 화면·노드 흐름이 같은 저장 키에서 읽는다). */
export interface SelectionSettings {
  pca: PcaOptions
  rmds: PcaOptions
  corrnet: CorrNetOptions
  na: NaOptions
  consensusMin: number
  /** 전문가 지정에서 끈 지표 키. */
  eoExcluded: readonly string[]
  /** 방법 비교에 상관 네트워크를 넣는지(10-06 전 방법 비교 기록은 세 방법 — 다시 선발할 때 그대로 재현). 없으면 넣는다. */
  consensusWithCorrNet?: boolean
}

export interface SelectionInput {
  /** 전처리를 적용한(또는 원값) 전체 지표 — 2단계 화면의 effIndicators. */
  indicators: DistIndicator[]
  inputMode: MdsInputMode
  preprocessing: MdsSelectionProvenance['preprocessing']
  artifactSha256: string
  sourceSha256: string
}

export interface MethodPick {
  /** 입력(후보) 안 위치. */
  index: number
}

export function isConstant(indicator: DistIndicator): boolean {
  return indicator.values.every((value) => value === indicator.values[0])
}

/**
 * 대표지표 후보(자료를 올릴 때·제공 자료에서 중복으로 뺀 지표를 뺀 것) − 상수열. 여섯 방법 모두의 입력(10-06부터 같은 입력 —
 * 예전에는 상관 네트워크·NA·전문가 지정만 뺀 지표까지 봤다).
 */
export function mdsCandidates(indicators: DistIndicator[]): DistIndicator[] {
  return indicators.filter((indicator) => indicator.mdsStatus === 'mds_candidate' && !isConstant(indicator))
}

export function rmdsMethodLabel(): string {
  return '영역층화(RMDS)'
}

export function corrNetMethodLabel(options: CorrNetOptions): string {
  return `상관 네트워크 · |r|≥${options.threshold.toFixed(2)}`
}

export function naMethodLabel(options: NaOptions): string {
  return `네트워크 중심성(NA) · ${CENTRALITY_NAME[options.centrality]}`
}

/** 방법 비교에 넣는 방법별 선발(같은 입력 = 대표지표 후보). 이름은 격자 열 제목. */
export function consensusMethods(
  candidates: DistIndicator[],
  settings: Pick<SelectionSettings, 'pca' | 'rmds' | 'corrnet' | 'na' | 'consensusWithCorrNet'>,
  parallelThresholds?: readonly number[] | null,
): { label: string; keys: Set<string> }[] {
  const columns = candidates.map((indicator) => indicator.values)
  const keysOf = (indices: number[]) => new Set(indices.map((index) => candidates[index].key))
  const pca = runPca(columns, settings.pca, parallelThresholds ? { parallelThresholds } : {})
  const na = runNetworkMds(columns, settings.na.threshold, settings.na.corr, settings.na.centrality)
  return [
    { label: pcaMethodLabel(settings.pca, pca.retained), keys: keysOf(pca.selected.map((selected) => selected.index)) },
    { label: rmdsMethodLabel(), keys: keysOf(runRmds(columns, candidates.map((indicator) => indicator.domain), settings.rmds).selected.map((selected) => selected.index)) },
    ...(settings.consensusWithCorrNet === false ? [] : [
      { label: `상관 네트워크 · |r|≥${settings.corrnet.threshold.toFixed(2)}`, keys: keysOf(correlationNetworkSelection(columns, settings.corrnet.threshold, settings.corrnet.corr).selected) },
    ]),
    { label: `NA · |r|≥${settings.na.threshold.toFixed(2)} · ${CENTRALITY_NAME[settings.na.centrality]}`, keys: keysOf(na.selected.map((selected) => selected.index)) },
  ]
}

/**
 * 고른 방법으로 대표지표를 뽑아 3·4단계로 넘길 핸드오프를 만든다. 2단계 화면의 각 방법 보기와 같은 입력·같은 계산·같은 기록.
 * PCA-MDS는 buildPcaSelection과 같다.
 */
export function buildMethodSelection(
  method: SelectionMethod,
  input: SelectionInput,
  settings: SelectionSettings,
  weighting: WeightingKey,
): MdsHandoff {
  const base = {
    schemaVersion: 'mds-selection-provenance-v1' as const,
    artifactSha256: input.artifactSha256,
    sourceSha256: input.sourceSha256,
    inputMode: input.inputMode,
    preprocessing: input.preprocessing,
  }
  // PCA 아닌 선발에는 PCA 기반 가중(공통성·분산비율)의 근거가 없다 — 균등으로.
  const plainWeighting: WeightingKey = weighting === 'commonality' || weighting === 'variance_ratio' ? 'equal' : weighting
  const pickOf = (pool: DistIndicator[], indices: number[]) => indices.map((index) => ({ key: pool[index].key, name: pool[index].displayName }))
  if (method === 'pca') {
    const candidates = mdsCandidates(input.indicators)
    const pca = runPca(candidates.map((indicator) => indicator.values), settings.pca)
    const sources = selectedPcaWeightSources(pca)
    return {
      schemaVersion: 'mds-handoff-v2',
      method: pcaMethodLabel(settings.pca, pca.retained),
      indicators: pickOf(candidates, pca.selected.map((selected) => selected.index)),
      weighting,
      provenance: { ...base, methodKey: 'pca', pca: pcaProvenance(settings.pca, pca, candidates.map((indicator) => indicator.key)) },
      weightOverrides: {
        commonality: pca.selected.map((selected, index) => ({ key: candidates[selected.index].key, value: sources.commonality[index] })),
        variance_ratio: pca.selected.map((selected, index) => ({ key: candidates[selected.index].key, value: sources.varianceRatio[index] })),
      },
    }
  }
  if (method === 'rmds') {
    const candidates = mdsCandidates(input.indicators)
    const rmds = runRmds(candidates.map((indicator) => indicator.values), candidates.map((indicator) => indicator.domain), settings.rmds)
    return {
      schemaVersion: 'mds-handoff-v2',
      method: rmdsMethodLabel(),
      indicators: pickOf(candidates, rmds.selected.map((selected) => selected.index)),
      weighting: plainWeighting,
      provenance: { ...base, methodKey: 'rmds', rmds: toConsensusPcaOptions(settings.rmds) },
    }
  }
  if (method === 'corrnet') {
    const pool = mdsCandidates(input.indicators)
    const net = correlationNetworkSelection(pool.map((indicator) => indicator.values), settings.corrnet.threshold, settings.corrnet.corr)
    return {
      schemaVersion: 'mds-handoff-v2',
      method: corrNetMethodLabel(settings.corrnet),
      indicators: pickOf(pool, net.selected),
      weighting: plainWeighting,
      provenance: { ...base, methodKey: 'corrnet', correlation: { corr: settings.corrnet.corr, threshold: settings.corrnet.threshold, alpha: EDGE_ALPHA } },
    }
  }
  if (method === 'na') {
    const pool = mdsCandidates(input.indicators)
    const na = runNetworkMds(pool.map((indicator) => indicator.values), settings.na.threshold, settings.na.corr, settings.na.centrality)
    return {
      schemaVersion: 'mds-handoff-v2',
      method: naMethodLabel(settings.na),
      indicators: pickOf(pool, na.selected.map((selected) => selected.index)),
      weighting: plainWeighting,
      provenance: { ...base, methodKey: 'na', network: { corr: settings.na.corr, threshold: settings.na.threshold, centrality: settings.na.centrality, alpha: EDGE_ALPHA } },
    }
  }
  if (method === 'eo_mds') {
    // 정해 둔 세트 — 자료에 있는 지표만 고른다. 가중은 지금 설정을 따른다(다른 선발과 같음).
    const pool = mdsCandidates(input.indicators)
    const { present } = presetCoverage(EO_MDS, pool.map((indicator) => indicator.key))
    const wanted = new Set(present)
    return {
      schemaVersion: 'mds-handoff-v2',
      method: presetMethodLabel(EO_MDS),
      indicators: pickOf(pool, pool.map((_, index) => index).filter((index) => wanted.has(pool[index].key))),
      weighting: plainWeighting,
      provenance: { ...base, methodKey: 'eo_mds' },
    }
  }
  if (method === 'eo') {
    const pool = mdsCandidates(input.indicators)
    const excluded = new Set(settings.eoExcluded)
    const picked = pool.map((_, index) => index).filter((index) => !excluded.has(pool[index].key))
    return {
      schemaVersion: 'mds-handoff-v2',
      method: eoMethodLabel(picked.map((index) => pool[index].key), pool.map((indicator) => indicator.key)),
      indicators: pickOf(pool, picked),
      weighting: plainWeighting,
      provenance: { ...base, methodKey: 'eo', expert: { excluded: pool.filter((indicator) => excluded.has(indicator.key)).map((indicator) => indicator.key) } },
    }
  }
  // 방법 비교
  const candidates = mdsCandidates(input.indicators)
  const methods = consensusMethods(candidates, settings)
  const minMethods = Math.min(Math.max(1, settings.consensusMin), methods.length)
  const consensus = consensusSelection(candidates.map((indicator) => indicator.key), methods, minMethods)
  const byKey = new Map(candidates.map((indicator) => [indicator.key, indicator]))
  return {
    schemaVersion: 'mds-handoff-v2',
    method: `방법 비교 · ${minMethods}/${methods.length} 이상`,
    indicators: consensus.selected.map((key) => ({ key, name: byKey.get(key)!.displayName })),
    weighting: plainWeighting,
    provenance: {
      ...base,
      methodKey: 'consensus',
      consensus: {
        minMethods,
        methods: methods.map((entry) => entry.label),
        pcaOptions: toConsensusPcaOptions(settings.pca),
        network: { corr: settings.na.corr, threshold: settings.na.threshold, centrality: settings.na.centrality, alpha: EDGE_ALPHA },
        rmdsOptions: toConsensusPcaOptions(settings.rmds),
        ...(settings.consensusWithCorrNet === false ? {} : { correlation: { corr: settings.corrnet.corr, threshold: settings.corrnet.threshold, alpha: EDGE_ALPHA } }),
      },
    },
  }
}



/** 1단계 전처리 상태로 2단계 입력(전처리 적용 지표 + 기록용 전처리 목록)을 만든다 — 2단계 화면과 같은 규칙. */
export function selectionInputFrom(input: DistributionInput, prep: PrepMap, inputMode: MdsInputMode): SelectionInput {
  const prepped = applyPrepToIndicators(input.indicators, prep)
  const usePrep = inputMode === 'preprocessed' && prepped.applied.length > 0
  return {
    indicators: usePrep ? prepped.indicators : input.indicators,
    inputMode: usePrep ? 'preprocessed' : 'raw',
    preprocessing: usePrep
      ? prepped.applied.map((entry) => ({
          key: entry.key,
          requestedOutlier: prep[entry.key]?.outlier ?? entry.outlier,
          outlier: entry.outlier,
          transform: entry.transform,
          substituted: entry.substituted,
          ...(entry.order === 'transform_first' ? { order: entry.order } : {}),
        }))
      : [],
    artifactSha256: input.artifactSha256,
    sourceSha256: input.sourceSha256,
  }
}

/** 저장된 선발 설정 전부(2단계 화면과 같은 키·같은 기본값 규칙). */
export function loadSelectionSettings(scope: string, applied: MdsSelectionProvenance | null, candidateCount: number): SelectionSettings {
  return {
    pca: loadScreenPcaOptions(pcaOptionsKey(scope), Math.max(1, candidateCount || 30), DEFAULT_PCA_OPTIONS.manualComponents, applied),
    rmds: loadScreenRmdsOptions(rmdsOptionsKey(scope), applied, DEFAULT_PCA_OPTIONS),
    corrnet: loadScreenCorrNetOptions(corrNetOptionsKey(scope), applied),
    na: loadScreenNaOptions(naOptionsKey(scope), applied),
    consensusMin: loadConsensusMin(consensusMinKey(scope), applied),
    eoExcluded: loadScreenEoExcluded(eoSelectionKey(scope), applied),
  }
}

/**
 * 적용된 선발 기록의 설정을 꺼낸다(빠진 칸은 그 기록을 만들 때의 기본, 나머지는 fallback).
 * '전처리가 바뀌어 다시 선발'은 같은 방법·같은 설정에 지금 전처리만 바꿔 돌린다.
 */
export function settingsFromProvenance(provenance: MdsSelectionProvenance, fallback: SelectionSettings): SelectionSettings {
  if (provenance.methodKey === 'pca') return { ...fallback, pca: pcaOptionsFromProvenance(provenance) ?? fallback.pca }
  if (provenance.methodKey === 'rmds') {
    const rmds = provenance.rmds
    return { ...fallback, rmds: rmds ? { ...DEFAULT_PCA_OPTIONS, ...rmds, cumulativeTarget: rmds.cumulativeTarget ?? DEFAULT_PCA_OPTIONS.cumulativeTarget } : DEFAULT_PCA_OPTIONS }
  }
  if (provenance.methodKey === 'corrnet' && provenance.correlation) {
    return { ...fallback, corrnet: { corr: provenance.correlation.corr, threshold: provenance.correlation.threshold } }
  }
  if (provenance.methodKey === 'na' || provenance.methodKey === 'network') {
    const network = provenance.network
    return { ...fallback, na: network ? { corr: network.corr, threshold: network.threshold, centrality: network.centrality } : LEGACY_NA_OPTIONS }
  }
  if (provenance.methodKey === 'eo') return { ...fallback, eoExcluded: provenance.expert?.excluded ?? fallback.eoExcluded }
  if (provenance.methodKey === 'consensus' && provenance.consensus) {
    const c = provenance.consensus
    const pcaOf = (value: typeof c.pcaOptions): PcaOptions => (value
      ? { ...DEFAULT_PCA_OPTIONS, ...value, cumulativeTarget: value.cumulativeTarget ?? DEFAULT_PCA_OPTIONS.cumulativeTarget }
      : DEFAULT_PCA_OPTIONS)
    return {
      ...fallback,
      pca: pcaOf(c.pcaOptions),
      rmds: pcaOf(c.rmdsOptions),
      na: c.network ? { corr: c.network.corr, threshold: c.network.threshold, centrality: c.network.centrality } : LEGACY_NA_OPTIONS,
      corrnet: c.correlation ? { corr: c.correlation.corr, threshold: c.correlation.threshold } : fallback.corrnet,
      consensusMin: c.minMethods,
      // 10-06 전 기록(상관 네트워크 설정 없음)은 그때처럼 세 방법으로 다시 만든다.
      consensusWithCorrNet: c.correlation !== undefined,
    }
  }
  return fallback
}

/** 기록의 방법 키를 노드·단계 화면의 방법으로(예전 'network'는 네트워크 중심성). */
export function selectionMethodOf(provenance: MdsSelectionProvenance): SelectionMethod {
  return provenance.methodKey === 'network' ? 'na' : provenance.methodKey
}

import type { DatasetAssessment } from './dataset-assessment'

/** 6단계와 같은 평가 결과를 노드의 작은 요약으로 표시한다. */
export function assessmentNodeSummary(assessment: DatasetAssessment): string {
  const lowest = assessment.regions[assessment.regions.length - 1]
  const ci = assessment.overallCi
  return `권역 ${assessment.regions.length}개 · SHI 평균 ${assessment.result.overall.mean.toFixed(1)} (95% CI ${ci.lo.toFixed(1)}–${ci.hi.toFixed(1)})${lowest ? ` · 가장 낮은 권역 ${lowest.region} ${lowest.mean.toFixed(1)}` : ''}`
}
