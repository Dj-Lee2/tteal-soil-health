import { INDICATOR_CATALOGS, KNOWN_INDICATORS, PROVIDED_DATASETS } from './catalog'
import { normalizeTexture } from '../observed/soil-texture'
import { countExactDuplicateRows, MIN_COMPLETE_ROWS } from './csv-import'
import { isSafeMeasurementValue } from './numeric-contract'
import type {
  AnalysisProjectRecord,
  DatasetTombstone,
  LocalDatasetRecord,
  LocalDatasetRecordV1,
  LocalDatasetRecordV2,
  LocalDatasetRecordV3,
  LocalDatasetRecordV4,
  LocalIndicatorExclusion,
  LocalIndicatorMeta,
  WorkspaceState,
} from './types'

export const WORKSPACE_STORAGE_KEY = 'soil.workspace.v2'
export const LEGACY_WORKSPACE_STORAGE_KEY = 'soil.workspace.v1'
export const LEGACY_WORKSPACE_AUTHORITY_STORAGE_KEY = 'soil.workspace.v2.authority'
export const WORKSPACE_AUTHORITY_STORAGE_KEY = 'soil.workspace.v2.commit'
/** Legacy marker value retained on its old key for pre-upgrade readers. */
export const WORKSPACE_AUTHORITY_VALUE = 'v2-authoritative'
const WORKSPACE_AUTHORITY_SCHEMA = 'soil-workspace-authority-v3'

export interface WorkspaceAuthorityManifestEntry {
  id: string
  digest: string
}

export interface WorkspaceAuthorityProjectManifestEntry extends WorkspaceAuthorityManifestEntry {
  /** Absent only on authorities written before project/dataset deletion relationships were recorded. */
  datasetId?: string
}

export interface WorkspaceAuthorityManifest {
  projects: WorkspaceAuthorityProjectManifestEntry[]
  localDatasets: WorkspaceAuthorityManifestEntry[]
  datasetTombstones: WorkspaceAuthorityManifestEntry[]
}

export interface WorkspaceAuthorityPointer {
  revision: number
  digest: string
  manifest: WorkspaceAuthorityManifest
  manifestDigest: string
}

export interface WorkspaceAuthority {
  schemaVersion: typeof WORKSPACE_AUTHORITY_SCHEMA | 'legacy' | 'invalid'
  revision: number | null
  digest: string | null
  phase: 'pending' | 'committed' | null
  manifest: WorkspaceAuthorityManifest | null
  manifestDigest: string | null
  previous: WorkspaceAuthorityPointer | null
}

export const EMPTY_WORKSPACE_STATE: WorkspaceState = {
  schemaVersion: 'soil-workspace-v2',
  revision: 0,
  projects: [],
  localDatasets: [],
  datasetTombstones: [],
}

const PROJECT_KEYS = ['schemaVersion', 'id', 'name', 'datasetId', 'createdAt', 'updatedAt'] as const
const LOCAL_DATASET_KEYS = [
  'schemaVersion',
  'id',
  'kind',
  'name',
  'createdAt',
  'analysisUnit',
  'sourceSha256',
  'contentSha256',
  'referenceContentSha256',
  'fileName',
  'landUse',
  'totalRows',
  'completeRows',
  'excludedRows',
  'exactDuplicateRows',
  'indicatorKeys',
  'values',
  'regions',
  'regionCount',
  'ignoredColumns',
] as const
const LOCAL_DATASET_V2_KEYS = [...LOCAL_DATASET_KEYS, 'indicators', 'mdsExcluded'] as const
const LOCAL_DATASET_V3_KEYS = [...LOCAL_DATASET_V2_KEYS, 'measurementMethodConfirmed'] as const
const LOCAL_DATASET_V4_KEYS = [...LOCAL_DATASET_V3_KEYS, 'textures'] as const
const INDICATOR_META_KEYS = ['key', 'displayName', 'domain', 'direction', 'source'] as const
const EXCLUSION_KEYS = ['key', 'pairKey', 'r'] as const
const GROUP_EXCLUSION_KEYS = ['key', 'groupKeys', 'r2'] as const
const KNOWN_INDICATOR_KEYS = new Set(KNOWN_INDICATORS.map((indicator) => indicator.key))
const TOMBSTONE_KEYS = ['schemaVersion', 'datasetId', 'deletedAt', 'revision'] as const
const WORKSPACE_V1_KEYS = ['schemaVersion', 'projects', 'localDatasets'] as const
const WORKSPACE_V2_KEYS = ['schemaVersion', 'revision', 'projects', 'localDatasets', 'datasetTombstones'] as const
const MAX_DATASET_TOMBSTONES = 512

function freshEmptyWorkspaceState(revision = 0): WorkspaceState {
  return { ...EMPTY_WORKSPACE_STATE, revision, projects: [], localDatasets: [], datasetTombstones: [] }
}

function plainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function hasExactKeys(record: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Object.keys(record)
  return keys.length === expected.length && keys.every((key) => expected.includes(key))
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 255
}

const PROVIDED_DATASET_IDS = new Set(PROVIDED_DATASETS.map((dataset) => dataset.id))

function validLocalDatasetId(value: unknown): value is string {
  return nonEmptyString(value) && !PROVIDED_DATASET_IDS.has(value)
}

function validProjectId(value: unknown): value is string {
  return typeof value === 'string' && /^project-[A-Za-z0-9][A-Za-z0-9_-]{0,246}$/.test(value)
}

function validRegion(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 40
}

function validTimestamp(value: unknown): value is string {
  return nonEmptyString(value) && Number.isFinite(Date.parse(value))
}

function nonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function sha256(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value)
}

function parseProject(value: unknown): AnalysisProjectRecord | null {
  if (!plainRecord(value) || !hasExactKeys(value, PROJECT_KEYS)) return null
  if (value.schemaVersion !== 'analysis-project-v1') return null
  if (!validProjectId(value.id) || !nonEmptyString(value.name) || !nonEmptyString(value.datasetId)) return null
  if (!validTimestamp(value.createdAt) || !validTimestamp(value.updatedAt)) return null
  return {
    schemaVersion: 'analysis-project-v1',
    id: value.id,
    name: value.name,
    datasetId: value.datasetId,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
  }
}

