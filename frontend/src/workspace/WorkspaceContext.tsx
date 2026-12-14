import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { PROVIDED_DATASETS, providedDatasetById } from './catalog'
import { hasValidLocalDatasetContent } from './hash'
import {
  EMPTY_WORKSPACE_STATE,
  LEGACY_WORKSPACE_AUTHORITY_STORAGE_KEY,
  LEGACY_WORKSPACE_STORAGE_KEY,
  WORKSPACE_AUTHORITY_STORAGE_KEY,
  WORKSPACE_AUTHORITY_VALUE,
  WORKSPACE_STORAGE_KEY,
  createLocalDatasetRecord,
  createProjectRecord,
  isSafeLegacyDestructiveTransition,
  loadWorkspaceStateWithMetadata,
  parseStoredWorkspaceState,
  parseWorkspaceV2State,
  parseWorkspaceAuthority,
  parseWorkspaceCommitAuthority,
  saveWorkspaceState,
  serializeWorkspaceAuthority,
  workspaceAuthorityMatchesState,
  workspaceAuthorityPreviousMatchesState,
  workspaceStateDigest,
  type WorkspaceAuthority,
} from './store'
import { projectScopedStorageKeys } from './project-storage'
import { uniqueProjectName } from './project-name'
import { evictLocalDatasetCaches } from './ProjectDatasetContext'
import type {
  AnalysisProjectRecord,
  LocalDatasetRecord,
  ParsedLocalDataset,
  WorkspaceDataset,
  WorkspaceState,
} from './types'

