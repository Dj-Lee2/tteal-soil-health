import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react'
import { getPublicDistributionFields, getPublicShiFields } from '../api/client'
import type { SoilSystemMeta } from '../context/SoilSystemContext'
import { SOIL_SYSTEMS } from '../context/SoilSystemContext'
import { normalizeDistribution, type DistIndicator } from '../observed/distribution-stats'
import {
  computeShi,
  defaultBasisChoices,
  defaultSpecs,
  distributionCenter,
  normalizeShiFields,
  type FieldIndicator,
  type IndicatorSpec,
  type ShiFields,
  type ShiSettings,
} from '../observed/shi-recompute'
import type { ResolvedProject } from './WorkspaceContext'
import { localDatasetExclusions, localDatasetIndicators } from './catalog'
import type { LocalDatasetRecord, ProvidedDatasetDefinition } from './types'
import { indicatorDisplayName } from '../observed/indicator-names'
import { bulkDensitySpec, groupedBulkDensityReferences } from '../observed/soil-texture'

/** 업로드 자료 중복 점검에서 뺀 지표의 상태값(제공 데이터의 excluded_bd_collinear와 같은 역할). */
export const LOCAL_COLLINEAR_STATUS = 'excluded_collinear'

export interface DistributionDataset {
  indicators: DistIndicator[]
  clusterIndex: number[]
  note: string | null
  artifactSha256: string
  sourceSha256: string
}

export interface ProjectDatasetContextValue {
  resolved: ResolvedProject
  meta: SoilSystemMeta
  sourceLabel: string
  rowLabel: string
  loadShiFields: (signal?: AbortSignal) => Promise<ShiFields>
  loadDistribution: (signal?: AbortSignal) => Promise<DistributionDataset>
}

const ProjectDatasetContext = createContext<ProjectDatasetContextValue | null>(null)
interface DatasetCacheEntry<T> {
  localDatasetId: string | null
  request: Promise<T>
}

const shiCache = new Map<string, DatasetCacheEntry<ShiFields>>()
const distributionCache = new Map<string, DatasetCacheEntry<DistributionDataset>>()

export function evictLocalDatasetCaches(datasetIds: Iterable<string>): void {
  const removed = new Set(datasetIds)
  if (removed.size === 0) return
  for (const [key, entry] of shiCache) {
    if (entry.localDatasetId && removed.has(entry.localDatasetId)) shiCache.delete(key)
  }
  for (const [key, entry] of distributionCache) {
    if (entry.localDatasetId && removed.has(entry.localDatasetId)) distributionCache.delete(key)
  }
}

function percentile(values: number[], p: number): number {
  const ordered = [...values].sort((a, b) => a - b)
  const index = (ordered.length - 1) * p
  const low = Math.floor(index)
  const high = Math.min(low + 1, ordered.length - 1)
  return ordered[low] + (ordered[high] - ordered[low]) * (index - low)
}

export function localLiteratureSpec(base: FieldIndicator, p5: number, p95: number): IndicatorSpec | null {
  if (base.key === 'bulk_density') return null // 토성별 T/Z만 사용하며 일반 문헌·백분위 혼합값은 만들지 않는다.
  const spec = base.literatureSpec
  if (!spec) return null
  if (base.direction === 'optimum') return { lower: Math.min(p5, spec.optLow), optLow: spec.optLow, optHigh: spec.optHigh, upper: Math.max(p95, spec.optHigh) }
  if (base.direction === 'more') return { lower: Math.min(p5, spec.upper), upper: spec.upper, optLow: Math.min(p5, spec.upper), optHigh: spec.upper }
  if (base.literatureNote?.startsWith('상한')) return { lower: Math.min(p5, spec.upper), upper: spec.upper, optLow: Math.min(p5, spec.upper), optHigh: spec.upper }
  return { lower: spec.lower, upper: Math.max(p95, spec.lower), optLow: spec.lower, optHigh: Math.max(p95, spec.lower) }
}

