// One-time hand-off of an MDS (Minimum Data Set) selection from the MDS selection page to the
// SHI tool. Version 2 carries the full selection provenance and the PCA-derived weight sources
// needed to reproduce the chosen scenario in scoring, weighting, validation, and saved frameworks.

import {
  CENTRALITY_KINDS,
  type PcaOptions,
  RETENTION_RULES,
  ROTATION_RULES,
  SELECTION_RULES,
  type CentralityKind,
  type CorrMethod,
  type RetentionRule,
  type RotationRule,
  type SelectionRule,
} from './mds-analysis'
import {
  OUTLIER_METHODS,
  PREP_ORDERS,
  TRANSFORM_METHODS,
  type OutlierMethod,
  type PrepOrder,
  type TransformMethod,
} from './distribution-stats'
import type { WeightingKey } from './shi-recompute'

// 'network'는 예전 기록(네트워크 중심성 보기가 'network'로 저장했다)을 읽기 위해 남긴다. 새 기록은 'na'.
// 'corrnet'은 상관 네트워크(연결된 묶음마다 대표 하나) 선발 — 10-06부터.
export type MdsMethodKey = 'pca' | 'rmds' | 'corrnet' | 'network' | 'na' | 'eo' | 'eo_mds' | 'consensus'
export type MdsInputMode = 'preprocessed' | 'raw'

export interface MdsHandoffIndicator {
  key: string
  name: string
}

export interface MdsWeightItem {
  key: string
  value: number
}

export interface MdsWeightOverrides {
  commonality?: MdsWeightItem[]
  variance_ratio?: MdsWeightItem[]
}

export interface PcaSelectionProvenance {
  corr: CorrMethod
  retention: RetentionRule
  manualComponents: number
  retainedComponents: number
  selection: SelectionRule
  loadingThreshold: number
  redundancyR: number
  selectedComponents: { key: string; component: number }[]
  varianceRatios: number[]
  /** 누적 설명분산 목표(retention이 'cumulative'일 때). 예전 기록에는 없다. */
  cumulativeTarget?: number
  /** 회전. 없으면 'none'(예전 기록). varimax면 component는 회전축(RC) 번호, varianceRatios는 회전축 설명분산. */
  rotation?: RotationRule
}

export interface MdsPreprocessingStep {
  key: string
  requestedOutlier: OutlierMethod
  outlier: OutlierMethod
  transform: TransformMethod
  substituted: boolean
  /** 단계 순서. 없으면 '이상치 → 변환'(예전 기록). */
  order?: PrepOrder
}

export type MdsSelectionProvenance =
  | {
      schemaVersion: 'mds-selection-provenance-v1'
      methodKey: 'pca'
      artifactSha256: string
      sourceSha256: string
      inputMode: MdsInputMode
      preprocessing: MdsPreprocessingStep[]
      pca: PcaSelectionProvenance
    }
  | {
      schemaVersion: 'mds-selection-provenance-v1'
      methodKey: Exclude<MdsMethodKey, 'pca'>
      artifactSha256: string
      sourceSha256: string
      inputMode: MdsInputMode
      preprocessing: MdsPreprocessingStep[]
      /** 네트워크 중심성(na) 설정 — 상관·|r| 임계·중심성 종류. 예전 기록에는 없다. */
      network?: NetworkSelectionProvenance
      /** 방법 비교(consensus) — 몇 개 이상 방법이 고른 지표인지와 비교한 방법 이름. */
      consensus?: ConsensusSelectionProvenance
      /** 영역층화(rmds) 설정. 10-06 전 기록에는 없다(그때는 늘 함수 기본 설정). */
      rmds?: ConsensusPcaOptions
      /** 상관 네트워크(corrnet) 설정 — 상관·|r| 임계·α. */
      correlation?: CorrelationSelectionProvenance
      /** 전문가 지정(eo)에서 끈 지표. 10-06 전 기록에는 없다. */
      expert?: ExpertSelectionProvenance
    }

export interface NetworkSelectionProvenance {
  corr: CorrMethod
  threshold: number
  centrality: CentralityKind
  alpha: number
}

export interface CorrelationSelectionProvenance {
  corr: CorrMethod
  threshold: number
  alpha: number
}

export interface ExpertSelectionProvenance {
  /** 후보 중 끈 지표 키(나머지가 선발). */
  excluded: string[]
}