const LEGACY_PROJECTS: Record<string, AnalysisProjectRecord> = {
  'observed-upland': {
    schemaVersion: 'analysis-project-v1',
    id: 'observed-upland',
    name: '전국 유기농 밭 연구자료',
    datasetId: 'provided-upland-v1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  'observed-paddy': {
    schemaVersion: 'analysis-project-v1',
    id: 'observed-paddy',
    name: '전국 유기농 논 연구자료',
    datasetId: 'provided-paddy-v1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
}

export interface ResolvedProject {
  project: AnalysisProjectRecord
  dataset: WorkspaceDataset
  legacy: boolean
}

interface WorkspaceContextValue {
  state: WorkspaceState
  providedDatasets: typeof PROVIDED_DATASETS
  projects: AnalysisProjectRecord[]
  localDatasets: LocalDatasetRecord[]
  createProject: (datasetId: string, name?: string) => Promise<AnalysisProjectRecord>
  createLocalDatasetProject: (
    parsed: ParsedLocalDataset,
    datasetName: string,
    projectName: string,
    sourceSha256: string,
    contentSha256: string,
    measurementMethodConfirmed?: boolean,
    commitGuard?: () => boolean,
  ) => Promise<{ dataset: LocalDatasetRecord; project: AnalysisProjectRecord }>
  removeLocalDataset: (datasetId: string) => Promise<void>
  /** 프로젝트 하나만 지운다. 자료(올린 파일·제공 자료)는 그대로 둔다. 지웠으면 true. */
  removeProject: (projectId: string) => Promise<boolean>
  /** 프로젝트 이름만 바꾼다(설정·저장 평가체계는 프로젝트 ID에 묶여 그대로). 바꿨으면 true. */
  renameProject: (projectId: string, name: string) => Promise<boolean>
  resolveProject: (projectId: string) => ResolvedProject | null
  datasetById: (datasetId: string) => WorkspaceDataset | null
  storageKey: string
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null)

/** 프로젝트 이름 길이 상한 — 새 분석 화면 입력칸(maxLength 100)과 같다. */
export const PROJECT_NAME_MAX = 100

function emptyWorkspaceState(): WorkspaceState {
  return { ...EMPTY_WORKSPACE_STATE, projects: [], localDatasets: [], datasetTombstones: [] }
}

function datasetIn(state: WorkspaceState, datasetId: string): WorkspaceDataset | null {
  return providedDatasetById(datasetId) ?? state.localDatasets.find((dataset) => dataset.id === datasetId) ?? null
}

function evictSupersededLocalDatasets(previous: WorkspaceState, next: WorkspaceState): void {
  const nextById = new Map(next.localDatasets.map((dataset) => [dataset.id, dataset]))
  evictLocalDatasetCaches(previous.localDatasets
    .filter((dataset) => {
      const replacement = nextById.get(dataset.id)
      return !replacement
        || replacement.sourceSha256 !== dataset.sourceSha256
        || replacement.contentSha256 !== dataset.contentSha256
    })
    .map((dataset) => dataset.id))
}

function fallbackCanSupersede(
  authority: WorkspaceAuthority | null,
  current: WorkspaceState | null,
  currentRaw: string | null | undefined,
  fallback: WorkspaceState,
): boolean {
  if (!authority) return false
  if (currentRaw === undefined) return false
  // A missing key may be repaired from authenticated cache. A present-but-unparseable payload is
  // untrusted evidence that must remain byte-identical for predecessor recovery/export.
  if (currentRaw !== null && current === null) return false
  if (authority.schemaVersion === 'legacy') {
    return current === null || fallback.revision > current.revision
  }
  const fallbackIsBound = workspaceAuthorityMatchesState(authority, fallback)
    || workspaceAuthorityPreviousMatchesState(authority, fallback)
  if (!fallbackIsBound) return false
  if (current === null) return true
  // Never overwrite an unbound payload automatically. Cached predecessor writers do not honor
  // the current mutation lock, so compare-then-write/remove has an unavoidable TOCTOU window.
  return false
}

interface WorkspaceStorageSnapshot {
  current: string | null
  legacy: string | null
  authority: string | null
  legacyAuthority: string | null
}

function workspaceStorageSnapshot(storage: Pick<Storage, 'getItem'>): WorkspaceStorageSnapshot {
  return {
    current: storage.getItem(WORKSPACE_STORAGE_KEY),
    legacy: storage.getItem(LEGACY_WORKSPACE_STORAGE_KEY),
    authority: storage.getItem(WORKSPACE_AUTHORITY_STORAGE_KEY),
    legacyAuthority: storage.getItem(LEGACY_WORKSPACE_AUTHORITY_STORAGE_KEY),
  }
}

function sameWorkspaceStorageSnapshot(left: WorkspaceStorageSnapshot, right: WorkspaceStorageSnapshot): boolean {
  return left.current === right.current
    && left.legacy === right.legacy
    && left.authority === right.authority
    && left.legacyAuthority === right.legacyAuthority
}

function isAuthoritativeLegacyDeletion(
  authority: WorkspaceAuthority | null,
  fallback: WorkspaceState,
  candidate: WorkspaceState | null,
): candidate is WorkspaceState {
  return candidate !== null
    && authority !== null
    && authority.schemaVersion !== 'legacy'
    && (workspaceAuthorityMatchesState(authority, fallback)
      || workspaceAuthorityPreviousMatchesState(authority, fallback))
    && isSafeLegacyDestructiveTransition(fallback, candidate)
}

function readWorkspaceAuthority(): WorkspaceAuthority | null {
  const commitRaw = window.localStorage.getItem(WORKSPACE_AUTHORITY_STORAGE_KEY)
  return commitRaw === null
    ? parseWorkspaceAuthority(window.localStorage.getItem(LEGACY_WORKSPACE_AUTHORITY_STORAGE_KEY))
    : parseWorkspaceCommitAuthority(commitRaw)
}

function workspaceStateIsWritable(state: WorkspaceState): boolean {
  try {
    const authority = readWorkspaceAuthority()
    if (authority?.schemaVersion === 'invalid') return false
    const storedRaw = window.localStorage.getItem(WORKSPACE_STORAGE_KEY)
    const stored = parseStoredWorkspaceState(storedRaw)
    const sameAsRequested = stored !== null
      && stored.revision === state.revision
      && workspaceStateDigest(stored) === workspaceStateDigest(state)
    if (!authority || authority.schemaVersion === 'legacy') return sameAsRequested
    const stateIsBound = workspaceAuthorityMatchesState(authority, state)
      || workspaceAuthorityPreviousMatchesState(authority, state)
    if (!stateIsBound) return false
    if (sameAsRequested) return true
    // Without a v2 mirror, only a truly empty bound state is fully reconstructable from its digest.
    return storedRaw === null
      && stored === null
      && state.projects.length === 0
      && state.localDatasets.length === 0
      && state.datasetTombstones.length === 0
  } catch {
    return false
  }
}

async function verifiedWorkspaceState(authoritativeFallback?: WorkspaceState, retry = 0): Promise<WorkspaceState> {
  let observedStorageSnapshot: WorkspaceStorageSnapshot | null = null
  try { observedStorageSnapshot = workspaceStorageSnapshot(window.localStorage) } catch { /* storage may be unavailable */ }
  let observedAuthority: WorkspaceAuthority | null = null
  let observedCurrentRaw: string | null | undefined
  let observedCurrent: WorkspaceState | null = null
  if (authoritativeFallback) {
    try {
      observedAuthority = readWorkspaceAuthority()
      observedCurrentRaw = window.localStorage.getItem(WORKSPACE_STORAGE_KEY)
      observedCurrent = parseStoredWorkspaceState(observedCurrentRaw)
    } catch { /* storage may be unavailable */ }
  }
  const loadedResult = loadWorkspaceStateWithMetadata()
  const loaded = loadedResult.state
  const storageChangedSinceLoad = () => {
    if (!observedStorageSnapshot) return false
    try {
      return !sameWorkspaceStorageSnapshot(observedStorageSnapshot, workspaceStorageSnapshot(window.localStorage))
    } catch {
      return true
    }
  }
  const retryLatestStorage = () => {
    if (retry >= 3) throw new Error('작업공간 검증 중 저장소가 반복해서 변경되었습니다.')
    return verifiedWorkspaceState(authoritativeFallback, retry + 1)
  }

  if (
    authoritativeFallback
    && isAuthoritativeLegacyDeletion(observedAuthority, authoritativeFallback, observedCurrent)
  ) {
    const candidateChecks = await Promise.all(observedCurrent.localDatasets.map(hasValidLocalDatasetContent))
    if (candidateChecks.every(Boolean)) {
      try {
        const latestAuthority = readWorkspaceAuthority()
        const latestCurrent = parseStoredWorkspaceState(window.localStorage.getItem(WORKSPACE_STORAGE_KEY))
        if (isAuthoritativeLegacyDeletion(latestAuthority, authoritativeFallback, latestCurrent)) {
          try { saveWorkspaceState(latestCurrent, window.localStorage, authoritativeFallback) } catch { /* retry on next refresh */ }
          return latestCurrent
        }
      } catch { /* storage may be unavailable */ }
    }
  }

  // The versioned marker binds the committed revision to its state digest. This permits a verified
  // same-revision peer to repair missing v2, while an unbound payload is never overwritten.
  if (
    authoritativeFallback
    && fallbackCanSupersede(observedAuthority, observedCurrent, observedCurrentRaw, authoritativeFallback)
  ) {
    const fallbackChecks = await Promise.all(authoritativeFallback.localDatasets.map(hasValidLocalDatasetContent))
    if (fallbackChecks.every(Boolean)) {
      try {
        const latestAuthority = readWorkspaceAuthority()
        const latestCurrentRaw = window.localStorage.getItem(WORKSPACE_STORAGE_KEY)
        const latestCurrent = parseStoredWorkspaceState(latestCurrentRaw)
        if (fallbackCanSupersede(latestAuthority, latestCurrent, latestCurrentRaw, authoritativeFallback)) {
          saveWorkspaceState(authoritativeFallback)
          return authoritativeFallback
        }
      } catch { /* storage may be unavailable */ }
    }
  }

  if (
    authoritativeFallback
    && observedAuthority
    && observedCurrentRaw !== undefined
    && observedCurrentRaw !== null
    && (workspaceAuthorityMatchesState(observedAuthority, authoritativeFallback)
      || workspaceAuthorityPreviousMatchesState(observedAuthority, authoritativeFallback))
    && (observedCurrent === null
      || (!workspaceAuthorityMatchesState(observedAuthority, observedCurrent)
        && !workspaceAuthorityPreviousMatchesState(observedAuthority, observedCurrent)))
  ) {
    const fallbackChecks = await Promise.all(authoritativeFallback.localDatasets.map(hasValidLocalDatasetContent))
    if (fallbackChecks.every(Boolean)) {
      if (storageChangedSinceLoad()) return retryLatestStorage()
      // Keep rendering the last verified authority-bound state, but preserve the unbound raw
      // payload in place. Mutations remain blocked until storage is bound again.
      return authoritativeFallback
    }
  }

  const checks = await Promise.all(loaded.localDatasets.map(hasValidLocalDatasetContent))
  if (storageChangedSinceLoad()) return retryLatestStorage()
  if (checks.every(Boolean)) {
    try {
      const current = window.localStorage.getItem(WORKSPACE_STORAGE_KEY)
      const legacyExists = window.localStorage.getItem(LEGACY_WORKSPACE_STORAGE_KEY) !== null
      const authority = window.localStorage.getItem(WORKSPACE_AUTHORITY_STORAGE_KEY)
      const legacyAuthority = window.localStorage.getItem(LEGACY_WORKSPACE_AUTHORITY_STORAGE_KEY)
      if (
        loadedResult.canPersist
        && !loadedResult.preserveLegacy
        && (
          current !== JSON.stringify(loaded)
          || legacyExists
          || authority !== serializeWorkspaceAuthority(loaded)
          || legacyAuthority !== WORKSPACE_AUTHORITY_VALUE
        )
      ) {
        saveWorkspaceState(loaded)
      }
    } catch { /* storage may be unavailable */ }
    return loaded
  }

  const nextRevision = loaded.revision + 1
  const invalidIds = new Set(
    loaded.localDatasets.filter((_, index) => !checks[index]).map((dataset) => dataset.id),
  )
  const repaired: WorkspaceState = {
    ...loaded,
    revision: nextRevision,
    projects: loaded.projects.filter((project) => !invalidIds.has(project.datasetId)),
    localDatasets: loaded.localDatasets.filter((_, index) => checks[index]),
    datasetTombstones: [
      ...Array.from(invalidIds, (datasetId) => ({
        schemaVersion: 'dataset-tombstone-v1' as const,
        datasetId,
        deletedAt: new Date().toISOString(),
        revision: nextRevision,
      })),
      ...loaded.datasetTombstones.filter((tombstone) => !invalidIds.has(tombstone.datasetId)),
    ].slice(0, 512),
  }
  try { saveWorkspaceState(repaired, window.localStorage, loaded) } catch { /* storage may be unavailable */ }
  return repaired
}

const WORKSPACE_LOCK_NAME = `${WORKSPACE_STORAGE_KEY}.mutation`
let fallbackWorkspaceLock: Promise<void> = Promise.resolve()

async function withWorkspaceLock<T>(operation: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    return navigator.locks.request(WORKSPACE_LOCK_NAME, { mode: 'exclusive' }, operation)
  }

  if (import.meta.env.MODE !== 'test') {
    throw new Error('지원하지 않는 브라우저입니다. 최신 브라우저에서 다시 시도해 주세요.')
  }

  const previous = fallbackWorkspaceLock
  let release = () => {}
  fallbackWorkspaceLock = new Promise<void>((resolve) => { release = resolve })
  await previous
  try {
    return await operation()
  } finally {
    release()
  }
}

