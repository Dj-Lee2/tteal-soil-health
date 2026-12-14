import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WorkspaceProvider, useWorkspace } from '../workspace/WorkspaceContext'
import { INDICATOR_CATALOGS, PROVIDED_DATASETS, localDatasetExclusions, localDatasetIndicators } from '../workspace/catalog'
import { canonicalLocalDatasetContent, sha256Text } from '../workspace/hash'
import * as workspaceHash from '../workspace/hash'
import {
  EMPTY_WORKSPACE_STATE,
  LEGACY_WORKSPACE_AUTHORITY_STORAGE_KEY,
  LEGACY_WORKSPACE_STORAGE_KEY,
  WORKSPACE_AUTHORITY_STORAGE_KEY,
  WORKSPACE_AUTHORITY_VALUE,
  WORKSPACE_STORAGE_KEY,
  createLocalDatasetRecord,
  createProjectRecord,
  parseStoredWorkspaceState,
  parseWorkspaceCommitAuthority,
  saveWorkspaceState,
  serializeWorkspaceAuthority,
} from '../workspace/store'
import type { LocalDatasetRecord, WorkspaceState } from '../workspace/types'

function Snapshot() {
  const { state, createProject } = useWorkspace()
  return <>
    <output data-testid="snapshot">{JSON.stringify({
      revision: state.revision,
      projects: state.projects.map((project) => project.id),
      datasets: state.localDatasets.map((dataset) => dataset.id),
      tombstones: state.datasetTombstones.map((entry) => entry.datasetId),
    })}</output>
    <button type="button" onClick={() => { void createProject('provided-upland-v1').catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      document.querySelector('[data-testid="mutation-error"]')!.textContent = message
    }) }}>mutate</button>
    <output data-testid="mutation-error" />
  </>
}

function TwoUploadSnapshot({ first, second }: { first: LocalDatasetRecord; second: LocalDatasetRecord }) {
  const { state, createLocalDatasetProject } = useWorkspace()
  const add = (record: LocalDatasetRecord, label: string) => {
    // 새 업로드는 지표 구성을 담은 v2로 저장되므로 내용 해시도 v2 직렬화로 다시 계산한다.
    const parsed = {
      fileName: record.fileName,
      landUse: record.landUse,
      totalRows: record.totalRows,
      completeRows: record.completeRows,
      excludedRows: record.excludedRows,
      exactDuplicateRows: record.exactDuplicateRows,
      indicatorKeys: [...record.indicatorKeys],
      indicators: localDatasetIndicators(record),
      mdsExcluded: localDatasetExclusions(record),
      values: record.values.map((row) => [...row]),
      regions: [...record.regions],
      regionCount: record.regionCount,
      ignoredColumns: [...record.ignoredColumns],
    }
    void sha256Text(canonicalLocalDatasetContent({ ...parsed, referenceContentSha256: record.referenceContentSha256, analysisUnit: 'independent_plot_row' }))
      .then((contentSha256) => createLocalDatasetProject(parsed, record.name, `${label} project`, record.sourceSha256, contentSha256))
  }
  return <>
    <output data-testid="snapshot">{JSON.stringify({
      revision: state.revision,
      projects: state.projects.map((project) => project.id),
      datasets: state.localDatasets.map((dataset) => dataset.id),
      tombstones: state.datasetTombstones.map((entry) => entry.datasetId),
    })}</output>
    <button type="button" onClick={() => add(first, 'first')}>add-first</button>
    <button type="button" onClick={() => add(second, 'second')}>add-second</button>
  </>
}

function readSnapshot() {
  return JSON.parse(screen.getByTestId('snapshot').textContent ?? '{}') as {
    revision: number
    projects: string[]
    datasets: string[]
    tombstones: string[]
  }
}