function parseIndicatorMeta(value: unknown): LocalIndicatorMeta | null {
  if (!plainRecord(value) || !hasExactKeys(value, INDICATOR_META_KEYS)) return null
  if (typeof value.key !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(value.key)) return null
  if (!nonEmptyString(value.displayName) || value.displayName.length > 80) return null
  if (value.domain !== 'physical' && value.domain !== 'chemical' && value.domain !== 'biological') return null
  if (value.direction !== 'more' && value.direction !== 'less' && value.direction !== 'optimum') return null
  if (value.source === 'catalog' && !KNOWN_INDICATOR_KEYS.has(value.key)) return null
  if (value.source === 'custom' && !/^custom_[0-9]{1,3}$/.test(value.key)) return null
  if (value.source !== 'catalog' && value.source !== 'custom') return null
  return { key: value.key, displayName: value.displayName, domain: value.domain, direction: value.direction, source: value.source }
}

function parseExclusion(value: unknown, keys: ReadonlySet<string>): LocalIndicatorExclusion | null {
  if (plainRecord(value) && hasExactKeys(value, GROUP_EXCLUSION_KEYS)) {
    if (typeof value.key !== 'string' || !keys.has(value.key)) return null
    if (!Array.isArray(value.groupKeys) || value.groupKeys.length < 2 || value.groupKeys.length > 127) return null
    if (!value.groupKeys.every((key) => typeof key === 'string' && keys.has(key) && key !== value.key)) return null
    if (new Set(value.groupKeys).size !== value.groupKeys.length) return null
    if (typeof value.r2 !== 'number' || !Number.isFinite(value.r2) || value.r2 < 0 || value.r2 > 1) return null
    return { key: value.key, groupKeys: [...value.groupKeys as string[]], r2: value.r2 }
  }
  if (!plainRecord(value) || !hasExactKeys(value, EXCLUSION_KEYS)) return null
  if (typeof value.key !== 'string' || typeof value.pairKey !== 'string' || value.key === value.pairKey) return null
  if (!keys.has(value.key) || !keys.has(value.pairKey)) return null
  if (typeof value.r !== 'number' || !Number.isFinite(value.r) || Math.abs(value.r) > 1) return null
  return { key: value.key, pairKey: value.pairKey, r: value.r }
}

function parseLocalDataset(value: unknown): LocalDatasetRecord | null {
  if (!plainRecord(value)) return null
  const v4 = value.schemaVersion === 'local-dataset-v4'
  const v3 = value.schemaVersion === 'local-dataset-v3' || v4
  const v2 = value.schemaVersion === 'local-dataset-v2' || v3
  if (!hasExactKeys(value, v4 ? LOCAL_DATASET_V4_KEYS : v3 ? LOCAL_DATASET_V3_KEYS : v2 ? LOCAL_DATASET_V2_KEYS : LOCAL_DATASET_KEYS)) return null
  if ((value.schemaVersion !== 'local-dataset-v1' && !v2) || value.kind !== 'local') return null
  if (v3 && typeof value.measurementMethodConfirmed !== 'boolean') return null
  if (!validLocalDatasetId(value.id) || !nonEmptyString(value.name) || !nonEmptyString(value.fileName)) return null
  if (value.landUse !== 'upland' && value.landUse !== 'paddy') return null
  if (value.analysisUnit !== 'independent_plot_row') return null
  if (!validTimestamp(value.createdAt) || !sha256(value.sourceSha256) || !sha256(value.contentSha256)) return null
  if (!sha256(value.referenceContentSha256)) return null
  const landUse: 'upland' | 'paddy' = value.landUse
  const expectedReference = PROVIDED_DATASETS.find((dataset) => dataset.landUse === landUse)?.referenceContentSha256
  if (value.referenceContentSha256 !== expectedReference) return null

  let indicators: LocalIndicatorMeta[] = []
  let mdsExcluded: LocalIndicatorExclusion[] = []
  let expectedKeys: string[]
  if (v2) {
    if (!Array.isArray(value.indicators) || value.indicators.length < 1 || value.indicators.length > 128) return null
    const parsedMeta = value.indicators.map(parseIndicatorMeta)
    if (parsedMeta.some((meta) => meta === null)) return null
    indicators = parsedMeta as LocalIndicatorMeta[]
    expectedKeys = indicators.map((indicator) => indicator.key)
    if (new Set(expectedKeys).size !== expectedKeys.length) return null
    const keySet = new Set(expectedKeys)
    if (!Array.isArray(value.mdsExcluded) || value.mdsExcluded.length >= expectedKeys.length) return null
    const parsedExclusions = value.mdsExcluded.map((entry) => parseExclusion(entry, keySet))
    if (parsedExclusions.some((entry) => entry === null)) return null
    mdsExcluded = parsedExclusions as LocalIndicatorExclusion[]
    const excludedKeys = new Set(mdsExcluded.map((entry) => entry.key))
    if (excludedKeys.size !== mdsExcluded.length) return null
    // 짝은 상대가, 묶음은 둘 이상이 남아 있어야 뺀 근거가 남는다.
    if (mdsExcluded.some((entry) => ('pairKey' in entry
      ? excludedKeys.has(entry.pairKey)
      : entry.groupKeys.filter((key) => !excludedKeys.has(key)).length < 2))) return null
  } else {
    expectedKeys = INDICATOR_CATALOGS[landUse].map((indicator) => indicator.key)
  }
  if (!Array.isArray(value.indicatorKeys) || value.indicatorKeys.length !== expectedKeys.length) return null
  if (!value.indicatorKeys.every((key, index) => key === expectedKeys[index])) return null

  if (!Array.isArray(value.values) || value.values.length < MIN_COMPLETE_ROWS || value.values.length > 3000) return null
  if (value.values.length <= expectedKeys.length - mdsExcluded.length) return null
  if (!value.values.every((row) => Array.isArray(row) && row.length === expectedKeys.length && row.every(isSafeMeasurementValue))) return null
  const values = value.values.map((row) => [...row] as number[])
  const textures = v4 && Array.isArray(value.textures) && value.textures.length === values.length
    ? value.textures.map((item) => item === null ? null : plainRecord(item)
      && Object.keys(item).length === 2 && normalizeTexture(item.texture) === item.texture
      && (item.clay === null || (typeof item.clay === 'number' && Number.isFinite(item.clay) && item.clay >= 0 && item.clay <= 100))
      ? { texture: item.texture as NonNullable<LocalDatasetRecordV4['textures'][number]>['texture'], clay: item.clay as number | null } : undefined)
    : undefined
  if (v4 && (!textures || textures.includes(undefined))) return null
  if (expectedKeys.some((_, column) => values.every((row) => row[column] === values[0][column]))) return null

  if (!Array.isArray(value.regions) || value.regions.length !== values.length || !value.regions.every(validRegion)) return null
  if (!Array.isArray(value.ignoredColumns) || value.ignoredColumns.length > 128 || !value.ignoredColumns.every(nonEmptyString)) return null
  if (!nonNegativeInteger(value.totalRows) || value.totalRows > 3000) return null
  if (!nonNegativeInteger(value.completeRows) || !nonNegativeInteger(value.excludedRows)) return null
  if (!nonNegativeInteger(value.exactDuplicateRows) || !nonNegativeInteger(value.regionCount)) return null
  if (value.completeRows !== values.length || value.totalRows !== value.completeRows + value.excludedRows) return null
  if (value.exactDuplicateRows !== countExactDuplicateRows(values)) return null
  if (value.regionCount !== new Set(value.regions).size) return null

  const common = {
    id: value.id,
    kind: 'local' as const,
    name: value.name,
    createdAt: value.createdAt,
    analysisUnit: 'independent_plot_row' as const,
    sourceSha256: value.sourceSha256,
    contentSha256: value.contentSha256,
    referenceContentSha256: value.referenceContentSha256,
    fileName: value.fileName,
    landUse,
    totalRows: value.totalRows,
    completeRows: value.completeRows,
    excludedRows: value.excludedRows,
    exactDuplicateRows: value.exactDuplicateRows,
    indicatorKeys: [...value.indicatorKeys] as string[],
    values,
    regions: [...value.regions] as string[],
    regionCount: value.regionCount,
    ignoredColumns: [...value.ignoredColumns] as string[],
  }
  if (v4) return { schemaVersion: 'local-dataset-v4', ...common, indicators, mdsExcluded, measurementMethodConfirmed: value.measurementMethodConfirmed as boolean, textures: textures as LocalDatasetRecordV4['textures'] }
  if (v3) return { schemaVersion: 'local-dataset-v3', ...common, indicators, mdsExcluded, measurementMethodConfirmed: value.measurementMethodConfirmed as boolean }
  if (v2) return { schemaVersion: 'local-dataset-v2', ...common, indicators, mdsExcluded }
  return { schemaVersion: 'local-dataset-v1', ...common }
}