/** 방법 비교에 쓴 PCA 설정 — 다시 불러올 때 PCA 탭 설정으로 복원한다. */
export interface ConsensusPcaOptions {
  corr: CorrMethod
  retention: RetentionRule
  manualComponents: number
  selection: SelectionRule
  loadingThreshold: number
  redundancyR: number
  cumulativeTarget?: number
  rotation: RotationRule
}

export interface ConsensusSelectionProvenance {
  minMethods: number
  methods: string[]
  /** 비교한 PCA·NA 설정. 처음 나온 기록에는 없을 수 있다. */
  pcaOptions?: ConsensusPcaOptions
  network?: NetworkSelectionProvenance
  /** 비교한 영역층화·상관 네트워크 설정(10-06부터 넷을 비교). */
  rmdsOptions?: ConsensusPcaOptions
  correlation?: CorrelationSelectionProvenance
}

export interface MdsHandoff {
  schemaVersion: 'mds-handoff-v2'
  method: string // e.g. 'PCA-MDS · 직접 3성분', '영역층화(RMDS)'
  indicators: MdsHandoffIndicator[]
  weighting?: WeightingKey
  provenance: MdsSelectionProvenance
  weightOverrides?: MdsWeightOverrides
}

export interface AppliedMdsSelection {
  method: string
  matched: number
  dropped: string[]
  weighting?: WeightingKey
  provenance: MdsSelectionProvenance
}

const STORAGE_KEY = 'shi.mds.selection.v2'
const WEIGHTING_KEYS = new Set<WeightingKey>(['equal', 'domain_balanced', 'commonality', 'variance_ratio', 'repca', 'entropy', 'critic'])
const METHOD_KEYS = new Set<MdsMethodKey>(['pca', 'rmds', 'corrnet', 'network', 'na', 'eo', 'eo_mds', 'consensus'])

export function mdsHandoffKey(system: string): string {
  return system === 'upland' ? STORAGE_KEY : `shi.mds.selection.${system}.v2`
}

export function pcaOptionsKey(system: string): string {
  return `soil.mds.pca-options.${system}.v1`
}

export function mdsMethodKey(system: string): string {
  return `soil.mds.method.${system}.v1`
}

export function mdsInputModeKey(system: string): string {
  return `soil.mds.input-mode.${system}.v1`
}

/** 2단계 입력 방식(1단계 전처리 적용 여부). 저장값이 없으면 전처리 적용. */
export function loadInputMode(system: string): MdsInputMode {
  try {
    return globalThis.localStorage?.getItem(mdsInputModeKey(system)) === 'raw' ? 'raw' : 'preprocessed'
  } catch {
    return 'preprocessed'
  }
}

/** 네트워크 중심성(NA) 설정 — NA 보기와 방법 비교가 같은 값을 쓴다. */
export function naOptionsKey(system: string): string {
  return `soil.mds.na-options.${system}.v1`
}

export interface NaOptions {
  corr: CorrMethod
  threshold: number
  centrality: CentralityKind
}

// 기본 |r| 0.4 — 이 밭 자료는 지표 간 |r| 중앙값이 0.13이라 0.7에서는 간선이 거의 없어(21개 중 20개 남음) 선발이 되지 않는다.
// 0.4에서 모듈 4개·선발 13개(모듈성 Q 0.63). 저장된 설정은 그대로 읽는다.
export const DEFAULT_NA_OPTIONS: NaOptions = { corr: 'pearson', threshold: 0.4, centrality: 'eigenvector' }

export function loadNaOptions(storageKey: string): NaOptions {
  try {
    const raw = globalThis.localStorage?.getItem(storageKey)
    if (!raw) return DEFAULT_NA_OPTIONS
    const parsed = JSON.parse(raw) as Partial<Record<keyof NaOptions, unknown>>
    const threshold = Number(parsed.threshold)
    return {
      corr: parsed.corr === 'spearman' ? 'spearman' : 'pearson',
      threshold: Number.isFinite(threshold) && threshold >= 0.1 && threshold <= 0.99 ? threshold : DEFAULT_NA_OPTIONS.threshold,
      centrality: CENTRALITY_KINDS.includes(parsed.centrality as CentralityKind) ? parsed.centrality as CentralityKind : 'eigenvector',
    }
  } catch {
    return DEFAULT_NA_OPTIONS
  }
}

export function saveNaOptions(storageKey: string, options: NaOptions): void {
  try {
    globalThis.localStorage?.setItem(storageKey, JSON.stringify(options))
  } catch {
    // 저장 실패는 분석을 막지 않는다.
  }
}