async function privateDataset() {
  const indicatorKeys = INDICATOR_CATALOGS.upland.map((indicator) => indicator.key)
  const values = Array.from({ length: 32 }, (_, row) => indicatorKeys.map((_, column) => (row + 1) * 10 + column / 10))
  const regions = Array.from({ length: 32 }, (_, row) => row % 2 === 0 ? 'AUDIT-A' : 'AUDIT-B')
  const referenceContentSha256 = PROVIDED_DATASETS.find((dataset) => dataset.landUse === 'upland')!.referenceContentSha256
  const canonical = {
    landUse: 'upland' as const,
    referenceContentSha256,
    indicatorKeys,
    values,
    regions,
    analysisUnit: 'independent_plot_row' as const,
  }
  return createLocalDatasetRecord({
    name: 'AUDIT-PRIVATE-MATRIX',
    analysisUnit: 'independent_plot_row',
    sourceSha256: 'a'.repeat(64),
    contentSha256: await sha256Text(canonicalLocalDatasetContent(canonical)),
    referenceContentSha256,
    fileName: 'AUDIT-PRIVATE.csv',
    landUse: 'upland',
    totalRows: 32,
    completeRows: 32,
    excludedRows: 0,
    exactDuplicateRows: 0,
    indicatorKeys,
    values,
    regions,
    regionCount: 2,
    ignoredColumns: ['AUDIT-IGNORED'],
  }, { id: 'dataset-audit-private', now: '2026-08-31T00:00:00.000Z' })
}

function predecessorWriteRaw(raw: string) {
  window.localStorage.setItem(WORKSPACE_STORAGE_KEY, raw)
  window.localStorage.setItem(LEGACY_WORKSPACE_AUTHORITY_STORAGE_KEY, WORKSPACE_AUTHORITY_VALUE)
  window.dispatchEvent(new StorageEvent('storage', {
    key: WORKSPACE_STORAGE_KEY,
    newValue: raw,
    storageArea: window.localStorage,
  }))
}

function predecessorWrite(state: WorkspaceState) {
  predecessorWriteRaw(JSON.stringify(state))
}

afterEach(() => {
  vi.restoreAllMocks()
  window.localStorage.clear()
})