function parseTombstone(value: unknown): DatasetTombstone | null {
  if (!plainRecord(value) || !hasExactKeys(value, TOMBSTONE_KEYS)) return null
  if (value.schemaVersion !== 'dataset-tombstone-v1') return null
  if (!validLocalDatasetId(value.datasetId)) return null
  if (!validTimestamp(value.deletedAt) || !nonNegativeInteger(value.revision)) return null
  return {
    schemaVersion: 'dataset-tombstone-v1',
    datasetId: value.datasetId,
    deletedAt: value.deletedAt,
    revision: value.revision,
  }
}

function parseWorkspaceCollections(
  projectsValue: unknown,
  localDatasetsValue: unknown,
): { projects: AnalysisProjectRecord[]; localDatasets: LocalDatasetRecord[] } | null {
  if (!Array.isArray(projectsValue) || !Array.isArray(localDatasetsValue)) return null
  const projects = projectsValue.map(parseProject)
  const localDatasets = localDatasetsValue.map(parseLocalDataset)
  if (projects.some((project) => project === null) || localDatasets.some((dataset) => dataset === null)) return null
  return {
    projects: projects as AnalysisProjectRecord[],
    localDatasets: localDatasets as LocalDatasetRecord[],
  }
}

function normalizeLegacyWorkspaceState(value: Record<string, unknown>): WorkspaceState {
  if (!hasExactKeys(value, WORKSPACE_V1_KEYS)) return freshEmptyWorkspaceState()
  if (!Array.isArray(value.projects) || !Array.isArray(value.localDatasets)) return freshEmptyWorkspaceState()

  const localIdCounts = new Map<string, number>()
  for (const candidate of value.localDatasets) {
    if (!plainRecord(candidate) || !validLocalDatasetId(candidate.id)) continue
    localIdCounts.set(candidate.id, (localIdCounts.get(candidate.id) ?? 0) + 1)
  }

  const quarantinedDatasetIds = new Set<string>()
  const localDatasets: LocalDatasetRecord[] = []
  for (const candidate of value.localDatasets) {
    const id = plainRecord(candidate) && validLocalDatasetId(candidate.id) ? candidate.id : null
    if (id && localIdCounts.get(id) !== 1) {
      quarantinedDatasetIds.add(id)
      continue
    }
    const parsed = parseLocalDataset(candidate)
    if (parsed) localDatasets.push(parsed)
    else if (id) quarantinedDatasetIds.add(id)
  }

  const localDatasetIds = new Set(localDatasets.map((dataset) => dataset.id))
  const availableDatasetIds = new Set([...PROVIDED_DATASET_IDS, ...localDatasetIds])
  const projectIdCounts = new Map<string, number>()
  for (const candidate of value.projects) {
    if (!plainRecord(candidate) || !validProjectId(candidate.id)) continue
    projectIdCounts.set(candidate.id, (projectIdCounts.get(candidate.id) ?? 0) + 1)
  }
  const projects = value.projects.flatMap((candidate) => {
    const parsed = parseProject(candidate)
    if (!parsed || projectIdCounts.get(parsed.id) !== 1 || !availableDatasetIds.has(parsed.datasetId)) return []
    return [parsed]
  })

  const dropped = localDatasets.length !== value.localDatasets.length || projects.length !== value.projects.length
  const revision = dropped ? 1 : 0
  const datasetTombstones: DatasetTombstone[] = [...quarantinedDatasetIds]
    .filter((datasetId) => !localDatasetIds.has(datasetId))
    .slice(0, 512)
    .map((datasetId) => ({
      schemaVersion: 'dataset-tombstone-v1',
      datasetId,
      deletedAt: '1970-01-01T00:00:00.000Z',
      revision,
    }))

  return {
    schemaVersion: 'soil-workspace-v2',
    revision,
    projects,
    localDatasets,
    datasetTombstones,
  }
}