// ── 상관 네트워크·영역층화·전문가 지정·방법 비교 설정(10-06부터 저장 — 2단계 화면과 노드 흐름이 같은 키) ──

export function corrNetOptionsKey(system: string): string {
  return `soil.mds.corrnet-options.${system}.v1`
}

export function rmdsOptionsKey(system: string): string {
  return `soil.mds.rmds-options.${system}.v1`
}

export function eoSelectionKey(system: string): string {
  return `soil.mds.eo-excluded.${system}.v1`
}

export function consensusMinKey(system: string): string {
  return `soil.mds.consensus-min.${system}.v1`
}

export interface CorrNetOptions {
  corr: CorrMethod
  threshold: number
}

// 기본 |r| 0.4 — NA와 같은 이유(밭 자료 22지표에서 0.7이면 20개가 남는다). 0.4에서 묶음 5개·선발 13개.
export const DEFAULT_CORRNET_OPTIONS: CorrNetOptions = { corr: 'pearson', threshold: 0.4 }

function readJson(storageKey: string): Record<string, unknown> | null {
  try {
    const raw = globalThis.localStorage?.getItem(storageKey)
    if (!raw) return null
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : null
  } catch {
    return null
  }
}

function writeJson(storageKey: string, value: unknown): void {
  try {
    globalThis.localStorage?.setItem(storageKey, JSON.stringify(value))
  } catch {
    // 저장 실패는 분석을 막지 않는다.
  }
}

function corrNetFrom(value: Record<string, unknown> | null | undefined, fallback: CorrNetOptions): CorrNetOptions {
  if (!value) return fallback
  const threshold = Number(value.threshold)
  return {
    corr: value.corr === 'spearman' ? 'spearman' : value.corr === 'pearson' ? 'pearson' : fallback.corr,
    threshold: Number.isFinite(threshold) && threshold >= 0.1 && threshold <= 0.99 ? threshold : fallback.threshold,
  }
}

/** 화면의 상관 네트워크 설정: 저장값 → 지금 적용된 상관 네트워크·방법 비교 기록 → 기본(|r| 0.4). */
export function loadScreenCorrNetOptions(storageKey: string, applied: MdsSelectionProvenance | null): CorrNetOptions {
  const stored = readJson(storageKey)
  if (stored) return corrNetFrom(stored, DEFAULT_CORRNET_OPTIONS)
  if (applied?.methodKey === 'corrnet') return corrNetFrom(applied.correlation as unknown as Record<string, unknown>, DEFAULT_CORRNET_OPTIONS)
  if (applied?.methodKey === 'consensus') return corrNetFrom(applied.consensus?.correlation as unknown as Record<string, unknown>, DEFAULT_CORRNET_OPTIONS)
  return DEFAULT_CORRNET_OPTIONS
}

export function saveCorrNetOptions(storageKey: string, options: CorrNetOptions): void {
  writeJson(storageKey, options)
}

/** 영역층화 설정(PcaOptions 모양). 기록이 없던 예전 선발은 함수 기본(DEFAULT_PCA_OPTIONS)으로 만든 것이다. */
export function loadScreenRmdsOptions(storageKey: string, applied: MdsSelectionProvenance | null, defaults: PcaOptions): PcaOptions {
  const fromRecord = (value: ConsensusPcaOptions | undefined): PcaOptions => (value
    ? { ...defaults, ...value, cumulativeTarget: value.cumulativeTarget ?? defaults.cumulativeTarget }
    : defaults)
  const stored = readJson(storageKey)
  if (stored) {
    const parsed = parseConsensusPcaOptions({ ...stored, rotation: stored.rotation ?? 'none' })
    return parsed ? fromRecord(parsed) : defaults
  }
  if (applied?.methodKey === 'rmds') return fromRecord(applied.rmds)
  if (applied?.methodKey === 'consensus') return fromRecord(applied.consensus?.rmdsOptions)
  return defaults
}

export function saveRmdsOptions(storageKey: string, options: PcaOptions): void {
  writeJson(storageKey, toConsensusPcaOptions(options))
}

export function toConsensusPcaOptions(options: PcaOptions): ConsensusPcaOptions {
  return {
    corr: options.corr,
    retention: options.retention,
    manualComponents: options.manualComponents,
    selection: options.selection,
    loadingThreshold: options.loadingThreshold,
    redundancyR: options.redundancyR,
    ...(options.retention === 'cumulative' ? { cumulativeTarget: options.cumulativeTarget } : {}),
    rotation: options.rotation,
  }
}