describe('cross-version workspace durability', () => {
  it('restarts a fresh v1 migration when legacy bytes change during content verification', async () => {
    const dataset = await privateDataset()
    const project = createProjectRecord(dataset.id, 'legacy migration race', {
      id: 'project-legacy-migration-race',
      now: '2026-09-01T00:00:00.000Z',
    })
    const legacyBase = {
      schemaVersion: 'soil-workspace-v1',
      projects: [project],
      localDatasets: [dataset],
    }
    const legacyDeletion = {
      schemaVersion: 'soil-workspace-v1',
      projects: [],
      localDatasets: [],
    }
    window.localStorage.setItem(LEGACY_WORKSPACE_STORAGE_KEY, JSON.stringify(legacyBase))

    const original = workspaceHash.hasValidLocalDatasetContent
    let announceWaiting = () => {}
    const waiting = new Promise<void>((resolve) => { announceWaiting = resolve })
    let release = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    vi.spyOn(workspaceHash, 'hasValidLocalDatasetContent').mockImplementation(async (record) => {
      announceWaiting()
      await held
      return original(record)
    })

    render(<WorkspaceProvider><Snapshot /></WorkspaceProvider>)
    await waiting
    window.localStorage.setItem(LEGACY_WORKSPACE_STORAGE_KEY, JSON.stringify(legacyDeletion))
    window.dispatchEvent(new StorageEvent('storage', {
      key: LEGACY_WORKSPACE_STORAGE_KEY,
      newValue: JSON.stringify(legacyDeletion),
      storageArea: window.localStorage,
    }))
    release()

    await waitFor(() => expect(readSnapshot()).toEqual({ revision: 0, projects: [], datasets: [], tombstones: [] }))
    expect(parseStoredWorkspaceState(window.localStorage.getItem(WORKSPACE_STORAGE_KEY)))
      .toEqual(EMPTY_WORKSPACE_STATE)
    expect(window.localStorage.getItem(LEGACY_WORKSPACE_STORAGE_KEY)).toBeNull()
  })

  it('caps repeated snapshot-invalidating verification at four attempts without clobbering latest storage', async () => {
    const dataset = await privateDataset()
    const project = createProjectRecord(dataset.id, 'retry cap', {
      id: 'project-retry-cap',
      now: '2026-09-01T00:00:00.000Z',
    })
    let latest: WorkspaceState = {
      ...EMPTY_WORKSPACE_STATE,
      revision: 1,
      projects: [project],
      localDatasets: [dataset],
    }
    saveWorkspaceState(latest)
    let validationCalls = 0
    vi.spyOn(workspaceHash, 'hasValidLocalDatasetContent').mockImplementation(async () => {
      validationCalls += 1
      latest = { ...latest, revision: latest.revision + 1 }
      saveWorkspaceState(latest)
      return true
    })

    render(<WorkspaceProvider><Snapshot /></WorkspaceProvider>)
    await waitFor(() => expect(readSnapshot()).toEqual({ revision: 0, projects: [], datasets: [], tombstones: [] }))
    expect(validationCalls).toBe(4)
    expect(parseStoredWorkspaceState(window.localStorage.getItem(WORKSPACE_STORAGE_KEY))).toEqual(latest)
    expect(latest.revision).toBe(5)
  })

  it('restarts fresh hydration when a predecessor deletion lands during async content verification', async () => {
    const dataset = await privateDataset()
    const project = createProjectRecord(dataset.id, 'fresh hydration private dataset', {
      id: 'project-fresh-hydration-private',
      now: '2026-09-01T00:01:00.000Z',
    })
    const base: WorkspaceState = {
      ...EMPTY_WORKSPACE_STATE,
      revision: 1,
      projects: [project],
      localDatasets: [dataset],
    }
    const deletion: WorkspaceState = {
      ...EMPTY_WORKSPACE_STATE,
      revision: 2,
      datasetTombstones: [{
        schemaVersion: 'dataset-tombstone-v1',
        datasetId: dataset.id,
        deletedAt: '2026-09-01T00:02:00.000Z',
        revision: 2,
      }],
    }
    saveWorkspaceState(base)

    const originalValidation = workspaceHash.hasValidLocalDatasetContent
    let announceWaiting = () => {}
    const waiting = new Promise<void>((resolve) => { announceWaiting = resolve })
    let releaseValidation = () => {}
    const held = new Promise<void>((resolve) => { releaseValidation = resolve })
    let didHold = false
    vi.spyOn(workspaceHash, 'hasValidLocalDatasetContent').mockImplementation(async (record) => {
      if (!didHold) {
        didHold = true
        announceWaiting()
        await held
      }
      return originalValidation(record)
    })

    render(<WorkspaceProvider><Snapshot /></WorkspaceProvider>)
    await waiting
    predecessorWrite(deletion)
    releaseValidation()

    await waitFor(() => expect(readSnapshot()).toMatchObject({
      revision: 2,
      projects: [],
      datasets: [],
      tombstones: [dataset.id],
    }))
    expect(parseStoredWorkspaceState(window.localStorage.getItem(WORKSPACE_STORAGE_KEY))).toEqual(deletion)
    const committed = parseWorkspaceCommitAuthority(window.localStorage.getItem(WORKSPACE_AUTHORITY_STORAGE_KEY))
    expect(committed?.revision).toBe(2)
  })

  it('preserves an unbound predecessor upload without projecting it or granting mutation authority', async () => {
    const dataset = await privateDataset()
    const project = createProjectRecord(dataset.id, 'predecessor private upload', {
      id: 'project-audit-predecessor-upload',
      now: '2026-08-31T00:01:00.000Z',
    })
    const base: WorkspaceState = { ...EMPTY_WORKSPACE_STATE, revision: 5 }
    const predecessorUpload: WorkspaceState = {
      ...base,
      revision: 6,
      projects: [project],
      localDatasets: [dataset],
    }

    saveWorkspaceState(base)
    const committedBase = window.localStorage.getItem(WORKSPACE_AUTHORITY_STORAGE_KEY)
    render(<WorkspaceProvider><Snapshot /></WorkspaceProvider>)
    await waitFor(() => expect(readSnapshot().revision).toBe(5))

    predecessorWrite(predecessorUpload)
    await waitFor(() => {
      expect(readSnapshot()).toMatchObject({ revision: 5, projects: [], datasets: [] })
    })
    expect(parseStoredWorkspaceState(window.localStorage.getItem(WORKSPACE_STORAGE_KEY))).toEqual(predecessorUpload)
    expect(window.localStorage.getItem(WORKSPACE_AUTHORITY_STORAGE_KEY)).toBe(committedBase)
    expect(JSON.stringify({ ...window.localStorage })).toContain('AUDIT-PRIVATE-MATRIX')

    fireEvent.click(screen.getByRole('button', { name: 'mutate' }))
    await waitFor(() => expect(screen.getByTestId('mutation-error')).toHaveTextContent('변경을 중단했습니다'))
    expect(parseStoredWorkspaceState(window.localStorage.getItem(WORKSPACE_STORAGE_KEY))).toEqual(predecessorUpload)
    expect(window.localStorage.getItem(WORKSPACE_AUTHORITY_STORAGE_KEY)).toBe(committedBase)
  })

  it('preserves an over-cap raw deletion without restoring private cache bytes or granting mutation authority', async () => {
    const dataset = await privateDataset()
    const project = createProjectRecord(dataset.id, 'private project to preserve only in cache', {
      id: 'project-audit-invalid-cap',
      now: '2026-08-31T00:00:00.000Z',
    })
    const base: WorkspaceState = {
      ...EMPTY_WORKSPACE_STATE,
      revision: 30,
      projects: [project],
      localDatasets: [dataset],
    }
    const invalidDeletion: WorkspaceState = {
      ...EMPTY_WORKSPACE_STATE,
      revision: 31,
      datasetTombstones: [dataset.id, ...Array.from({ length: 512 }, (_, index) => (
        `dataset-audit-invalid-cap-${String(index).padStart(3, '0')}`
      ))].map((datasetId) => ({
        schemaVersion: 'dataset-tombstone-v1',
        datasetId,
        deletedAt: '2026-08-31T00:01:00.000Z',
        revision: 31,
      })),
    }

    saveWorkspaceState(base)
    const committedBase = window.localStorage.getItem(WORKSPACE_AUTHORITY_STORAGE_KEY)
    render(<WorkspaceProvider><Snapshot /></WorkspaceProvider>)
    await waitFor(() => expect(readSnapshot()).toMatchObject({
      revision: 30,
      projects: [project.id],
      datasets: [dataset.id],
    }))

    const invalidRaw = JSON.stringify(invalidDeletion)
    predecessorWriteRaw(invalidRaw)
    await new Promise((resolve) => window.setTimeout(resolve, 50))

    expect(window.localStorage.getItem(WORKSPACE_STORAGE_KEY)).toBe(invalidRaw)
    expect(window.localStorage.getItem(WORKSPACE_AUTHORITY_STORAGE_KEY)).toBe(committedBase)
    expect(JSON.stringify({ ...window.localStorage })).not.toContain('AUDIT-PRIVATE-MATRIX')
    expect(readSnapshot()).toMatchObject({
      revision: 30,
      projects: [project.id],
      datasets: [dataset.id],
    })

    fireEvent.click(screen.getByRole('button', { name: 'mutate' }))
    await waitFor(() => expect(screen.getByTestId('mutation-error')).toHaveTextContent('변경을 중단했습니다'))
    expect(window.localStorage.getItem(WORKSPACE_STORAGE_KEY)).toBe(invalidRaw)
    expect(JSON.stringify({ ...window.localStorage })).not.toContain('AUDIT-PRIVATE-MATRIX')
  })

  it('preserves duplicate-ID raw bytes and blocks mutation even when the authenticated cache is empty', async () => {
    const base: WorkspaceState = { ...EMPTY_WORKSPACE_STATE, revision: 40 }
    const duplicateProject = createProjectRecord('provided-upland-v1', 'duplicate predecessor project', {
      id: 'project-audit-invalid-duplicate',
      now: '2026-08-31T00:00:00.000Z',
    })
    const invalidDuplicate: WorkspaceState = {
      ...EMPTY_WORKSPACE_STATE,
      revision: 41,
      projects: [duplicateProject, duplicateProject],
    }

    saveWorkspaceState(base)
    const committedBase = window.localStorage.getItem(WORKSPACE_AUTHORITY_STORAGE_KEY)
    render(<WorkspaceProvider><Snapshot /></WorkspaceProvider>)
    await waitFor(() => expect(readSnapshot()).toMatchObject({ revision: 40, projects: [], datasets: [] }))

    const invalidRaw = JSON.stringify(invalidDuplicate)
    predecessorWriteRaw(invalidRaw)
    await new Promise((resolve) => window.setTimeout(resolve, 50))

    expect(window.localStorage.getItem(WORKSPACE_STORAGE_KEY)).toBe(invalidRaw)
    expect(window.localStorage.getItem(WORKSPACE_AUTHORITY_STORAGE_KEY)).toBe(committedBase)
    expect(readSnapshot()).toMatchObject({ revision: 40, projects: [], datasets: [] })

    fireEvent.click(screen.getByRole('button', { name: 'mutate' }))
    await waitFor(() => expect(screen.getByTestId('mutation-error')).toHaveTextContent('변경을 중단했습니다'))
    expect(window.localStorage.getItem(WORKSPACE_STORAGE_KEY)).toBe(invalidRaw)
    expect(window.localStorage.getItem(WORKSPACE_AUTHORITY_STORAGE_KEY)).toBe(committedBase)
  })

  it.each(['dataset', 'project'] as const)(
    'adopts an exact %s deletion after two same-session local uploads',
    async (deletionKind) => {
      const template = await privateDataset()
      const first: LocalDatasetRecord = {
        ...template,
        id: 'dataset-audit-template-first',
        name: 'first same-session upload',
        fileName: 'first-same-session.csv',
        sourceSha256: '1'.repeat(64),
      }
      const second: LocalDatasetRecord = {
        ...template,
        id: 'dataset-audit-template-second',
        name: 'second same-session upload',
        fileName: 'second-same-session.csv',
        sourceSha256: '2'.repeat(64),
      }
      render(<WorkspaceProvider><TwoUploadSnapshot first={first} second={second} /></WorkspaceProvider>)
      await waitFor(() => expect(readSnapshot()).toMatchObject({ revision: 0, projects: [], datasets: [] }))

      fireEvent.click(screen.getByRole('button', { name: 'add-first' }))
      await waitFor(() => expect(readSnapshot().revision).toBe(1))
      fireEvent.click(screen.getByRole('button', { name: 'add-second' }))
      await waitFor(() => expect(readSnapshot()).toMatchObject({ revision: 2 }))

      const base = parseStoredWorkspaceState(window.localStorage.getItem(WORKSPACE_STORAGE_KEY))!
      let candidate: WorkspaceState
      let expectedProjects: string[]
      let expectedDatasets: string[]
      let expectedTombstones: string[]
      if (deletionKind === 'dataset') {
        const removedDatasetId = base.localDatasets[1].id
        candidate = {
          ...base,
          revision: 3,
          projects: base.projects.filter((project) => project.datasetId !== removedDatasetId),
          localDatasets: base.localDatasets.filter((dataset) => dataset.id !== removedDatasetId),
          datasetTombstones: [{
            schemaVersion: 'dataset-tombstone-v1',
            datasetId: removedDatasetId,
            deletedAt: '2026-09-01T00:03:00.000Z',
            revision: 3,
          }],
        }
        expectedProjects = [base.projects[0].id]
        expectedDatasets = [base.localDatasets[0].id]
        expectedTombstones = [removedDatasetId]
      } else {
        candidate = {
          ...base,
          revision: 3,
          projects: [base.projects[0]],
        }
        expectedProjects = [base.projects[0].id]
        expectedDatasets = base.localDatasets.map((dataset) => dataset.id)
        expectedTombstones = []
      }

      predecessorWrite(candidate)
      await waitFor(() => expect(readSnapshot()).toEqual({
        revision: 3,
        projects: expectedProjects,
        datasets: expectedDatasets,
        tombstones: expectedTombstones,
      }))
      expect(parseStoredWorkspaceState(window.localStorage.getItem(WORKSPACE_STORAGE_KEY))).toEqual(candidate)
      expect(parseWorkspaceCommitAuthority(
        window.localStorage.getItem(WORKSPACE_AUTHORITY_STORAGE_KEY),
      )).toMatchObject({ phase: 'committed', revision: 3 })
    },
  )

  it('adopts a predecessor deletion derived from pending.previous without resurrecting private data', async () => {
    const dataset = await privateDataset()
    const deletedProject = createProjectRecord(dataset.id, 'private project to delete', {
      id: 'project-audit-private-delete',
      now: '2026-08-31T00:00:00.000Z',
    })
    const retainedProject = createProjectRecord('provided-upland-v1', 'retained project', {
      id: 'project-audit-retained',
      now: '2026-08-31T00:00:00.000Z',
    })
    const base: WorkspaceState = {
      ...EMPTY_WORKSPACE_STATE,
      revision: 20,
      projects: [deletedProject, retainedProject],
      localDatasets: [dataset],
    }
    const interruptedTop: WorkspaceState = {
      ...base,
      revision: 21,
      projects: [createProjectRecord('provided-upland-v1', 'interrupted candidate', {
        id: 'project-audit-interrupted',
        now: '2026-08-31T00:01:00.000Z',
      }), ...base.projects],
    }
    const predecessorDeletion: WorkspaceState = {
      ...EMPTY_WORKSPACE_STATE,
      revision: 21,
      projects: [retainedProject],
      datasetTombstones: [{
        schemaVersion: 'dataset-tombstone-v1',
        datasetId: dataset.id,
        deletedAt: '2026-08-31T00:02:00.000Z',
        revision: 21,
      }],
    }

    saveWorkspaceState(base)
    render(<WorkspaceProvider><Snapshot /></WorkspaceProvider>)
    await waitFor(() => expect(readSnapshot().datasets).toEqual([dataset.id]))
    window.localStorage.setItem(
      WORKSPACE_AUTHORITY_STORAGE_KEY,
      serializeWorkspaceAuthority(interruptedTop, { phase: 'pending', previous: base }),
    )
    predecessorWrite(predecessorDeletion)

    await waitFor(() => {
      const authority = parseWorkspaceCommitAuthority(window.localStorage.getItem(WORKSPACE_AUTHORITY_STORAGE_KEY))
      expect(authority).toMatchObject({ phase: 'committed', revision: 21 })
      expect(readSnapshot()).toMatchObject({
        revision: 21,
        projects: [retainedProject.id],
        datasets: [],
        tombstones: [dataset.id],
      })
    })
    expect(parseStoredWorkspaceState(window.localStorage.getItem(WORKSPACE_STORAGE_KEY))).toEqual(predecessorDeletion)
    expect(JSON.stringify({ ...window.localStorage })).not.toContain('AUDIT-PRIVATE-MATRIX')
  })
})