export function parseWorkspaceV2State(value: unknown): WorkspaceState | null {
  if (!plainRecord(value) || value.schemaVersion !== 'soil-workspace-v2') return null
  if (!hasExactKeys(value, WORKSPACE_V2_KEYS) || !nonNegativeInteger(value.revision)) return null
  if (!Array.isArray(value.datasetTombstones) || value.datasetTombstones.length > MAX_DATASET_TOMBSTONES) return null
  const parsedTombstones = value.datasetTombstones.map(parseTombstone)
  if (parsedTombstones.some((tombstone) => tombstone === null)) return null
  const revision = value.revision
  const datasetTombstones = parsedTombstones as DatasetTombstone[]
  if (datasetTombstones.some((tombstone) => tombstone.revision > revision)) return null

  const collections = parseWorkspaceCollections(value.projects, value.localDatasets)
  if (!collections) return null
  const { projects, localDatasets } = collections
  const localDatasetIds = localDatasets.map((dataset) => dataset.id)
  const projectIds = projects.map((project) => project.id)
  const tombstoneIds = datasetTombstones.map((tombstone) => tombstone.datasetId)
  if (new Set(localDatasetIds).size !== localDatasetIds.length) return null
  if (new Set(projectIds).size !== projectIds.length) return null
  if (new Set(tombstoneIds).size !== tombstoneIds.length) return null
  if (localDatasetIds.some((id) => tombstoneIds.includes(id))) return null

  const datasetIds = new Set([...PROVIDED_DATASETS.map((dataset) => dataset.id), ...localDatasetIds])
  if (projects.some((project) => !datasetIds.has(project.datasetId) || tombstoneIds.includes(project.datasetId))) {
    return null
  }

  return {
    schemaVersion: 'soil-workspace-v2',
    revision,
    projects,
    localDatasets,
    datasetTombstones,
  }
}

export function normalizeWorkspaceState(value: unknown): WorkspaceState {
  if (!plainRecord(value)) return freshEmptyWorkspaceState()
  if (value.schemaVersion === 'soil-workspace-v1') return normalizeLegacyWorkspaceState(value)
  return parseWorkspaceV2State(value) ?? freshEmptyWorkspaceState()
}

export function parseStoredWorkspaceState(raw: string | null): WorkspaceState | null {
  if (raw === null) return null
  try {
    return parseWorkspaceV2State(JSON.parse(raw) as unknown)
  } catch {
    return null
  }
}

function canonicalJsonDigest(value: unknown): string {
  const serialized = JSON.stringify(value)
  // FNV-1a 64 over UTF-16LE, implemented as two 32-bit limbs. This is bit-for-bit
  // identical to the former BigInt loop but avoids multi-second main-thread stalls
  // for the largest supported local matrix.
  let high = 0xcbf29ce4
  let low = 0x84222325
  for (let index = 0; index < serialized.length; index += 1) {
    const codeUnit = serialized.charCodeAt(index)

    low = (low ^ (codeUnit & 0xff)) >>> 0
    let lowProduct = low * 0x1b3
    high = (
      Math.imul(high, 0x1b3)
      + Math.imul(low, 0x100)
      + Math.floor(lowProduct / 0x1_0000_0000)
    ) >>> 0
    low = lowProduct >>> 0

    low = (low ^ (codeUnit >>> 8)) >>> 0
    lowProduct = low * 0x1b3
    high = (
      Math.imul(high, 0x1b3)
      + Math.imul(low, 0x100)
      + Math.floor(lowProduct / 0x1_0000_0000)
    ) >>> 0
    low = lowProduct >>> 0
  }
  return `${high.toString(16).padStart(8, '0')}${low.toString(16).padStart(8, '0')}`
}

function workspaceStateManifestFromCanonical(canonical: WorkspaceState): WorkspaceAuthorityManifest {
  const entries = <T>(
    records: T[],
    id: (record: T) => string,
    sortById = true,
  ): WorkspaceAuthorityManifestEntry[] => {
    const manifestEntries = records.map((record) => ({ id: id(record), digest: canonicalJsonDigest(record) }))
    return sortById
      ? manifestEntries.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
      : manifestEntries
  }
  return {
    projects: canonical.projects
      .map((project) => ({
        id: project.id,
        digest: canonicalJsonDigest(project),
        datasetId: project.datasetId,
      }))
      .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)),
    // Local-dataset order determines the predecessor quarantine tombstone prepend order.
    localDatasets: entries(canonical.localDatasets, (dataset) => dataset.id, false),
    // Tombstones are a newest-first bounded queue. Preserve sequence so a fresh reader can
    // prove that a cached predecessor prepended one deletion and evicted only the oldest tail.
    datasetTombstones: entries(canonical.datasetTombstones, (tombstone) => tombstone.datasetId, false),
  }
}

function workspaceStateDigestFromCanonical(
  canonical: WorkspaceState,
): string {
  return canonicalJsonDigest(canonical)
}

export function workspaceStateDigest(state: WorkspaceState): string {
  const canonical = parseWorkspaceV2State(state) ?? state
  return workspaceStateDigestFromCanonical(canonical)
}