/** 전문가 지정에서 끈 지표 키. 저장값 → 지금 적용된 전문가 지정 기록 → 없음(모두 켬). */
export function loadScreenEoExcluded(storageKey: string, applied: MdsSelectionProvenance | null): string[] {
  const stored = readJson(storageKey)
  if (stored && Array.isArray(stored.excluded)) return stored.excluded.filter((key): key is string => typeof key === 'string')
  if (applied?.methodKey === 'eo' && applied.expert) return [...applied.expert.excluded]
  return []
}

export function saveEoExcluded(storageKey: string, excluded: readonly string[]): void {
  writeJson(storageKey, { excluded: [...excluded] })
}

/** 방법 비교 합의 기준(몇 개 이상 방법). 기본 2. */
export function loadConsensusMin(storageKey: string, applied: MdsSelectionProvenance | null): number {
  const stored = readJson(storageKey)
  const value = Number(stored?.minMethods)
  if (Number.isInteger(value) && value >= 1) return value
  if (applied?.methodKey === 'consensus' && applied.consensus) return applied.consensus.minMethods
  return 2
}

export function saveConsensusMin(storageKey: string, minMethods: number): void {
  writeJson(storageKey, { minMethods })
}

/** 저장값이 있는지(저장소를 못 읽으면 '있음'으로 보고 예전처럼 저장값 읽기 쪽으로 간다). */
export function hasStoredValue(storageKey: string): boolean {
  try {
    return globalThis.localStorage?.getItem(storageKey) != null
  } catch {
    return true
  }
}

/** 기본 임계가 0.4로 바뀌기 전(10-04)의 NA 기본값 — 그때 만든 방법 비교 기록에 NA 설정이 없으면 이 값으로 읽는다. */
export const LEGACY_NA_OPTIONS: NaOptions = { corr: 'pearson', threshold: 0.7, centrality: 'eigenvector' }

/**
 * 작업 중 평가체계에 저장된 '지금 적용된 선발' 기록. 없거나 읽을 수 없으면 null.
 * 화면 설정의 기본값을 정할 때만 쓰므로 저장소에서 바로(동기) 읽는다 — 평가체계 자료가 늦게 와도 같은 값.
 */
export function readAppliedSelectionProvenance(workingKey: string): MdsSelectionProvenance | null {
  try {
    const raw = globalThis.localStorage?.getItem(workingKey)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { schemaVersion?: unknown; appliedMds?: { provenance?: unknown } | null }
    if (parsed?.schemaVersion !== 'working-framework-v2') return null
    return parseMdsSelectionProvenance(parsed.appliedMds?.provenance)
  } catch {
    return null
  }
}

/**
 * 화면의 NA 설정. 저장값이 있으면 그대로, 없으면 지금 적용된 선발(NA·방법 비교)의 설정을 이어 쓰고,
 * 그것도 없으면 기본(|r| 0.4). 예전에 NA 탭을 열지 않고 선발한 프로젝트의 결과가 새 기본으로 바뀌지 않게 한다.
 */
export function loadScreenNaOptions(storageKey: string, applied: MdsSelectionProvenance | null): NaOptions {
  if (hasStoredValue(storageKey) || !applied) return loadNaOptions(storageKey)
  const fromRecord = (network: NetworkSelectionProvenance | undefined, fallback: NaOptions): NaOptions => {
    if (!network) return fallback
    const threshold = network.threshold >= 0.1 && network.threshold <= 0.99 ? network.threshold : fallback.threshold
    return { corr: network.corr, threshold, centrality: network.centrality }
  }
  if (applied.methodKey === 'na') return fromRecord(applied.network, DEFAULT_NA_OPTIONS)
  // 예전 'network' 기록(설정 없음)은 그때 기본(|r| 0.7)으로 만든 것이다.
  if (applied.methodKey === 'network') return fromRecord(applied.network, LEGACY_NA_OPTIONS)
  if (applied.methodKey === 'consensus') return fromRecord(applied.consensus?.network, LEGACY_NA_OPTIONS)
  return loadNaOptions(storageKey)
}

export function saveMdsHandoff(handoff: MdsHandoff, storageKey: string = STORAGE_KEY): boolean {
  try {
    const storage = globalThis.localStorage
    if (!storage) return false
    const serialized = JSON.stringify(handoff)
    storage.setItem(storageKey, serialized)
    return storage.getItem(storageKey) === serialized
  } catch {
    return false
  }
}