interface WorkspaceMutation<T> {
  state: WorkspaceState
  result: T
  changed?: boolean
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<WorkspaceState | null>(null)
  const stateRef = useRef<WorkspaceState>(emptyWorkspaceState())
  const hasVerifiedState = useRef(false)
  const verificationId = useRef(0)

  useEffect(() => {
    let active = true
    const refresh = () => {
      const id = verificationId.current + 1
      verificationId.current = id
      const fallback = hasVerifiedState.current ? stateRef.current : undefined
      void withWorkspaceLock(() => verifiedWorkspaceState(fallback))
        .then((next) => {
          if (!active || id !== verificationId.current) return
          hasVerifiedState.current = true
          evictSupersededLocalDatasets(stateRef.current, next)
          stateRef.current = next
          setState(next)
        })
        .catch(() => {
          if (!active || id !== verificationId.current) return
          const empty = emptyWorkspaceState()
          hasVerifiedState.current = true
          evictSupersededLocalDatasets(stateRef.current, empty)
          stateRef.current = empty
          setState(empty)
        })
    }
    const onStorage = (event: StorageEvent) => {
      if (
        event.key === WORKSPACE_STORAGE_KEY
        || event.key === LEGACY_WORKSPACE_STORAGE_KEY
        || event.key === WORKSPACE_AUTHORITY_STORAGE_KEY
        || event.key === LEGACY_WORKSPACE_AUTHORITY_STORAGE_KEY
        || event.key === null
      ) refresh()
    }
    refresh()
    window.addEventListener('storage', onStorage)
    return () => {
      active = false
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  const publish = useCallback((next: WorkspaceState) => {
    verificationId.current += 1
    hasVerifiedState.current = true
    evictSupersededLocalDatasets(stateRef.current, next)
    stateRef.current = next
    setState(next)
  }, [])

  const mutateWorkspace = useCallback(async <T,>(mutation: (current: WorkspaceState, nextRevision: number) => WorkspaceMutation<T>) => {
    try {
      const outcome = await withWorkspaceLock(async () => {
        const current = await verifiedWorkspaceState(hasVerifiedState.current ? stateRef.current : undefined)
        if (!workspaceStateIsWritable(current)) {
          throw new Error('저장된 작업공간을 확인할 수 없어 변경을 중단했습니다. 다른 탭을 닫지 말고 페이지를 새로고침해 주세요.')
        }
        const nextRevision = current.revision + 1
        const requested = mutation(current, nextRevision)
        if (requested.changed === false) return { state: current, result: requested.result }
        const next: WorkspaceState = {
          ...requested.state,
          schemaVersion: 'soil-workspace-v2',
          revision: nextRevision,
        }
        const canonicalNext = parseWorkspaceV2State(next)
        if (!canonicalNext) throw new Error('변경된 작업공간 상태가 올바르지 않습니다.')
        saveWorkspaceState(canonicalNext, window.localStorage, current)
        return { state: canonicalNext, result: requested.result }
      })
      publish(outcome.state)
      return outcome.result
    } catch (error) {
      try {
        const current = await withWorkspaceLock(() => verifiedWorkspaceState(hasVerifiedState.current ? stateRef.current : undefined))
        publish(current)
      } catch { /* preserve the original mutation failure */ }
      throw error
    }
  }, [publish])

  const createProject = useCallback(async (datasetId: string, name?: string) => {
    return mutateWorkspace((current) => {
      const dataset = datasetIn(current, datasetId)
      if (!dataset) throw new Error('선택한 데이터를 찾을 수 없습니다.')
      const project = createProjectRecord(datasetId, uniqueProjectName(name ?? `${dataset.name} 분석`, current.projects.map((item) => item.name)))
      return { state: { ...current, projects: [project, ...current.projects] }, result: project }
    })
  }, [mutateWorkspace])

  const createLocalDatasetProject = useCallback(async (
    parsed: ParsedLocalDataset,
    datasetName: string,
    projectName: string,
    sourceSha256: string,
    contentSha256: string,
    measurementMethodConfirmed?: boolean,
    commitGuard?: () => boolean,
  ) => {
    const referenceContentSha256 = PROVIDED_DATASETS.find((dataset) => dataset.landUse === parsed.landUse)?.referenceContentSha256
    if (!referenceContentSha256) throw new Error('현재 논·밭 기준 아티팩트를 찾을 수 없습니다.')
    const dataset = createLocalDatasetRecord({
      ...parsed,
      ...(measurementMethodConfirmed !== undefined ? { measurementMethodConfirmed } : {}),
      name: datasetName.trim() || parsed.fileName.replace(/\.[^.]+$/, '') || '내 토양 데이터',
      analysisUnit: 'independent_plot_row',
      sourceSha256,
      contentSha256,
      referenceContentSha256,
    })
    const projectBaseName = projectName || `${dataset.name} 분석`
    return mutateWorkspace((current) => {
      if (commitGuard && !commitGuard()) throw new Error('파일 선택이 변경되어 이전 저장을 취소했습니다.')
      const project = createProjectRecord(dataset.id, uniqueProjectName(projectBaseName, current.projects.map((item) => item.name)))
      if (current.datasetTombstones.some((tombstone) => tombstone.datasetId === dataset.id)) {
        throw new Error('삭제 이력과 충돌하는 데이터 ID입니다. 파일을 다시 선택해 주세요.')
      }
      return {
        state: {
          ...current,
          localDatasets: [dataset, ...current.localDatasets],
          projects: [project, ...current.projects],
        },
        result: { dataset, project },
      }
    })
  }, [mutateWorkspace])

  const removeLocalDataset = useCallback(async (datasetId: string) => {
    const removedProjectIds = await mutateWorkspace<string[]>((current, nextRevision) => {
      if (!current.localDatasets.some((dataset) => dataset.id === datasetId)) {
        return { state: current, result: [] as string[], changed: false }
      }
      const projectIds = current.projects
        .filter((project) => project.datasetId === datasetId)
        .map((project) => project.id)
      return {
        state: {
          ...current,
          localDatasets: current.localDatasets.filter((dataset) => dataset.id !== datasetId),
          projects: current.projects.filter((project) => project.datasetId !== datasetId),
          datasetTombstones: [
            {
              schemaVersion: 'dataset-tombstone-v1' as const,
              datasetId,
              deletedAt: new Date().toISOString(),
              revision: nextRevision,
            },
            ...current.datasetTombstones.filter((tombstone) => tombstone.datasetId !== datasetId),
          ].slice(0, 512),
        },
        result: projectIds,
      }
    })
    try {
      for (const projectId of removedProjectIds) {
        for (const key of projectScopedStorageKeys(projectId)) window.localStorage.removeItem(key)
      }
    } catch {
      /* workspace rows are gone; scoped preferences are best-effort cleanup */
    }
  }, [mutateWorkspace])

  const renameProject = useCallback(async (projectId: string, name: string) => {
    const nextName = name.trim().slice(0, PROJECT_NAME_MAX)
    if (!nextName) throw new Error('프로젝트 이름을 입력해 주세요.')
    return mutateWorkspace<boolean>((current) => {
      const target = current.projects.find((project) => project.id === projectId)
      if (!target || target.name === nextName) return { state: current, result: false, changed: false }
      const renamed = { ...target, name: nextName, updatedAt: new Date().toISOString() }
      return {
        state: { ...current, projects: current.projects.map((project) => (project.id === projectId ? renamed : project)) },
        result: true,
      }
    })
  }, [mutateWorkspace])

  // 프로젝트 삭제(2026-10-02 연구자 요청): 프로젝트 행과 그 프로젝트 전용 저장(작업 중 평가체계·저장 평가체계·
  // 전처리·PCA 설정·마지막 화면)만 지운다. 자료는 남는다 — 올린 파일은 새 분석의 '내가 올린 자료'에서 다시 연다.
  // 프로젝트 ID는 매번 새로 만들어 재사용되지 않으므로 삭제 이력(tombstone)은 두지 않는다. 제공 자료의 옛 고정
  // 프로젝트(observed-upland 등)는 작업공간 목록에 없어 지울 대상이 아니다.
  const removeProject = useCallback(async (projectId: string) => {
    const removed = await mutateWorkspace<boolean>((current) => {
      if (!current.projects.some((project) => project.id === projectId)) {
        return { state: current, result: false, changed: false }
      }
      return {
        state: { ...current, projects: current.projects.filter((project) => project.id !== projectId) },
        result: true,
      }
    })
    if (removed && projectId.startsWith('project-')) {
      try {
        for (const key of projectScopedStorageKeys(projectId)) window.localStorage.removeItem(key)
      } catch {
        /* the project row is gone; scoped preferences are best-effort cleanup */
      }
    }
    return removed
  }, [mutateWorkspace])

  const readyState = state ?? stateRef.current
  const datasetById = useCallback((datasetId: string) => datasetIn(readyState, datasetId), [readyState])
  const resolveProject = useCallback((projectId: string): ResolvedProject | null => {
    const legacy = LEGACY_PROJECTS[projectId]
    const project = legacy ?? readyState.projects.find((item) => item.id === projectId)
    if (!project) return null
    const dataset = datasetIn(readyState, project.datasetId)
    return dataset ? { project, dataset, legacy: Boolean(legacy) } : null
  }, [readyState])

  const value = useMemo<WorkspaceContextValue>(() => ({
    state: readyState,
    providedDatasets: PROVIDED_DATASETS,
    projects: readyState.projects,
    localDatasets: readyState.localDatasets,
    createProject,
    createLocalDatasetProject,
    removeLocalDataset,
    removeProject,
    renameProject,
    resolveProject,
    datasetById,
    storageKey: WORKSPACE_STORAGE_KEY,
  }), [createLocalDatasetProject, createProject, datasetById, readyState, removeLocalDataset, removeProject, renameProject, resolveProject])

  if (state === null) return <div className="page-state page-state--loading" role="status">브라우저 작업공간을 확인하는 중입니다.</div>
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>
}

export function useWorkspace(): WorkspaceContextValue {
  const value = useContext(WorkspaceContext)
  if (!value) throw new Error('useWorkspace must be used inside WorkspaceProvider')
  return value
}