function cohortSpec(values: number[], indicator: FieldIndicator): IndicatorSpec {
  const p05 = percentile(values, 0.05)
  const p25 = percentile(values, 0.25)
  const p75 = percentile(values, 0.75)
  const p95 = percentile(values, 0.95)
  if (indicator.direction === 'more') return { lower: p05, upper: p95, optLow: p95, optHigh: p95 }
  if (indicator.direction === 'less') return { lower: p05, upper: p95, optLow: p05, optHigh: p05 }
  return { lower: p05, upper: p95, optLow: p25, optHigh: p75 }
}

const LOCAL_DOMAIN_ORDER = ['physical', 'chemical', 'biological']

export function localShiFields(record: LocalDatasetRecord, template: ShiFields): ShiFields {
  // 연구자가 올린 지표 구성 그대로 쓴다. 중복 점검에서 뺀 지표는 SHI에 넣지 않는다
  // (제공 데이터에서 공극률을 SHI 지표에 두지 않은 것과 같다).
  const excluded = new Set(localDatasetExclusions(record).map((entry) => entry.key))
  const meta = localDatasetIndicators(record)
  const used = meta.flatMap((indicator, column) => excluded.has(indicator.key) ? [] : [{ indicator, column }])
  if (used.length === 0) throw new Error('분석에 쓸 지표가 없습니다.')
  const templateByKey = new Map(template.indicators.map((indicator) => [indicator.key, indicator]))
  const rawValues = record.values.map((row) => used.map(({ column }) => row[column]))
  const indicators = used.map(({ indicator: source }, index): FieldIndicator => {
    const values = rawValues.map((row) => row[index])
    const base = templateByKey.get(source.key)
    const textureEnabled = source.key === 'bulk_density' && record.schemaVersion === 'local-dataset-v4' && record.textures.some((item) => item !== null)
    const chemicalLiterature = source.domain === 'chemical' && (record.schemaVersion === 'local-dataset-v3' || record.schemaVersion === 'local-dataset-v4') && record.measurementMethodConfirmed && base?.literatureSpec
    const shared: FieldIndicator = {
      key: source.key,
      displayName: indicatorDisplayName(source.displayName),
      domain: source.domain,
      direction: source.direction,
      defaultBasis: textureEnabled ? base?.defaultBasis ?? 'cohort' : chemicalLiterature ? 'literature' : 'cohort',
      cohortSpec: { lower: 0, upper: 1, optLow: 1, optHigh: 1 },
      literatureSpec: textureEnabled ? bulkDensitySpec('sandy_loam') : chemicalLiterature && base
        ? localLiteratureSpec(base, percentile(values, 0.05), percentile(values, 0.95)) : null,
      literatureNote: textureEnabled ? base?.literatureNote ?? 'USDA NRCS 토성별 기준' : source.source === 'custom'
        ? '연구자가 추가한 지표입니다. 방향은 업로드할 때 지정한 값을 씁니다.'
        : base?.literatureNote ?? '관측 분포 기준을 사용합니다.',
      evidence: (textureEnabled || chemicalLiterature) && base?.literatureSpec ? base.evidence : [],
      ...(textureEnabled && record.schemaVersion === 'local-dataset-v4' ? { textureGroups: groupedBulkDensityReferences(values, record.textures.map((item) => item?.texture ?? null)) } : {}),
      cohortMin: Math.min(...values),
      cohortMax: Math.max(...values),
      cohortP5: percentile(values, 0.05),
      cohortP95: percentile(values, 0.95),
      ...(() => {
        const center = distributionCenter(values)
        return { cohortMedian: center.median, cohortMean: center.mean, cohortSd: center.sd }
      })(),
    }
    return { ...shared, cohortSpec: cohortSpec(values, shared) }
  })
  const domains = [
    ...LOCAL_DOMAIN_ORDER.filter((domain) => indicators.some((indicator) => indicator.domain === domain)),
    ...[...new Set(indicators.map((indicator) => indicator.domain))].filter((domain) => !LOCAL_DOMAIN_ORDER.includes(domain)),
  ]
  const domainCounts = new Map(domains.map((domain) => [domain, indicators.filter((indicator) => indicator.domain === domain).length]))
  const data: ShiFields = {
    fields: rawValues.length,
    regionsCount: new Set(record.regions).size,
    indicators,
    weightingSchemes: {
      equal: indicators.map(() => 1),
      domain_balanced: indicators.map((indicator) => 1 / domains.length / (domainCounts.get(indicator.domain) ?? 1)),
    },
    gradeCutsDefault: [...template.gradeCutsDefault],
    regions: [...record.regions],
    rawValues,
    ...(record.schemaVersion === 'local-dataset-v4' ? { textures: record.textures } : {}),
    referenceMean: 0,
    methodNote: `업로드 자료의 완전사례와 지표 ${indicators.length}개로 분석합니다.`,
    contentSha256: record.contentSha256,
    sourceSha256: record.sourceSha256,
    referenceVersion: `local-${record.id}`,
  }
  const settings: ShiSettings = {
    included: indicators.map(() => true),
    weighting: 'equal',
    integration: 'additive',
    gradeCuts: [...data.gradeCutsDefault],
    basis: defaultBasisChoices(data),
    specs: defaultSpecs(data),
    curve: 'linear',
    curveOverrides: indicators.map(() => null),
    weightingSemanticsVersion: 'selected-set-v2',
  }
  data.referenceMean = computeShi(data, settings).overall.mean
  return data
}