function sameCanonicalRecord(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function isSafeLegacyTombstoneTransition(
  committed: readonly WorkspaceAuthorityManifestEntry[],
  candidate: readonly DatasetTombstone[],
  removedDatasetIds: ReadonlySet<string>,
  candidateRevision: number,
): boolean {
  if (candidate.length > MAX_DATASET_TOMBSTONES || removedDatasetIds.size > MAX_DATASET_TOMBSTONES) return false
  if (new Set(committed.map((entry) => entry.id)).size !== committed.length) return false
  if (new Set(candidate.map((tombstone) => tombstone.datasetId)).size !== candidate.length) return false

  const removedIds = [...removedDatasetIds]
  if (removedIds.length === 0) {
    return candidate.length === committed.length
      && candidate.every((tombstone, index) => {
        const previous = committed[index]
        return previous?.id === tombstone.datasetId
          && previous.digest === canonicalJsonDigest(tombstone)
      })
  }
  if (committed.some((entry) => removedDatasetIds.has(entry.id))) return false

  const prepended = candidate.slice(0, removedIds.length)
  if (prepended.length !== removedIds.length || prepended.some((tombstone, index) => (
    tombstone.datasetId !== removedIds[index]
    || tombstone.revision !== candidateRevision
  ))) return false

  const retained = candidate.slice(removedIds.length)
  const expectedRetained = committed.slice(0, MAX_DATASET_TOMBSTONES - removedIds.length)
  return retained.length === expectedRetained.length
    && retained.every((tombstone, index) => {
      const previous = expectedRetained[index]
      return previous?.id === tombstone.datasetId
        && previous.digest === canonicalJsonDigest(tombstone)
    })
}

function projectRemovalsMatchDatasetRemovals(
  committedProjects: readonly WorkspaceAuthorityProjectManifestEntry[],
  removedProjectIds: ReadonlySet<string>,
  removedDatasetIds: ReadonlySet<string>,
): boolean {
  if (removedDatasetIds.size === 0) return true
  const projectsById = new Map(committedProjects.map((project) => [project.id, project]))
  return [...removedProjectIds].every((projectId) => {
    const datasetId = projectsById.get(projectId)?.datasetId
    return datasetId !== undefined && removedDatasetIds.has(datasetId)
  })
}

function retainedIdsPreserveOrder(
  committed: readonly { id: string }[],
  candidateIds: readonly string[],
): boolean {
  const retainedIds = new Set(candidateIds)
  const expected = committed.filter((entry) => retainedIds.has(entry.id)).map((entry) => entry.id)
  return expected.length === candidateIds.length
    && expected.every((id, index) => id === candidateIds[index])
}

/**
 * Accepts only the privacy-preserving subset of writes produced by a cached pre-upgrade tab:
 * one revision step that removes projects/local datasets and adds a matching tombstone for every removed local dataset.
 * Additions, edits, multi-revision jumps, and prior tombstone loss outside an exact full-cap rollover are rejected.
 */
export function isSafeLegacyDestructiveTransition(
  committed: WorkspaceState,
  candidate: WorkspaceState,
): boolean {
  if (!parseWorkspaceV2State(committed) || !parseWorkspaceV2State(candidate)) return false
  if (candidate.revision !== committed.revision + 1) return false

  const committedProjects = new Map(committed.projects.map((project) => [project.id, project]))
  const committedDatasets = new Map(committed.localDatasets.map((dataset) => [dataset.id, dataset]))

  if (candidate.projects.some((project) => {
    const previous = committedProjects.get(project.id)
    return !previous || !sameCanonicalRecord(previous, project)
  })) return false
  if (candidate.localDatasets.some((dataset) => {
    const previous = committedDatasets.get(dataset.id)
    return !previous || !sameCanonicalRecord(previous, dataset)
  })) return false
  if (!retainedIdsPreserveOrder(
    committed.localDatasets,
    candidate.localDatasets.map((dataset) => dataset.id),
  )) return false

  const removedProjectIds = new Set(
    committed.projects.filter((project) => !candidate.projects.some((next) => next.id === project.id)).map((project) => project.id),
  )
  const removedDatasetIds = new Set(
    committed.localDatasets.filter((dataset) => !candidate.localDatasets.some((next) => next.id === dataset.id)).map((dataset) => dataset.id),
  )
  if (removedProjectIds.size === 0 && removedDatasetIds.size === 0) return false
  if (!projectRemovalsMatchDatasetRemovals(
    committed.projects.map((project) => ({
      id: project.id,
      digest: canonicalJsonDigest(project),
      datasetId: project.datasetId,
    })),
    removedProjectIds,
    removedDatasetIds,
  )) return false

  const committedTombstoneEntries = committed.datasetTombstones
    .map((tombstone) => ({ id: tombstone.datasetId, digest: canonicalJsonDigest(tombstone) }))
  return isSafeLegacyTombstoneTransition(
    committedTombstoneEntries,
    candidate.datasetTombstones,
    removedDatasetIds,
    candidate.revision,
  )
}

function isSafeLegacyDestructiveTransitionFromPointer(
  pointer: WorkspaceAuthorityPointer,
  candidate: WorkspaceState,
): boolean {
  const parsedManifest = parseWorkspaceAuthorityManifest(pointer.manifest)
  if (!parsedManifest || !sameCanonicalRecord(parsedManifest, pointer.manifest)) return false
  if (!parseWorkspaceV2State(candidate)) return false
  if (pointer.manifestDigest !== canonicalJsonDigest(pointer.manifest)) return false
  if (candidate.revision !== pointer.revision + 1) return false

  const projectManifest = new Map(pointer.manifest.projects.map((entry) => [entry.id, entry.digest]))
  const datasetManifest = new Map(pointer.manifest.localDatasets.map((entry) => [entry.id, entry.digest]))

  const candidateProjectIds = new Set(candidate.projects.map((project) => project.id))
  const candidateDatasetIds = new Set(candidate.localDatasets.map((dataset) => dataset.id))

  if (candidate.projects.some((project) => projectManifest.get(project.id) !== canonicalJsonDigest(project))) return false
  if (candidate.localDatasets.some((dataset) => datasetManifest.get(dataset.id) !== canonicalJsonDigest(dataset))) return false
  if (!retainedIdsPreserveOrder(
    pointer.manifest.localDatasets,
    candidate.localDatasets.map((dataset) => dataset.id),
  )) return false

  const removedProjectIds = new Set(pointer.manifest.projects
    .filter((entry) => !candidateProjectIds.has(entry.id))
    .map((entry) => entry.id))
  const removedDatasetIds = new Set(pointer.manifest.localDatasets
    .filter((entry) => !candidateDatasetIds.has(entry.id))
    .map((entry) => entry.id))
  if (removedProjectIds.size === 0 && removedDatasetIds.size === 0) return false
  if (!projectRemovalsMatchDatasetRemovals(
    pointer.manifest.projects,
    removedProjectIds,
    removedDatasetIds,
  )) return false

  return isSafeLegacyTombstoneTransition(
    pointer.manifest.datasetTombstones,
    candidate.datasetTombstones,
    removedDatasetIds,
    candidate.revision,
  )
}

export function isSafeLegacyDestructiveTransitionFromAuthority(
  authority: WorkspaceAuthority,
  candidate: WorkspaceState,
): boolean {
  if (
    authority.schemaVersion !== WORKSPACE_AUTHORITY_SCHEMA
    || authority.revision === null
    || authority.digest === null
    || authority.manifest === null
    || authority.manifestDigest === null
  ) return false
  const top: WorkspaceAuthorityPointer = {
    revision: authority.revision,
    digest: authority.digest,
    manifest: authority.manifest,
    manifestDigest: authority.manifestDigest,
  }
  if (isSafeLegacyDestructiveTransitionFromPointer(top, candidate)) return true
  return authority.phase === 'pending'
    && authority.previous !== null
    && isSafeLegacyDestructiveTransitionFromPointer(authority.previous, candidate)
}

function workspaceAuthorityManifestIsValid(authority: WorkspaceAuthority): boolean {
  return authority.schemaVersion === WORKSPACE_AUTHORITY_SCHEMA
    && authority.manifest !== null
    && authority.manifestDigest === canonicalJsonDigest(authority.manifest)
}

function workspaceAuthorityPointerFromCanonical(state: WorkspaceState): WorkspaceAuthorityPointer {
  const manifest = workspaceStateManifestFromCanonical(state)
  return {
    revision: state.revision,
    digest: workspaceStateDigestFromCanonical(state),
    manifest,
    manifestDigest: canonicalJsonDigest(manifest),
  }
}

function serializeWorkspaceAuthorityFromCanonical(
  state: WorkspaceState,
  phase: 'pending' | 'committed',
  previous: WorkspaceState | null,
): string {
  const pointer = workspaceAuthorityPointerFromCanonical(state)
  return JSON.stringify({
    schemaVersion: WORKSPACE_AUTHORITY_SCHEMA,
    revision: pointer.revision,
    digest: pointer.digest,
    phase,
    manifest: pointer.manifest,
    manifestDigest: pointer.manifestDigest,
    previous: phase === 'pending' && previous ? workspaceAuthorityPointerFromCanonical(previous) : null,
  })
}

export function serializeWorkspaceAuthority(
  state: WorkspaceState,
  options: { phase?: 'pending' | 'committed'; previous?: WorkspaceState | null } = {},
): string {
  const phase = options.phase ?? 'committed'
  if (phase === 'pending' && !options.previous) throw new Error('pending authority에는 이전 작업공간이 필요합니다.')
  const canonical = parseWorkspaceV2State(state)
  if (!canonical) throw new Error('유효하지 않은 작업공간 상태는 직렬화할 수 없습니다.')
  const previous = options.previous ? parseWorkspaceV2State(options.previous) : null
  if (options.previous && !previous) throw new Error('이전 작업공간 상태가 올바르지 않습니다.')
  return serializeWorkspaceAuthorityFromCanonical(canonical, phase, previous)
}

function parseWorkspaceAuthorityManifest(value: unknown): WorkspaceAuthorityManifest | null {
  if (!plainRecord(value) || !hasExactKeys(value, ['projects', 'localDatasets', 'datasetTombstones'])) return null
  if (Array.isArray(value.datasetTombstones) && value.datasetTombstones.length > MAX_DATASET_TOMBSTONES) return null
  const parseEntries = (
    entries: unknown,
    requireSortedIds = true,
    allowProjectDatasetId = false,
  ): WorkspaceAuthorityProjectManifestEntry[] | null => {
    if (!Array.isArray(entries)) return null
    const parsed: WorkspaceAuthorityProjectManifestEntry[] = []
    const seenIds = new Set<string>()
    let priorId: string | null = null
    for (const entry of entries) {
      if (!plainRecord(entry)) return null
      const hasLegacyKeys = hasExactKeys(entry, ['id', 'digest'])
      const hasProjectKeys = allowProjectDatasetId && hasExactKeys(entry, ['id', 'digest', 'datasetId'])
      if (!hasLegacyKeys && !hasProjectKeys) return null
      if (typeof entry.id !== 'string' || entry.id.length === 0) return null
      if (typeof entry.digest !== 'string' || !/^[a-f0-9]{16}$/.test(entry.digest)) return null
      if (hasProjectKeys && !nonEmptyString(entry.datasetId)) return null
      if (seenIds.has(entry.id) || (requireSortedIds && priorId !== null && entry.id <= priorId)) return null
      parsed.push({
        id: entry.id,
        digest: entry.digest,
        ...(hasProjectKeys ? { datasetId: entry.datasetId as string } : {}),
      })
      seenIds.add(entry.id)
      priorId = entry.id
    }
    return parsed
  }
  const projects = parseEntries(value.projects, true, true)
  const localDatasets = parseEntries(value.localDatasets, false)
  const datasetTombstones = parseEntries(value.datasetTombstones, false)
  if (!projects || !localDatasets || !datasetTombstones) return null
  return { projects, localDatasets, datasetTombstones }
}

export function parseWorkspaceAuthority(raw: string | null): WorkspaceAuthority | null {
  if (raw === WORKSPACE_AUTHORITY_VALUE) {
    return { schemaVersion: 'legacy', revision: null, digest: null, phase: null, manifest: null, manifestDigest: null, previous: null }
  }
  if (raw === null) return null
  const invalid = (): WorkspaceAuthority => ({
    schemaVersion: 'invalid', revision: null, digest: null, phase: null, manifest: null, manifestDigest: null, previous: null,
  })
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!plainRecord(parsed) || !hasExactKeys(parsed, ['schemaVersion', 'revision', 'digest', 'phase', 'manifest', 'manifestDigest', 'previous'])) return invalid()
    if (parsed.schemaVersion !== WORKSPACE_AUTHORITY_SCHEMA || !nonNegativeInteger(parsed.revision)) return invalid()
    if (typeof parsed.digest !== 'string' || !/^[a-f0-9]{16}$/.test(parsed.digest)) return invalid()
    if (parsed.phase !== 'pending' && parsed.phase !== 'committed') return invalid()
    const manifest = parseWorkspaceAuthorityManifest(parsed.manifest)
    if (!manifest) return invalid()
    if (typeof parsed.manifestDigest !== 'string' || !/^[a-f0-9]{16}$/.test(parsed.manifestDigest)) return invalid()
    let previous: WorkspaceAuthorityPointer | null = null
    if (parsed.previous !== null) {
      if (!plainRecord(parsed.previous) || !hasExactKeys(parsed.previous, ['revision', 'digest', 'manifest', 'manifestDigest'])) return invalid()
      if (!nonNegativeInteger(parsed.previous.revision)) return invalid()
      if (typeof parsed.previous.digest !== 'string' || !/^[a-f0-9]{16}$/.test(parsed.previous.digest)) return invalid()
      const previousManifest = parseWorkspaceAuthorityManifest(parsed.previous.manifest)
      if (!previousManifest) return invalid()
      if (typeof parsed.previous.manifestDigest !== 'string' || !/^[a-f0-9]{16}$/.test(parsed.previous.manifestDigest)) return invalid()
      previous = {
        revision: parsed.previous.revision,
        digest: parsed.previous.digest,
        manifest: previousManifest,
        manifestDigest: parsed.previous.manifestDigest,
      }
    }
    if ((parsed.phase === 'committed' && previous !== null) || (parsed.phase === 'pending' && previous === null)) return invalid()
    return {
      schemaVersion: WORKSPACE_AUTHORITY_SCHEMA,
      revision: parsed.revision,
      digest: parsed.digest,
      phase: parsed.phase,
      manifest,
      manifestDigest: parsed.manifestDigest,
      previous,
    }
  } catch {
    return invalid()
  }
}