export function clearMdsHandoff(storageKey: string = STORAGE_KEY): void {
  try {
    globalThis.localStorage?.removeItem(storageKey)
  } catch {
    // ignore
  }
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function parseNetworkProvenance(input: unknown): NetworkSelectionProvenance | null {
  const value = input as Record<string, unknown> | null
  if (!value || typeof value !== 'object') return null
  if (value.corr !== 'pearson' && value.corr !== 'spearman') return null
  if (!finiteNumber(value.threshold) || value.threshold < 0 || value.threshold > 1) return null
  if (!CENTRALITY_KINDS.includes(value.centrality as CentralityKind)) return null
  if (!finiteNumber(value.alpha) || value.alpha <= 0 || value.alpha >= 1) return null
  return { corr: value.corr, threshold: value.threshold, centrality: value.centrality as CentralityKind, alpha: value.alpha }
}

function parseCorrelationProvenance(input: unknown): CorrelationSelectionProvenance | null {
  const value = input as Record<string, unknown> | null
  if (!value || typeof value !== 'object') return null
  if (value.corr !== 'pearson' && value.corr !== 'spearman') return null
  if (!finiteNumber(value.threshold) || value.threshold < 0 || value.threshold > 1) return null
  if (!finiteNumber(value.alpha) || value.alpha <= 0 || value.alpha >= 1) return null
  return { corr: value.corr, threshold: value.threshold, alpha: value.alpha }
}

function parseConsensusPcaOptions(input: unknown): ConsensusPcaOptions | null {
  const value = input as Record<string, unknown> | null
  if (!value || typeof value !== 'object') return null
  if (value.corr !== 'pearson' && value.corr !== 'spearman') return null
  if (!RETENTION_RULES.includes(value.retention as RetentionRule)) return null
  if (!SELECTION_RULES.includes(value.selection as SelectionRule)) return null
  if (!ROTATION_RULES.includes(value.rotation as RotationRule)) return null
  if (!Number.isInteger(value.manualComponents) || (value.manualComponents as number) < 1) return null
  if (!finiteNumber(value.loadingThreshold) || value.loadingThreshold < 0 || value.loadingThreshold > 1) return null
  if (!finiteNumber(value.redundancyR) || value.redundancyR < 0 || value.redundancyR > 1) return null
  if (value.cumulativeTarget !== undefined && !(finiteNumber(value.cumulativeTarget) && value.cumulativeTarget > 0 && value.cumulativeTarget <= 1)) return null
  if (value.retention === 'cumulative' && value.cumulativeTarget === undefined) return null
  return {
    corr: value.corr,
    retention: value.retention as RetentionRule,
    manualComponents: value.manualComponents as number,
    selection: value.selection as SelectionRule,
    loadingThreshold: value.loadingThreshold,
    redundancyR: value.redundancyR,
    ...(value.cumulativeTarget !== undefined ? { cumulativeTarget: value.cumulativeTarget as number } : {}),
    rotation: value.rotation as RotationRule,
  }
}

export function parseMdsSelectionProvenance(value: unknown): MdsSelectionProvenance | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  if (raw.schemaVersion !== 'mds-selection-provenance-v1') return null
  if (!METHOD_KEYS.has(raw.methodKey as MdsMethodKey)) return null
  if (typeof raw.artifactSha256 !== 'string' || raw.artifactSha256.length === 0) return null
  if (typeof raw.sourceSha256 !== 'string' || raw.sourceSha256.length === 0) return null
  if (raw.inputMode !== 'preprocessed' && raw.inputMode !== 'raw') return null
  if (!Array.isArray(raw.preprocessing)) return null
  const preprocessing = raw.preprocessing.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const row = item as Record<string, unknown>
    const requested = row.requestedOutlier as OutlierMethod
    const expectedApplied: OutlierMethod = requested === 'trim1' ? 'winsor1' : requested === 'trim5' ? 'winsor5' : requested
    const substituted = requested !== expectedApplied
    const orderValid = row.order === undefined || PREP_ORDERS.includes(row.order as PrepOrder)
    return typeof row.key === 'string'
      && OUTLIER_METHODS.includes(requested)
      && row.outlier === expectedApplied
      && TRANSFORM_METHODS.includes(row.transform as TransformMethod)
      && row.substituted === substituted
      && orderValid
      ? [{
          key: row.key,
          requestedOutlier: requested,
          outlier: expectedApplied,
          transform: row.transform as TransformMethod,
          substituted,
          ...(row.order === 'transform_first' ? { order: 'transform_first' as const } : {}),
        }]
      : []
  })
  if (preprocessing.length !== raw.preprocessing.length) return null

  if (raw.methodKey !== 'pca') {
    // 'network'는 네트워크 중심성(na)에만, 'consensus'는 방법 비교에만, 'rmds'·'correlation'·'expert'는 제 방법에만 붙는다.
    if (raw.network !== undefined && raw.methodKey !== 'na') return null
    if (raw.consensus !== undefined && raw.methodKey !== 'consensus') return null
    if (raw.rmds !== undefined && raw.methodKey !== 'rmds') return null
    if (raw.correlation !== undefined && raw.methodKey !== 'corrnet') return null
    if (raw.expert !== undefined && raw.methodKey !== 'eo') return null
    let rmds: ConsensusPcaOptions | undefined
    if (raw.rmds !== undefined) {
      const parsed = parseConsensusPcaOptions(raw.rmds)
      if (!parsed) return null
      rmds = parsed
    }
    let correlation: CorrelationSelectionProvenance | undefined
    if (raw.correlation !== undefined) {
      const parsed = parseCorrelationProvenance(raw.correlation)
      if (!parsed) return null
      correlation = parsed
    }
    if (raw.methodKey === 'corrnet' && !correlation) return null
    let expert: ExpertSelectionProvenance | undefined
    if (raw.expert !== undefined) {
      const value = raw.expert as Record<string, unknown> | null
      if (!value || typeof value !== 'object' || !Array.isArray(value.excluded) || !value.excluded.every((key) => typeof key === 'string')) return null
      expert = { excluded: [...value.excluded as string[]] }
    }
    let network: NetworkSelectionProvenance | undefined
    if (raw.network !== undefined) {
      const parsed = parseNetworkProvenance(raw.network)
      if (!parsed) return null
      network = parsed
    }
    if (raw.methodKey === 'na' && !network) return null
    let consensus: ConsensusSelectionProvenance | undefined
    if (raw.consensus !== undefined) {
      const value = raw.consensus as Record<string, unknown> | null
      if (!value || typeof value !== 'object') return null
      if (!Number.isInteger(value.minMethods) || (value.minMethods as number) < 1) return null
      if (!Array.isArray(value.methods) || value.methods.length < 2 || !value.methods.every((name) => typeof name === 'string')) return null
      if ((value.minMethods as number) > value.methods.length) return null
      let pcaOptions: ConsensusPcaOptions | undefined
      if (value.pcaOptions !== undefined) {
        const parsed = parseConsensusPcaOptions(value.pcaOptions)
        if (!parsed) return null
        pcaOptions = parsed
      }
      let consensusNetwork: NetworkSelectionProvenance | undefined
      if (value.network !== undefined) {
        const parsed = parseNetworkProvenance(value.network)
        if (!parsed) return null
        consensusNetwork = parsed
      }
      let rmdsOptions: ConsensusPcaOptions | undefined
      if (value.rmdsOptions !== undefined) {
        const parsed = parseConsensusPcaOptions(value.rmdsOptions)
        if (!parsed) return null
        rmdsOptions = parsed
      }
      let consensusCorrelation: CorrelationSelectionProvenance | undefined
      if (value.correlation !== undefined) {
        const parsed = parseCorrelationProvenance(value.correlation)
        if (!parsed) return null
        consensusCorrelation = parsed
      }
      consensus = {
        minMethods: value.minMethods as number,
        methods: [...value.methods as string[]],
        ...(pcaOptions ? { pcaOptions } : {}),
        ...(consensusNetwork ? { network: consensusNetwork } : {}),
        ...(rmdsOptions ? { rmdsOptions } : {}),
        ...(consensusCorrelation ? { correlation: consensusCorrelation } : {}),
      }
    }
    if (raw.methodKey === 'consensus' && !consensus) return null
    return {
      schemaVersion: 'mds-selection-provenance-v1',
      methodKey: raw.methodKey as Exclude<MdsMethodKey, 'pca'>,
      artifactSha256: raw.artifactSha256,
      sourceSha256: raw.sourceSha256,
      inputMode: raw.inputMode,
      preprocessing,
      ...(network ? { network } : {}),
      ...(consensus ? { consensus } : {}),
      ...(rmds ? { rmds } : {}),
      ...(correlation ? { correlation } : {}),
      ...(expert ? { expert } : {}),
    }
  }

  if (!raw.pca || typeof raw.pca !== 'object') return null
  const pca = raw.pca as Record<string, unknown>
  if (pca.corr !== 'pearson' && pca.corr !== 'spearman') return null
  if (!RETENTION_RULES.includes(pca.retention as RetentionRule)) return null
  if (!SELECTION_RULES.includes(pca.selection as SelectionRule)) return null
  if (pca.rotation !== undefined && !ROTATION_RULES.includes(pca.rotation as RotationRule)) return null
  if (pca.cumulativeTarget !== undefined && !(finiteNumber(pca.cumulativeTarget) && pca.cumulativeTarget > 0 && pca.cumulativeTarget <= 1)) return null
  if (pca.retention === 'cumulative' && pca.cumulativeTarget === undefined) return null
  if (!Number.isInteger(pca.manualComponents) || !Number.isInteger(pca.retainedComponents)) return null
  const manualComponents = pca.manualComponents as number
  const retainedComponents = pca.retainedComponents as number
  if (manualComponents < 1 || retainedComponents < 1) return null
  if (!finiteNumber(pca.loadingThreshold) || pca.loadingThreshold < 0 || pca.loadingThreshold > 1) return null
  if (!finiteNumber(pca.redundancyR) || pca.redundancyR < 0 || pca.redundancyR > 1) return null
  if (!Array.isArray(pca.selectedComponents) || !Array.isArray(pca.varianceRatios)) return null
  const selectedComponents = pca.selectedComponents.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const row = item as Record<string, unknown>
    return typeof row.key === 'string' && Number.isInteger(row.component)
      ? [{ key: row.key, component: row.component as number }]
      : []
  })
  if (selectedComponents.length !== pca.selectedComponents.length) return null
  const varianceRatios = pca.varianceRatios.filter(finiteNumber)
  if (varianceRatios.length !== pca.varianceRatios.length) return null
  if (varianceRatios.length < retainedComponents || varianceRatios.some((value) => value < 0 || value > 1)) return null
  if (selectedComponents.some((selected) => selected.component < 0 || selected.component >= retainedComponents)) return null
  if (new Set(selectedComponents.map((selected) => selected.key)).size !== selectedComponents.length) return null

  return {
    schemaVersion: 'mds-selection-provenance-v1',
    methodKey: 'pca',
    artifactSha256: raw.artifactSha256,
    sourceSha256: raw.sourceSha256,
    inputMode: raw.inputMode,
    preprocessing,
    pca: {
      corr: pca.corr,
      retention: pca.retention as RetentionRule,
      manualComponents,
      retainedComponents,
      selection: pca.selection as SelectionRule,
      loadingThreshold: pca.loadingThreshold,
      redundancyR: pca.redundancyR,
      selectedComponents,
      varianceRatios,
      ...(pca.cumulativeTarget !== undefined ? { cumulativeTarget: pca.cumulativeTarget as number } : {}),
      ...(pca.rotation === 'varimax' ? { rotation: 'varimax' as const } : {}),
    },
  }
}