async function loadProvidedDistribution(dataset: ProvidedDatasetDefinition, signal?: AbortSignal): Promise<DistributionDataset> {
  const payload = await getPublicDistributionFields(signal, dataset.artifacts.distribution)
  const record = payload as Record<string, unknown>
  const artifactSha256 = record.content_sha256
  const sourceSha256 = record.source_sha256
  if (typeof artifactSha256 !== 'string' || typeof sourceSha256 !== 'string') {
    throw new Error('지표 선발 자료의 식별 정보를 확인할 수 없습니다.')
  }
  return {
    indicators: normalizeDistribution(payload),
    clusterIndex: Array.isArray(record.cluster_index) ? record.cluster_index.map(Number) : [],
    note: typeof record.note === 'string' ? record.note : null,
    artifactSha256,
    sourceSha256,
  }
}

export function independentPlotClusterIndex(rowCount: number): number[] {
  return Array.from({ length: rowCount }, (_, index) => index)
}

function localDistribution(record: LocalDatasetRecord): DistributionDataset {
  // Upload creation is gated by an explicit one-row=one-independent-plot
  // confirmation. Coarse regions are descriptive metadata, not resampling
  // clusters; collapsing to them would violate the analysis G>=30 contract.
  const clusterIndex = independentPlotClusterIndex(record.values.length)
  const excluded = new Map(localDatasetExclusions(record).map((entry) => [entry.key, entry]))
  const indicators = localDatasetIndicators(record)
  return {
    indicators: indicators.map((indicator, column) => ({
      key: indicator.key,
      displayName: indicatorDisplayName(indicator.displayName),
      domain: indicator.domain,
      mdsStatus: excluded.has(indicator.key) ? LOCAL_COLLINEAR_STATUS : 'mds_candidate',
      values: record.values.map((row) => row[column]),
    })),
    clusterIndex,
    note: excluded.size > 0
      ? `업로드 자료의 지표 ${indicators.length}개 중 중복 ${excluded.size}개는 대표지표 선발·SHI 입력에서 뺐습니다.`
      : `업로드 자료의 지표 ${indicators.length}개 완전사례를 사용합니다.`,
    artifactSha256: record.contentSha256,
    sourceSha256: record.sourceSha256,
  }
}