export function parseWorkspaceCommitAuthority(raw: string | null): WorkspaceAuthority | null {
  const authority = parseWorkspaceAuthority(raw)
  if (authority?.schemaVersion !== 'legacy') return authority
  return { schemaVersion: 'invalid', revision: null, digest: null, phase: null, manifest: null, manifestDigest: null, previous: null }
}

export function workspaceAuthorityMatchesState(authority: WorkspaceAuthority, state: WorkspaceState): boolean {
  return authority.schemaVersion === 'legacy'
    || (authority.revision === state.revision && authority.digest === workspaceStateDigest(state))
}

export function workspaceAuthorityPreviousMatchesState(authority: WorkspaceAuthority, state: WorkspaceState): boolean {
  return authority.schemaVersion === WORKSPACE_AUTHORITY_SCHEMA
    && authority.phase === 'pending'
    && authority.previous?.revision === state.revision
    && authority.previous.digest === workspaceStateDigest(state)
}

type ReadableStorage = Pick<Storage, 'getItem'>

export interface WorkspaceLoadResult {
  state: WorkspaceState
  source: 'v2' | 'v1' | 'authority' | 'empty' | 'invalid'
  preserveLegacy: boolean
  authority: WorkspaceAuthority | null
  canPersist: boolean
  /** Exact untrusted v2 value that may be compare-and-removed without touching a newer writer. */
  rejectedCurrent?: string
  rejectedCommitRaw?: string | null
  rejectedLegacyAuthorityRaw?: string | null
}

