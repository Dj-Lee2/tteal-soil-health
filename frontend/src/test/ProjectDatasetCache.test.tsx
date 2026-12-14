import { useEffect } from 'react'
import { render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getPublicShiFields } from '../api/client'
import shiFieldsArtifact from '../../public/shi-fields-v0.1.json'
import { INDICATOR_CATALOGS, PROVIDED_DATASETS } from '../workspace/catalog'
import { parseLocalDatasetCsv } from '../workspace/csv-import'
import { canonicalLocalDatasetContent, sha256Text } from '../workspace/hash'
import {
  evictLocalDatasetCaches,
  ProjectDatasetProvider,
  useProjectDataset,
  type ProjectDatasetContextValue,
} from '../workspace/ProjectDatasetContext'
import { createLocalDatasetRecord, createProjectRecord } from '../workspace/store'
import type { ResolvedProject } from '../workspace/WorkspaceContext'

vi.mock('../api/client', () => ({
  getPublicShiFields: vi.fn(),
  getPublicDistributionFields: vi.fn(),
}))

function csv(): string {
  const headers = ['토지이용', '권역', ...INDICATOR_CATALOGS.upland.map((indicator) => indicator.displayName)]
  const rows = Array.from({ length: 32 }, (_, row) => [
    '밭',
    row % 2 ? '호남' : '충청',
    ...INDICATOR_CATALOGS.upland.map((_, column) => String((row + 1) / 10 + column / 10)),
  ])
  return [headers, ...rows].map((row) => row.join(',')).join('\n')
}

async function localResolved(id: string): Promise<ResolvedProject> {
  const parsed = parseLocalDatasetCsv(csv(), { fileName: 'cache.csv' })
  const referenceContentSha256 = PROVIDED_DATASETS.find((dataset) => dataset.landUse === 'upland')!.referenceContentSha256
  const content = {
    landUse: parsed.landUse,
    referenceContentSha256,
    indicatorKeys: parsed.indicatorKeys,
    values: parsed.values,
    regions: parsed.regions,
    analysisUnit: 'independent_plot_row' as const,
  }
  const dataset = createLocalDatasetRecord({
    ...parsed,
    ...content,
    name: 'cache fixture',
    sourceSha256: 'a'.repeat(64),
    contentSha256: await sha256Text(canonicalLocalDatasetContent(content)),
  }, { id, now: '2026-08-30T09:00:00.000Z' })
  return {
    project: createProjectRecord(dataset.id, 'cache project', {
      id: `project-${id.replace(/[^A-Za-z0-9_-]/g, '-')}`,
      now: '2026-08-30T09:00:00.000Z',
    }),
    dataset,
    legacy: false,
  }
}

function Probe({ onValue }: { onValue: (value: ProjectDatasetContextValue) => void }) {
  const value = useProjectDataset()
  useEffect(() => onValue(value), [onValue, value])
  return null
}

async function renderProbe(resolved: ResolvedProject): Promise<ProjectDatasetContextValue> {
  let value: ProjectDatasetContextValue | undefined
  render(
    <ProjectDatasetProvider resolved={resolved}>
      <Probe onValue={(next) => { value = next }} />
    </ProjectDatasetProvider>,
  )
  await waitFor(() => expect(value).toBeDefined())
  return value!
}

afterEach(() => {
  vi.clearAllMocks()
})

describe('local dataset cache privacy lifecycle', () => {
  it('evicts both fulfilled SHI and distribution entries by exact dataset id', async () => {
    const resolved = await localResolved('dataset-cache-fulfilled')
    vi.mocked(getPublicShiFields).mockResolvedValue(shiFieldsArtifact)
    const value = await renderProbe(resolved)

    const firstShi = value.loadShiFields()
    const firstDistribution = value.loadDistribution()
    await Promise.all([firstShi, firstDistribution])
    expect(getPublicShiFields).toHaveBeenCalledTimes(1)

    evictLocalDatasetCaches([resolved.dataset.id])
    const secondShi = value.loadShiFields()
    const secondDistribution = value.loadDistribution()
    expect(secondShi).not.toBe(firstShi)
    expect(secondDistribution).not.toBe(firstDistribution)
    await Promise.all([secondShi, secondDistribution])
    expect(getPublicShiFields).toHaveBeenCalledTimes(2)
    evictLocalDatasetCaches([resolved.dataset.id])
  })

  it('does not let a request completed after eviction replace the newer cache entry', async () => {
    const resolved = await localResolved('dataset-cache-inflight')
    let releaseFirst: ((value: typeof shiFieldsArtifact) => void) | undefined
    const firstResponse = new Promise<typeof shiFieldsArtifact>((resolve) => { releaseFirst = resolve })
    vi.mocked(getPublicShiFields)
      .mockReturnValueOnce(firstResponse)
      .mockResolvedValueOnce(shiFieldsArtifact)
    const value = await renderProbe(resolved)

    const first = value.loadShiFields()
    evictLocalDatasetCaches([resolved.dataset.id])
    const replacement = value.loadShiFields()
    expect(replacement).not.toBe(first)
    await replacement
    releaseFirst!(shiFieldsArtifact)
    await first

    expect(value.loadShiFields()).toBe(replacement)
    expect(getPublicShiFields).toHaveBeenCalledTimes(2)
    evictLocalDatasetCaches([resolved.dataset.id])
  })
})