export function ProjectDatasetProvider({ resolved, children }: { resolved: ResolvedProject; children: ReactNode }) {
  const { project, dataset } = resolved
  const system = SOIL_SYSTEMS[dataset.landUse]
  const base = `/projects/${project.id}`
  const meta = useMemo<SoilSystemMeta>(() => ({
    ...system,
    base,
    storageScope: resolved.legacy ? system.key : project.id,
    hasSnapshot: dataset.kind === 'provided',
    shiArtifactPath: dataset.kind === 'provided' ? dataset.artifacts.shi : system.shiArtifactPath,
    distributionArtifactPath: dataset.kind === 'provided' ? dataset.artifacts.distribution : system.distributionArtifactPath,
    snapshotArtifactPath: dataset.kind === 'provided' ? dataset.artifacts.snapshot : '',
    apiObservedPath: resolved.legacy && dataset.landUse === 'upland' ? system.apiObservedPath : undefined,
  }), [base, dataset, project.id, resolved.legacy, system])

  const loadShiFields = useCallback((_signal?: AbortSignal): Promise<ShiFields> => {
    const cacheKey = `${dataset.kind}:${dataset.id}:${dataset.sourceSha256}:${dataset.kind === 'local' ? dataset.contentSha256 : dataset.sourceSha256}:shi`
    let entry = shiCache.get(cacheKey)
    if (!entry) {
      const request = (async () => {
        if (dataset.kind === 'provided') {
          return normalizeShiFields(await getPublicShiFields(undefined, dataset.artifacts.shi))
        }
        const template = normalizeShiFields(await getPublicShiFields(undefined, SOIL_SYSTEMS[dataset.landUse].shiArtifactPath))
        if (template.contentSha256 !== dataset.referenceContentSha256) {
          throw new Error('이 데이터가 고정한 지표 기준 버전과 현재 앱의 기준 버전이 다릅니다. 새 CSV 양식으로 다시 불러와 주세요.')
        }
        return localShiFields(dataset, template)
      })()
      entry = { localDatasetId: dataset.kind === 'local' ? dataset.id : null, request }
      shiCache.set(cacheKey, entry)
      const created = entry
      request.catch(() => {
        if (shiCache.get(cacheKey) === created) shiCache.delete(cacheKey)
      })
    }
    return entry.request
  }, [dataset])

  const loadDistribution = useCallback((_signal?: AbortSignal): Promise<DistributionDataset> => {
    const cacheKey = `${dataset.kind}:${dataset.id}:${dataset.sourceSha256}:${dataset.kind === 'local' ? dataset.contentSha256 : dataset.sourceSha256}:distribution`
    let entry = distributionCache.get(cacheKey)
    if (!entry) {
      const request = dataset.kind === 'provided'
        ? loadProvidedDistribution(dataset)
        : loadShiFields().then(() => localDistribution(dataset))
      entry = { localDatasetId: dataset.kind === 'local' ? dataset.id : null, request }
      distributionCache.set(cacheKey, entry)
      const created = entry
      request.catch(() => {
        if (distributionCache.get(cacheKey) === created) distributionCache.delete(cacheKey)
      })
    }
    return entry.request
  }, [dataset, loadShiFields])

  const value = useMemo<ProjectDatasetContextValue>(() => ({
    resolved,
    meta,
    sourceLabel: dataset.kind === 'provided' ? '제공 자료' : '내 자료',
    rowLabel: `완전사례 ${dataset.completeRows.toLocaleString('ko-KR')}`,
    loadShiFields,
    loadDistribution,
  }), [dataset.completeRows, dataset.kind, loadDistribution, loadShiFields, meta, resolved])

  return <ProjectDatasetContext.Provider value={value}>{children}</ProjectDatasetContext.Provider>
}

export function useProjectDataset(): ProjectDatasetContextValue {
  const value = useContext(ProjectDatasetContext)
  if (!value) throw new Error('useProjectDataset must be used inside ProjectDatasetProvider')
  return value
}