function authoritySyntheticState(authority: WorkspaceAuthority): WorkspaceState {
  if (authority.phase === 'pending' && authority.previous) {
    const previousEmpty = freshEmptyWorkspaceState(authority.previous.revision)
    if (authority.previous.digest === workspaceStateDigest(previousEmpty)) return previousEmpty
  }
  return freshEmptyWorkspaceState(authority.revision ?? 0)
}

export function loadWorkspaceStateWithMetadata(storage: ReadableStorage = window.localStorage): WorkspaceLoadResult {
  try {
    const commitRaw = storage.getItem(WORKSPACE_AUTHORITY_STORAGE_KEY)
    const legacyAuthorityRaw = storage.getItem(LEGACY_WORKSPACE_AUTHORITY_STORAGE_KEY)
    const authority = commitRaw === null
      ? parseWorkspaceAuthority(legacyAuthorityRaw)
      : parseWorkspaceCommitAuthority(commitRaw)
    const currentRaw = storage.getItem(WORKSPACE_STORAGE_KEY)
    if (currentRaw !== null) {
      const current = parseStoredWorkspaceState(currentRaw)
      if (current) {
        const safeLegacyDeletion = authority
          ? isSafeLegacyDestructiveTransitionFromAuthority(authority, current)
          : false
        if (
          authority
          && authority.schemaVersion !== 'legacy'
          && !workspaceAuthorityMatchesState(authority, current)
          && !workspaceAuthorityPreviousMatchesState(authority, current)
          && !safeLegacyDeletion
        ) {
          return {
            // Never project an unbound payload after an explicit authority commit: it may be a
            // stale resurrection. A newer predecessor payload remains byte-preserved below and
            // mutations stay blocked, so a cached predecessor tab can still recover/export it.
            state: authoritySyntheticState(authority),
            source: 'authority',
            preserveLegacy: false,
            authority,
            canPersist: false,
            ...(!workspaceAuthorityManifestIsValid(authority) ? {} : {
              rejectedCurrent: currentRaw,
              rejectedCommitRaw: commitRaw,
              rejectedLegacyAuthorityRaw: legacyAuthorityRaw,
            }),
          }
        }
        return { state: current, source: 'v2', preserveLegacy: false, authority, canPersist: true }
      }
      if (authority) {
        return {
          state: authoritySyntheticState(authority),
          source: 'invalid',
          preserveLegacy: false,
          authority,
          canPersist: false,
          ...(!workspaceAuthorityManifestIsValid(authority) ? {} : {
            rejectedCurrent: currentRaw,
            rejectedCommitRaw: commitRaw,
            rejectedLegacyAuthorityRaw: legacyAuthorityRaw,
          }),
        }
      }
      return {
        state: freshEmptyWorkspaceState(),
        source: 'invalid',
        preserveLegacy: true,
        authority: null,
        canPersist: false,
      }
    }
    if (authority) {
      return {
        state: authoritySyntheticState(authority),
        source: 'authority',
        preserveLegacy: false,
        authority,
        canPersist: false,
      }
    }
    const legacy = storage.getItem(LEGACY_WORKSPACE_STORAGE_KEY)
    if (!legacy) {
      return { state: freshEmptyWorkspaceState(), source: 'empty', preserveLegacy: false, authority: null, canPersist: true }
    }
    const parsed = JSON.parse(legacy) as unknown
    const state = normalizeWorkspaceState(parsed)
    const hadRecords = plainRecord(parsed)
      && parsed.schemaVersion === 'soil-workspace-v1'
      && ((Array.isArray(parsed.projects) && parsed.projects.length > 0)
        || (Array.isArray(parsed.localDatasets) && parsed.localDatasets.length > 0))
    const recoveredSomething = state.projects.length > 0 || state.localDatasets.length > 0 || state.datasetTombstones.length > 0
    return {
      state,
      source: 'v1',
      preserveLegacy: hadRecords && !recoveredSomething,
      authority: null,
      canPersist: true,
    }
  } catch {
    return {
      state: freshEmptyWorkspaceState(),
      source: 'invalid',
      preserveLegacy: true,
      authority: null,
      canPersist: false,
    }
  }
}

export function loadWorkspaceState(storage: ReadableStorage = window.localStorage): WorkspaceState {
  return loadWorkspaceStateWithMetadata(storage).state
}