function parseWeightItems(value: unknown): MdsWeightItem[] | undefined {
  if (!Array.isArray(value)) return undefined
  const items = value.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const raw = item as Record<string, unknown>
    return typeof raw.key === 'string' && finiteNumber(raw.value) && raw.value >= 0
      ? [{ key: raw.key, value: raw.value }]
      : []
  })
  if (items.length !== value.length) return undefined
  return new Set(items.map((item) => item.key)).size === items.length ? items : undefined
}

// Read the pending hand-off without consuming it. Legacy v1 payloads are intentionally isolated:
// they do not contain enough provenance to reproduce PCA-derived weighting safely.
export function peekMdsHandoff(storageKey: string = STORAGE_KEY): MdsHandoff | null {
  try {
    const rawValue = globalThis.localStorage?.getItem(storageKey)
    if (!rawValue) return null
    const parsed = JSON.parse(rawValue) as Record<string, unknown>
    if (parsed.schemaVersion !== 'mds-handoff-v2' || typeof parsed.method !== 'string' || !Array.isArray(parsed.indicators)) return null
    const indicators = parsed.indicators.flatMap((item) => {
      if (!item || typeof item !== 'object') return []
      const row = item as Record<string, unknown>
      return typeof row.key === 'string' && typeof row.name === 'string' ? [{ key: row.key, name: row.name }] : []
    })
    if (indicators.length !== parsed.indicators.length) return null
    const indicatorKeys = indicators.map((indicator) => indicator.key)
    if (new Set(indicatorKeys).size !== indicatorKeys.length) return null
    const provenance = parseMdsSelectionProvenance(parsed.provenance)
    if (!provenance) return null
    const weighting = WEIGHTING_KEYS.has(parsed.weighting as WeightingKey) ? parsed.weighting as WeightingKey : undefined
    const rawOverrides = parsed.weightOverrides && typeof parsed.weightOverrides === 'object'
      ? parsed.weightOverrides as Record<string, unknown>
      : null
    const commonality = parseWeightItems(rawOverrides?.commonality)
    const varianceRatio = parseWeightItems(rawOverrides?.variance_ratio)
    let weightOverrides: MdsWeightOverrides | undefined
    if (provenance.methodKey === 'pca') {
      const selectedKeys = new Set(provenance.pca.selectedComponents.map((selected) => selected.key))
      if (indicatorKeys.length !== selectedKeys.size || !indicatorKeys.every((key) => selectedKeys.has(key))) return null
      const matchesSelection = (items: MdsWeightItem[] | undefined) => !!items
        && items.length === selectedKeys.size
        && items.every((item) => selectedKeys.has(item.key))
      if (!matchesSelection(commonality) || !matchesSelection(varianceRatio)) return null
      weightOverrides = { commonality, variance_ratio: varianceRatio }
    } else {
      if (weighting === 'commonality' || weighting === 'variance_ratio' || commonality || varianceRatio) return null
    }
    return {
      schemaVersion: 'mds-handoff-v2',
      method: parsed.method,
      indicators,
      ...(weighting ? { weighting } : {}),
      provenance,
      ...(weightOverrides ? { weightOverrides } : {}),
    }
  } catch {
    return null
  }
}