export function saveWorkspaceState(
  state: WorkspaceState,
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = window.localStorage,
  previousState?: WorkspaceState,
): void {
  const canonical = parseWorkspaceV2State(state)
  if (!canonical) throw new Error('유효하지 않은 작업공간 상태는 저장할 수 없습니다.')
  const serialized = JSON.stringify(canonical)
  const currentRaw = storage.getItem(WORKSPACE_STORAGE_KEY)
  const current = parseStoredWorkspaceState(currentRaw)
  if (current && canonical.revision < current.revision) {
    throw new Error('현재 작업공간보다 이전 revision은 저장할 수 없습니다.')
  }
  if (current && canonical.revision === current.revision && JSON.stringify(current) !== serialized) {
    throw new Error('동일 revision의 다른 작업공간 상태는 덮어쓸 수 없습니다.')
  }
  const explicitPrevious = previousState ? parseWorkspaceV2State(previousState) : null
  if (previousState && !explicitPrevious) throw new Error('이전 작업공간 상태가 올바르지 않습니다.')
  const previous = explicitPrevious ?? current
  const sameAsCurrent = currentRaw === serialized
  const committed = serializeWorkspaceAuthorityFromCanonical(canonical, 'committed', null)

  if (sameAsCurrent) {
    // The marker can be finalized first because the existing payload already has the same
    // canonical revision/digest; a crash cannot strand either generation.
    storage.setItem(WORKSPACE_AUTHORITY_STORAGE_KEY, committed)
    storage.setItem(WORKSPACE_STORAGE_KEY, serialized)
  } else if (previous) {
    const priorCommitRaw = storage.getItem(WORKSPACE_AUTHORITY_STORAGE_KEY)
    const pending = serializeWorkspaceAuthorityFromCanonical(canonical, 'pending', previous)
    storage.setItem(WORKSPACE_AUTHORITY_STORAGE_KEY, pending)
    try {
      storage.setItem(WORKSPACE_STORAGE_KEY, serialized)
    } catch (error) {
      try {
        if (priorCommitRaw === null) storage.removeItem(WORKSPACE_AUTHORITY_STORAGE_KEY)
        else storage.setItem(WORKSPACE_AUTHORITY_STORAGE_KEY, priorCommitRaw)
      } catch (rollbackError) {
        // The pending marker still binds the untouched previous v2, so even a failed marker
        // rollback remains recoverable and must not delete or rewrite that payload.
        throw new AggregateError(
          [error, rollbackError],
          'Workspace payload write and pending-marker rollback both failed.',
          { cause: rollbackError },
        )
      }
      throw error
    }
    try {
      storage.setItem(WORKSPACE_AUTHORITY_STORAGE_KEY, committed)
    } catch {
      // pending + matching new v2 is a valid journal state and will be finalized on next load.
    }
  } else {
    // First install/migration has no prior v2 to preserve. Publishing the payload first means
    // either the old legacy source or the complete new payload survives an interruption.
    storage.setItem(WORKSPACE_STORAGE_KEY, serialized)
    storage.setItem(WORKSPACE_AUTHORITY_STORAGE_KEY, committed)
  }

  try {
    storage.setItem(LEGACY_WORKSPACE_AUTHORITY_STORAGE_KEY, WORKSPACE_AUTHORITY_VALUE)
    storage.removeItem(LEGACY_WORKSPACE_STORAGE_KEY)
  } catch {
    // The v2 payload and structured commit are already durable. Reporting failure here would
    // invite a retry that duplicates user data; these writes only maintain pre-v3 compatibility.
  }
}

function randomId(prefix: string): string {
  const suffix = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  return `${prefix}-${suffix}`
}

export function createProjectRecord(
  datasetId: string,
  name: string,
  options: { id?: string; now?: string } = {},
): AnalysisProjectRecord {
  const now = options.now ?? new Date().toISOString()
  const id = options.id ?? randomId('project')
  if (!validProjectId(id)) throw new Error('프로젝트 ID 형식이 올바르지 않습니다.')
  return {
    schemaVersion: 'analysis-project-v1',
    id,
    name: name.trim() || '새 토양건강성 분석',
    datasetId,
    createdAt: now,
    updatedAt: now,
  }
}

type LocalDatasetInputV4 = Omit<LocalDatasetRecordV4, 'schemaVersion' | 'kind' | 'id' | 'createdAt'>
type LocalDatasetInputV3 = Omit<LocalDatasetRecordV3, 'schemaVersion' | 'kind' | 'id' | 'createdAt'>
type LocalDatasetInputV2 = Omit<LocalDatasetRecordV2, 'schemaVersion' | 'kind' | 'id' | 'createdAt'>
type LocalDatasetInputV1 = Omit<LocalDatasetRecordV1, 'schemaVersion' | 'kind' | 'id' | 'createdAt'>

/**
 * 업로드 시 측정법 확인값을 명시하면 v3로 만든다. 확인값 없이 부르는 옛 호출은 v2,
 * 지표 메타가 없는 이전 형식은 v1로 유지해 기존 자료와 해시를 재현한다.
 */
export function createLocalDatasetRecord(input: LocalDatasetInputV4, options?: { id?: string; now?: string }): LocalDatasetRecordV4
export function createLocalDatasetRecord(input: LocalDatasetInputV3, options?: { id?: string; now?: string }): LocalDatasetRecordV3
export function createLocalDatasetRecord(input: LocalDatasetInputV2, options?: { id?: string; now?: string }): LocalDatasetRecordV2
export function createLocalDatasetRecord(input: LocalDatasetInputV1, options?: { id?: string; now?: string }): LocalDatasetRecordV1
export function createLocalDatasetRecord(
  input: LocalDatasetInputV1 | LocalDatasetInputV2 | LocalDatasetInputV3 | LocalDatasetInputV4,
  options: { id?: string; now?: string } = {},
): LocalDatasetRecord {
  const meta = { kind: 'local' as const, id: options.id ?? randomId('dataset'), createdAt: options.now ?? new Date().toISOString() }
  if ('textures' in input && input.textures !== undefined) return { ...input, schemaVersion: 'local-dataset-v4', measurementMethodConfirmed: 'measurementMethodConfirmed' in input ? input.measurementMethodConfirmed! : false, textures: input.textures, ...meta }
  if ('measurementMethodConfirmed' in input) return { ...input, schemaVersion: 'local-dataset-v3', ...meta }
  if ('indicators' in input) return { ...input, schemaVersion: 'local-dataset-v2', ...meta }
  return { ...input, schemaVersion: 'local-dataset-v1', ...meta }
}