// Read the pending hand-off and clear it (consume once).
export function takeMdsHandoff(storageKey: string = STORAGE_KEY): MdsHandoff | null {
  const handoff = peekMdsHandoff(storageKey)
  if (handoff) clearMdsHandoff(storageKey)
  return handoff
}

// ── 선발 때 전처리와 지금 전처리 비교(B) ──────────────────────────────────────

type PrepLike = Record<string, { outlier: OutlierMethod; transform: TransformMethod; order?: PrepOrder }>

function stepSignature(step: { key: string; requestedOutlier: OutlierMethod; transform: TransformMethod; order?: PrepOrder }): string {
  const order = step.order === 'transform_first' && step.requestedOutlier !== 'none' && step.transform !== 'none' ? 'transform_first' : 'outlier_first'
  return `${step.key}|${step.requestedOutlier}|${step.transform}|${order}`
}

/**
 * 적용된 선발이 지금 1단계 전처리와 다른 입력으로 만들어졌는지. 선발 기록의 입력 방식(원값·전처리)과 지표별 전처리를
 * 지금 저장된 전처리·입력 방식과 비교한다. 전문가 지정은 값으로 고르지 않으므로 늘 false.
 */
export function selectionPrepIsStale(
  provenance: MdsSelectionProvenance,
  prep: PrepLike,
  inputMode: MdsInputMode,
  /** 지금 자료의 지표 키. 주면 자료에 없는 저장 키(다른 자료에서 남은 전처리)는 적용되지 않으므로 비교에서 뺀다. */
  knownKeys?: ReadonlySet<string>,
): boolean {
  // 직접 고르기·EO-MDS는 값으로 고르지 않으므로 전처리와 무관하다.
  if (provenance.methodKey === 'eo' || provenance.methodKey === 'eo_mds') return false
  const current = Object.entries(prep)
    .filter(([key, choice]) => (choice.outlier !== 'none' || choice.transform !== 'none') && (!knownKeys || knownKeys.has(key)))
    .map(([key, choice]) => stepSignature({ key, requestedOutlier: choice.outlier, transform: choice.transform, order: choice.order }))
    .sort()
  const currentMode: MdsInputMode = inputMode === 'preprocessed' && current.length > 0 ? 'preprocessed' : 'raw'
  if (currentMode !== provenance.inputMode) return true
  if (currentMode === 'raw') return false
  const recorded = provenance.preprocessing.map(stepSignature).sort()
  return recorded.length !== current.length || recorded.some((entry, index) => entry !== current[index])
}
