import { describe, expect, it } from 'vitest'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { INDICATOR_CATALOGS, PROVIDED_DATASETS, knownIndicator, localDatasetIndicators } from '../workspace/catalog'
import { datasetTemplateHeaders } from '../workspace/dataset-template'
import { DatasetImportError, inspectLocalDatasetCsv, parseLocalDatasetCsv } from '../workspace/csv-import'
import { parseLocalDatasetXlsx } from '../workspace/xlsx-import'
import { createDatasetTemplateXlsx } from '../workspace/xlsx-template'
import { independentPlotClusterIndex } from '../workspace/ProjectDatasetContext'
import { canonicalLocalDatasetContent, hasValidLocalDatasetContent, sha256Text } from '../workspace/hash'
import uplandShiFields from '../../public/shi-fields-v0.1.json'
import paddyShiFields from '../../public/shi-fields-paddy-v0.1.json'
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
  isSafeLegacyDestructiveTransitionFromAuthority,
  loadWorkspaceState,
  loadWorkspaceStateWithMetadata,
  normalizeWorkspaceState,
  parseWorkspaceAuthority,
  parseWorkspaceCommitAuthority,
  parseWorkspaceV2State,
  saveWorkspaceState,
  serializeWorkspaceAuthority,
  workspaceAuthorityMatchesState,
  workspaceAuthorityPreviousMatchesState,
} from '../workspace/store'
import { projectScopedStorageKeys } from '../workspace/project-storage'
import type { WorkspaceState } from '../workspace/types'

// 열끼리 상관이 낮은 결정적 값(모든 열이 함께 늘면 중복 점검이 거의 전부를 빼자고 제안한다).
function variedValue(row: number, column: number): number {
  return ((row + 1) * (column + 3) * 7919 + column * 104729) % 997 / 120 + column / 10 + 0.25
}

function csvWith(headers: string[], rows: (string | number)[][]): string {
  return [headers.join(','), ...rows.map((row) => row.join(','))].join('\n')
}

function csvFor(
  system: 'upland' | 'paddy',
  options: { rows?: number; landUses?: string[]; omitLandUse?: boolean; missingAt?: number } = {},
): string {
  const catalog = INDICATOR_CATALOGS[system]
  const rowCount = options.rows ?? 32
  const headers = [
    ...(options.omitLandUse ? [] : ['토지이용']),
    '권역',
    ...catalog.map((indicator) => indicator.displayName),
    '농가명',
  ]
  const body = Array.from({ length: rowCount }, (_, rowIndex) => {
    const landUse = options.landUses?.[rowIndex] ?? (system === 'paddy' ? '논' : '밭')
    const values = catalog.map((_, indicatorIndex) => (
      options.missingAt === rowIndex && indicatorIndex === 0 ? '' : String(variedValue(rowIndex, indicatorIndex))
    ))
    return [
      ...(options.omitLandUse ? [] : [landUse]),
      rowIndex % 2 === 0 ? '전북' : '충남',
      ...values,
      `농가-${rowIndex + 1}`,
    ].join(',')
  })
  return [headers.join(','), ...body].join('\n')
}

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function cellRef(columnIndex: number, rowIndex: number): string {
  let n = columnIndex + 1
  let letters = ''
  while (n > 0) {
    const mod = (n - 1) % 26
    letters = String.fromCharCode(65 + mod) + letters
    n = Math.floor((n - 1) / 26)
  }
  return `${letters}${rowIndex}`
}

function xlsxForCsv(csv: string): Uint8Array {
  const rows = csv.split('\n').map((row) => row.split(','))
  const sheetRows = rows.map((row, rowIndex) => {
    const cells = row.map((value, columnIndex) => {
      const ref = cellRef(columnIndex, rowIndex + 1)
      return `<c r="${ref}" t="inlineStr"><is><t>${xmlEscape(value)}</t></is></c>`
    }).join('')
    return `<row r="${rowIndex + 1}">${cells}</row>`
  }).join('')
  return zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8('<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="자료" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`),
  })
}

async function validLocalRecord() {
  const parsed = parseLocalDatasetCsv(csvFor('upland'), { fileName: '복원검증.csv' })
  const referenceContentSha256 = PROVIDED_DATASETS.find((dataset) => dataset.landUse === 'upland')!.referenceContentSha256
  const contentInput = {
    landUse: parsed.landUse,
    referenceContentSha256,
    indicatorKeys: parsed.indicatorKeys,
    values: parsed.values,
    regions: parsed.regions,
    analysisUnit: 'independent_plot_row' as const,
    indicators: parsed.indicators,
    mdsExcluded: parsed.mdsExcluded,
  }
  return createLocalDatasetRecord({
    ...parsed,
    name: '복원 검증 자료',
    ...contentInput,
    sourceSha256: 'a'.repeat(64),
    contentSha256: await sha256Text(canonicalLocalDatasetContent(contentInput)),
  }, { id: 'dataset-restore', now: '2026-08-30T09:00:00.000Z' })
}

function workspaceTestDigest(value: unknown): string {
  const serialized = JSON.stringify(value)
  let hash = 0xcbf29ce484222325n
  const prime = 0x100000001b3n
  const mask = 0xffffffffffffffffn
  for (let index = 0; index < serialized.length; index += 1) {
    const codeUnit = serialized.charCodeAt(index)
    hash = ((hash ^ BigInt(codeUnit & 0xff)) * prime) & mask
    hash = ((hash ^ BigInt(codeUnit >>> 8)) * prime) & mask
  }
  return hash.toString(16).padStart(16, '0')
}

describe('데이터 중심 작업공간 계약', () => {
  it('양식 열은 진단 화면 영역·지표 순서이며 업로드는 바뀐 열 이름에 따라 값을 연결한다', () => {
    const artifact = uplandShiFields.indicators
    const ordered = ['physical', 'chemical', 'biological'].flatMap((domain) => artifact.filter((ind) => ind.domain === domain))
    const headers = datasetTemplateHeaders('upland')
    expect(headers).toEqual(['토지이용', '권역', '토성', ...ordered.map((ind) => `${INDICATOR_CATALOGS.upland.find((item) => item.key === ind.key)!.displayName} (${knownIndicator(ind.key)!.unit})`)])
    const catalog = INDICATOR_CATALOGS.upland
    const rows = Array.from({ length: 32 }, (_, r) => [
      '밭', r % 2 ? '충남' : '전북', '사양토',
      ...ordered.map((ind) => String(variedValue(r, catalog.findIndex((item) => item.key === ind.key)))),
    ])
    const parsed = parseLocalDatasetCsv(csvWith(headers, rows), { fileName: '새-양식.csv' })
    expect(parsed.indicatorKeys).toEqual(ordered.map((ind) => ind.key))
    expect(parsed.values[0]).toEqual(ordered.map((ind) => variedValue(0, catalog.findIndex((item) => item.key === ind.key))))
  })

  it('registers the two provided datasets with land use and immutable artifact metadata', () => {
    expect(PROVIDED_DATASETS.map((dataset) => dataset.landUse)).toEqual(['upland', 'paddy'])
    expect(PROVIDED_DATASETS.map((dataset) => dataset.completeRows)).toEqual([814, 799])
    expect(PROVIDED_DATASETS.every((dataset) => dataset.sourceSha256.length === 64)).toBe(true)
    expect(PROVIDED_DATASETS.find((dataset) => dataset.landUse === 'upland')?.referenceContentSha256).toBe(uplandShiFields.content_sha256)
    expect(PROVIDED_DATASETS.find((dataset) => dataset.landUse === 'paddy')?.referenceContentSha256).toBe(paddyShiFields.content_sha256)
    expect(PROVIDED_DATASETS.every((dataset) => dataset.artifacts.shi && dataset.artifacts.distribution)).toBe(true)
  })

  it('detects upland from the data, retains only analysis values, and logs incomplete rows', () => {
    const parsed = parseLocalDatasetCsv(csvFor('upland', { missingAt: 2 }), { fileName: '연구자자료.csv' })

    expect(parsed.landUse).toBe('upland')
    expect(parsed.totalRows).toBe(32)
    expect(parsed.completeRows).toBe(31)
    expect(parsed.excludedRows).toBe(1)
    expect(parsed.indicatorKeys).toEqual(INDICATOR_CATALOGS.upland.map((indicator) => indicator.key))
    expect(parsed.values).toHaveLength(31)
    expect(parsed.values[0]).toHaveLength(21)
    expect(parsed.regions).toEqual(expect.arrayContaining(['전북', '충남']))
    expect(parsed.ignoredColumns).toContain('농가명')
    expect(JSON.stringify(parsed)).not.toContain('농가-1')
  })

  it('detects paddy from explicit land use and the paddy indicator contract', () => {
    const parsed = parseLocalDatasetCsv(csvFor('paddy'), { fileName: '논자료.csv' })
    expect(parsed.landUse).toBe('paddy')
    expect(parsed.indicatorKeys).toContain('available_silicate')
    expect(parsed.indicatorKeys).not.toContain('ec')
  })

  it('parses xlsx in the browser path and reuses the local dataset contract', () => {
    const parsed = parseLocalDatasetXlsx(xlsxForCsv(csvFor('upland')), { fileName: '내토양.xlsx' })
    expect(parsed.fileName).toBe('내토양.xlsx')
    expect(parsed.landUse).toBe('upland')
    expect(parsed.completeRows).toBe(32)
    expect(parsed.indicatorKeys).toEqual(INDICATOR_CATALOGS.upland.map((indicator) => indicator.key))
    expect(JSON.stringify(parsed)).not.toContain('농가-1')
  })

  it('creates a real xlsx template with Korean headers and a Korean default font', () => {
    const headers = datasetTemplateHeaders('upland')
    const zip = unzipSync(createDatasetTemplateXlsx(headers, { sheetName: '밭 양식', landUseLabel: '밭' }))
    const workbook = strFromU8(zip['xl/workbook.xml'])
    const styles = strFromU8(zip['xl/styles.xml'])
    const sheet = strFromU8(zip['xl/worksheets/sheet1.xml'])

    expect(workbook).toContain('밭 양식')
    expect(styles).toContain('맑은 고딕')
    expect(styles).toContain('charset val="129"')
    // 머리 줄 연한 회색: 엑셀 예약 채우기(0 none, 1 gray125) 뒤 2번 단색 — 1번에 단색을 두면 엑셀이 회색 점무늬로 그린다
    expect(styles).toMatch(/<fills count="3"><fill><patternFill patternType="none"\/><\/fill><fill><patternFill patternType="gray125"\/><\/fill><fill><patternFill patternType="solid"><fgColor rgb="FFF2F2F2"\/>/)
    expect(styles).toContain('fontId="1" fillId="2"')
    expect(sheet).toContain('토지이용')
    expect(sheet).toContain('유기물')
    expect(sheet).toContain('밭')
  })

  it('requires a one-time land-use choice when the file has no reliable land-use signal', () => {
    const csv = csvFor('upland', { omitLandUse: true })
    expect(() => parseLocalDatasetCsv(csv, { fileName: '구분없음.csv' })).toThrowError(
      expect.objectContaining<Partial<DatasetImportError>>({ code: 'land_use_required' }),
    )

    const parsed = parseLocalDatasetCsv(csv, { fileName: '구분없음.csv', landUse: 'upland' })
    expect(parsed.landUse).toBe('upland')
  })

  it('requires enough independent complete plots and assigns one resampling cluster per confirmed row', () => {
    expect(() => parseLocalDatasetCsv(csvFor('upland', { rows: 9 }), { fileName: '소표본.csv' })).toThrowError(
      expect.objectContaining<Partial<DatasetImportError>>({ code: 'too_few_complete_rows' }),
    )
    const clusters = independentPlotClusterIndex(32)
    expect(clusters).toHaveLength(32)
    expect(new Set(clusters).size).toBe(32)
  })

  it('never collapses mixed paddy/upland rows into an arbitrary representative system', () => {
    const csv = csvFor('upland', { landUses: ['논', '밭', ...Array(10).fill('밭')] })
    expect(() => parseLocalDatasetCsv(csv, { fileName: '혼합.csv' })).toThrowError(
      expect.objectContaining<Partial<DatasetImportError>>({ code: 'mixed_land_use' }),
    )
  })

  it('fails closed when an explicit land-use column contains an unknown category', () => {
    const csv = csvFor('upland', { landUses: ['과수원', ...Array(11).fill('밭')] })
    expect(() => parseLocalDatasetCsv(csv, { fileName: '미확정.csv' })).toThrowError(
      expect.objectContaining<Partial<DatasetImportError>>({ code: 'unknown_land_use' }),
    )
  })

  it('fails closed when an explicit land-use column is blank for only some rows', () => {
    const csv = csvFor('upland', { landUses: ['', ...Array(31).fill('밭')] })
    expect(() => parseLocalDatasetCsv(csv, { fileName: '부분누락.csv', landUse: 'upland' })).toThrowError(
      expect.objectContaining<Partial<DatasetImportError>>({ code: 'unknown_land_use' }),
    )
  })

  it('fails closed when two land-use metadata columns duplicate or conflict', () => {
    for (const secondValue of ['밭', '논']) {
      const rows = csvFor('upland').split('\n').map((row, index) => (
        index === 0 ? `${row},land_use` : `${row},${secondValue}`
      ))
      expect(() => parseLocalDatasetCsv(rows.join('\n'), { fileName: `토지이용-${secondValue}.csv` })).toThrowError(
        expect.objectContaining<Partial<DatasetImportError>>({ code: 'ambiguous_land_use_columns' }),
      )
    }
  })

  it('fails closed when two uploaded columns map to the same canonical indicator', () => {
    const rows = csvFor('upland').split('\n').map((row, index) => (
      index === 0 ? `${row},${INDICATOR_CATALOGS.upland[0].key}` : `${row},999`
    ))
    expect(() => parseLocalDatasetCsv(rows.join('\n'), { fileName: '중복열.csv' })).toThrowError(
      expect.objectContaining<Partial<DatasetImportError>>({ code: 'ambiguous_indicators' }),
    )
  })

  it('fails closed when a canonical indicator is constant across every complete row', () => {
    const catalog = INDICATOR_CATALOGS.upland
    const headers = ['토지이용', ...catalog.map((indicator) => indicator.displayName)]
    const rows = Array.from({ length: 32 }, (_, row) => [
      '밭',
      '1',
      ...catalog.slice(1).map((_, column) => String((row + 1) / 10 + column / 10)),
    ])
    const csv = [headers, ...rows].map((row) => row.join(',')).join('\n')
    expect(() => parseLocalDatasetCsv(csv, { fileName: '상수열.csv' })).toThrowError(
      expect.objectContaining<Partial<DatasetImportError>>({ code: 'constant_indicators' }),
    )
  })

  it('accepts explicit decimal/scientific/grouped syntax and rejects JavaScript-only numeric tokens', () => {
    const groupedRows = csvFor('upland').split('\n').map((row) => row.split(','))
    groupedRows[1][2] = '"1,234.5"'
    const grouped = parseLocalDatasetCsv(groupedRows.map((row) => row.join(',')).join('\n'), { fileName: '천단위.csv' })
    expect(grouped.values[0][0]).toBe(1234.5)

    // 소수점 쉼표(0,339)를 천 단위로 읽으면 339가 된다 — 0으로 시작하는 묶음은 천 단위가 아니다.
    for (const invalid of ['0x10', 'Infinity', '1_000', '"0,339"', '"0,000"', '"-0,250"', '"01,234"']) {
      const rows = csvFor('upland').split('\n').map((row) => row.split(','))
      rows[1][2] = invalid
      expect(() => parseLocalDatasetCsv(rows.map((row) => row.join(',')).join('\n'), { fileName: `${invalid}.csv` })).toThrowError(
        expect.objectContaining<Partial<DatasetImportError>>({ code: 'invalid_numeric_value' }),
      )
    }
  })

  it('rejects malformed CSV quotes instead of silently rewriting measurement values', () => {
    for (const malformed of ['1"2"', '"1"2', '"12']) {
      const rows = csvFor('upland').split('\n').map((row) => row.split(','))
      rows[1][2] = malformed
      expect(() => parseLocalDatasetCsv(rows.map((row) => row.join(',')).join('\n'), { fileName: '잘못된-따옴표.csv' })).toThrowError(
        expect.objectContaining<Partial<DatasetImportError>>({ code: 'invalid_csv_syntax' }),
      )
    }
  })

  it('rejects finite and infinite numeric magnitudes outside the calculation-safety contract', () => {
    for (const unsafe of ['1e306', '1e309']) {
      const rows = csvFor('upland').split('\n').map((row) => row.split(','))
      rows[1][2] = unsafe
      expect(() => parseLocalDatasetCsv(rows.map((row) => row.join(',')).join('\n'), { fileName: `초대형-${unsafe}.csv` })).toThrowError(
        expect.objectContaining<Partial<DatasetImportError>>({ code: 'value_out_of_range' }),
      )
    }
  })

  it('rejects a local matrix when its persisted analysis content no longer matches the SHA-256', async () => {
    const parsed = parseLocalDatasetCsv(csvFor('upland'), { fileName: '무결성.csv' })
    const referenceContentSha256 = PROVIDED_DATASETS.find((dataset) => dataset.landUse === 'upland')!.referenceContentSha256
    const contentInput = {
      landUse: parsed.landUse,
      referenceContentSha256,
      indicatorKeys: parsed.indicatorKeys,
      values: parsed.values,
      regions: parsed.regions,
      analysisUnit: 'independent_plot_row' as const,
      indicators: parsed.indicators,
      mdsExcluded: parsed.mdsExcluded,
    }
    const record = createLocalDatasetRecord({
      ...parsed,
      name: '무결성 자료',
      ...contentInput,
      sourceSha256: 'a'.repeat(64),
      contentSha256: await sha256Text(canonicalLocalDatasetContent(contentInput)),
    })
    expect(await hasValidLocalDatasetContent(record)).toBe(true)
    const tampered = { ...record, values: record.values.map((row, index) => index === 0 ? [row[0] + 1, ...row.slice(1)] : row) }
    expect(await hasValidLocalDatasetContent(tampered)).toBe(false)
  })

  it('creates project-scoped records and fails closed on malformed persisted state', () => {
    const project = createProjectRecord('provided-upland-v1', '유기농 밭 새 분석', {
      id: 'project-test',
      now: '2026-08-30T09:00:00.000Z',
    })
    expect(project).toMatchObject({
      schemaVersion: 'analysis-project-v1',
      id: 'project-test',
      datasetId: 'provided-upland-v1',
      name: '유기농 밭 새 분석',
    })
    const validState = { schemaVersion: 'soil-workspace-v1', projects: [project], localDatasets: [] }
    expect(normalizeWorkspaceState(validState)).toMatchObject({ schemaVersion: 'soil-workspace-v2', revision: 0, projects: [project] })
    expect(normalizeWorkspaceState({ projects: [project], localDatasets: [] })).toEqual(EMPTY_WORKSPACE_STATE)
    expect(normalizeWorkspaceState({ ...validState, projects: [{ ...project, datasetId: 7 }] })).toMatchObject({ revision: 1, projects: [] })
    expect(normalizeWorkspaceState({ ...validState, projects: [{ ...project, datasetId: 'missing-dataset' }] })).toMatchObject({ revision: 1, projects: [] })
    expect(normalizeWorkspaceState({ ...validState, projects: [{ ...project, id: 'soil' }] })).toMatchObject({ revision: 1, projects: [] })
    expect(projectScopedStorageKeys(project.id)).not.toContain(WORKSPACE_STORAGE_KEY)
    expect(projectScopedStorageKeys(project.id)).not.toContain(WORKSPACE_AUTHORITY_STORAGE_KEY)
    expect(projectScopedStorageKeys(project.id)).not.toContain(LEGACY_WORKSPACE_AUTHORITY_STORAGE_KEY)
    expect(() => createProjectRecord('provided-upland-v1', '잘못된 범위', { id: 'soil' })).toThrow(/ID 형식/)
  })

  it('quarantines only incompatible v1 datasets and preserves unrelated records', async () => {
    const safeDataset = await validLocalRecord()
    const unsafeValues = safeDataset.values.map((row) => [...row])
    unsafeValues[0][0] = 1e13
    const unsafeDataset = {
      ...safeDataset,
      id: 'dataset-legacy-large',
      name: '이전 허용 대형값',
      values: unsafeValues,
      contentSha256: await sha256Text(canonicalLocalDatasetContent({ ...safeDataset, values: unsafeValues })),
    }
    const safeProject = createProjectRecord(safeDataset.id, '보존 프로젝트', { id: 'project-safe-v1' })
    const unsafeProject = createProjectRecord(unsafeDataset.id, '격리 프로젝트', { id: 'project-unsafe-v1' })
    const migrated = normalizeWorkspaceState({
      schemaVersion: 'soil-workspace-v1',
      projects: [unsafeProject, safeProject],
      localDatasets: [unsafeDataset, safeDataset],
    })

    expect(migrated.localDatasets.map((dataset) => dataset.id)).toEqual([safeDataset.id])
    expect(migrated.projects.map((project) => project.id)).toEqual([safeProject.id])
    expect(migrated.datasetTombstones).toEqual([
      expect.objectContaining({ datasetId: unsafeDataset.id, revision: 1 }),
    ])

    const rawLegacy = JSON.stringify({
      schemaVersion: 'soil-workspace-v1',
      projects: [{ malformed: true }],
      localDatasets: [{ malformed: true }],
    })
    const result = loadWorkspaceStateWithMetadata({
      getItem: (key) => key === LEGACY_WORKSPACE_STORAGE_KEY ? rawLegacy : null,
    })
    expect(result).toMatchObject({
      source: 'v1',
      preserveLegacy: true,
      state: { schemaVersion: 'soil-workspace-v2', revision: 1, projects: [], localDatasets: [], datasetTombstones: [] },
    })
  })

  it('strictly rebuilds persisted records and rejects unknown fields or restored scientific invariant violations', async () => {
    const dataset = await validLocalRecord()
    const project = createProjectRecord(dataset.id, '복원 검증', { id: 'project-restore', now: '2026-08-30T09:00:00.000Z' })
    const state = {
      schemaVersion: 'soil-workspace-v2',
      revision: 3,
      projects: [project],
      localDatasets: [dataset],
      datasetTombstones: [],
    }
    expect(normalizeWorkspaceState(state).localDatasets).toHaveLength(1)

    expect(normalizeWorkspaceState({ ...state, unexpected: 'secret' })).toEqual(EMPTY_WORKSPACE_STATE)
    expect(normalizeWorkspaceState({ ...state, projects: [{ ...project, unexpected: 'secret' }] })).toEqual(EMPTY_WORKSPACE_STATE)
    expect(normalizeWorkspaceState({ ...state, localDatasets: [{ ...dataset, rawRows: ['SCHEMA-EXTRA-SECRET'] }] })).toEqual(EMPTY_WORKSPACE_STATE)

    const constantValues = dataset.values.map((row) => [1, ...row.slice(1)])
    const constantContentSha256 = await sha256Text(canonicalLocalDatasetContent({ ...dataset, values: constantValues }))
    expect(normalizeWorkspaceState({
      ...state,
      localDatasets: [{ ...dataset, values: constantValues, contentSha256: constantContentSha256 }],
    })).toEqual(EMPTY_WORKSPACE_STATE)
    expect(normalizeWorkspaceState({
      ...state,
      localDatasets: [{ ...dataset, totalRows: dataset.totalRows + 1 }],
    })).toEqual(EMPTY_WORKSPACE_STATE)

    const duplicateValues = dataset.values.map((row) => [...row])
    duplicateValues[1] = [...duplicateValues[0]]
    const duplicateContentSha256 = await sha256Text(canonicalLocalDatasetContent({ ...dataset, values: duplicateValues }))
    expect(normalizeWorkspaceState({
      ...state,
      localDatasets: [{ ...dataset, values: duplicateValues, contentSha256: duplicateContentSha256 }],
    })).toEqual(EMPTY_WORKSPACE_STATE)
    expect(normalizeWorkspaceState({
      ...state,
      localDatasets: [{ ...dataset, exactDuplicateRows: 1 }],
    })).toEqual(EMPTY_WORKSPACE_STATE)

    const unsafeValues = dataset.values.map((row) => [...row])
    unsafeValues[0][0] = 1e306
    const unsafeContentSha256 = await sha256Text(canonicalLocalDatasetContent({ ...dataset, values: unsafeValues }))
    expect(normalizeWorkspaceState({
      ...state,
      localDatasets: [{ ...dataset, values: unsafeValues, contentSha256: unsafeContentSha256 }],
    })).toEqual(EMPTY_WORKSPACE_STATE)
  })

  it('uses the same local dataset id rule for restored records and deletion tombstones', async () => {
    const dataset = { ...await validLocalRecord(), id: 'custom-local-id' }
    const project = createProjectRecord(dataset.id, '사용자 ID 자료', { id: 'project-custom', now: '2026-08-30T09:00:00.000Z' })
    const providedProject = createProjectRecord('provided-upland-v1', '제공 자료', { id: 'project-provided', now: '2026-08-30T09:00:00.000Z' })
    const restored = normalizeWorkspaceState({
      schemaVersion: 'soil-workspace-v2',
      revision: 4,
      projects: [project, providedProject],
      localDatasets: [dataset],
      datasetTombstones: [],
    })
    expect(restored.localDatasets[0]?.id).toBe('custom-local-id')

    const afterDeletion = normalizeWorkspaceState({
      ...restored,
      revision: 5,
      projects: [providedProject],
      localDatasets: [],
      datasetTombstones: [{
        schemaVersion: 'dataset-tombstone-v1',
        datasetId: 'custom-local-id',
        deletedAt: '2026-08-30T10:00:00.000Z',
        revision: 5,
      }],
    })
    expect(afterDeletion.projects).toEqual([providedProject])
    expect(afterDeletion.datasetTombstones[0]?.datasetId).toBe('custom-local-id')
  })

  it('migrates an exact v1 state but keeps v2 deletion tombstones authoritative', async () => {
    const dataset = await validLocalRecord()
    const project = createProjectRecord(dataset.id, '이전 저장본', { id: 'project-legacy', now: '2026-08-30T09:00:00.000Z' })
    const legacy = { schemaVersion: 'soil-workspace-v1', projects: [project], localDatasets: [dataset] }
    const storage = new Map([[LEGACY_WORKSPACE_STORAGE_KEY, JSON.stringify(legacy)]])
    const migrated = loadWorkspaceState({ getItem: (key) => storage.get(key) ?? null })
    expect(migrated).toMatchObject({ schemaVersion: 'soil-workspace-v2', revision: 0 })
    expect(migrated.localDatasets).toHaveLength(1)
    saveWorkspaceState(migrated, {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => { storage.set(key, value) },
      removeItem: (key) => { storage.delete(key) },
    })
    expect(storage.has(WORKSPACE_STORAGE_KEY)).toBe(true)
    const migratedAuthority = parseWorkspaceAuthority(storage.get(WORKSPACE_AUTHORITY_STORAGE_KEY) ?? null)
    expect(migratedAuthority).not.toBeNull()
    expect(workspaceAuthorityMatchesState(migratedAuthority!, migrated)).toBe(true)
    expect(storage.has(LEGACY_WORKSPACE_STORAGE_KEY)).toBe(false)

    const deletedState = {
      ...migrated,
      revision: 1,
      projects: [],
      localDatasets: [],
      datasetTombstones: [{
        schemaVersion: 'dataset-tombstone-v1' as const,
        datasetId: dataset.id,
        deletedAt: '2026-08-30T10:00:00.000Z',
        revision: 1,
      }],
    }
    saveWorkspaceState(deletedState, {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => { storage.set(key, value) },
      removeItem: (key) => { storage.delete(key) },
    })
    storage.set(LEGACY_WORKSPACE_STORAGE_KEY, JSON.stringify(legacy))
    const loaded = loadWorkspaceState({ getItem: (key) => storage.get(key) ?? null })
    expect(loaded.localDatasets).toEqual([])
    expect(loaded.datasetTombstones).toHaveLength(1)
    expect(loaded.revision).toBe(1)

    storage.delete(WORKSPACE_STORAGE_KEY)
    storage.set(LEGACY_WORKSPACE_STORAGE_KEY, JSON.stringify(legacy))
    const afterV2Loss = loadWorkspaceState({ getItem: (key) => storage.get(key) ?? null })
    expect(afterV2Loss).toEqual({ ...EMPTY_WORKSPACE_STATE, revision: 1 })
  })

  it('keeps authority revision monotonic and distinguishes malformed v2 from valid empty revision zero', () => {
    const witness = createProjectRecord('provided-upland-v1', 'revision 0 witness', {
      id: 'project-rev-zero-witness',
      now: '2026-08-30T09:00:00.000Z',
    })
    const revisionZero = { ...EMPTY_WORKSPACE_STATE, projects: [witness] }
    const storage = new Map<string, string>()
    const adapter = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value) },
      removeItem: (key: string) => { storage.delete(key) },
    }
    saveWorkspaceState(revisionZero, adapter)
    const boundAuthority = parseWorkspaceAuthority(storage.get(WORKSPACE_AUTHORITY_STORAGE_KEY) ?? null)
    expect(boundAuthority).not.toBeNull()
    expect(workspaceAuthorityMatchesState(boundAuthority!, revisionZero)).toBe(true)
    expect(storage.get(LEGACY_WORKSPACE_AUTHORITY_STORAGE_KEY)).toBe(WORKSPACE_AUTHORITY_VALUE)
    expect(parseWorkspaceV2State({ ...revisionZero, projects: 'malformed' })).toBeNull()
    expect(parseWorkspaceV2State(EMPTY_WORKSPACE_STATE)).toEqual(EMPTY_WORKSPACE_STATE)

    const beforeQuotaFault = Object.fromEntries(storage)
    let quotaFaultPending = true
    expect(() => saveWorkspaceState({ ...revisionZero, revision: 1 }, {
      getItem: adapter.getItem,
      setItem: (key, value) => {
        if (key === WORKSPACE_STORAGE_KEY && quotaFaultPending) {
          quotaFaultPending = false
          throw new DOMException('synthetic quota fault', 'QuotaExceededError')
        }
        storage.set(key, value)
      },
      removeItem: adapter.removeItem,
    })).toThrow(/synthetic quota fault/)
    expect(Object.fromEntries(storage)).toEqual(beforeQuotaFault)

    storage.set(WORKSPACE_AUTHORITY_STORAGE_KEY, '{malformed')
    const malformedCommit = loadWorkspaceStateWithMetadata(adapter)
    expect(malformedCommit).toMatchObject({
      source: 'authority',
      canPersist: false,
      authority: { schemaVersion: 'invalid' },
      state: EMPTY_WORKSPACE_STATE,
    })
    expect(malformedCommit.rejectedCurrent).toBeUndefined()
    expect(storage.get(WORKSPACE_STORAGE_KEY)).toBe(JSON.stringify(revisionZero))
    saveWorkspaceState(revisionZero, adapter)

    storage.set(WORKSPACE_STORAGE_KEY, JSON.stringify({ ...revisionZero, projects: 'malformed' }))
    const malformed = loadWorkspaceStateWithMetadata(adapter)
    expect(malformed).toMatchObject({ source: 'invalid', canPersist: false, state: EMPTY_WORKSPACE_STATE })

    const explicitEmpty = { ...EMPTY_WORKSPACE_STATE, revision: 11 }
    saveWorkspaceState(explicitEmpty, adapter)
    const beforeRevisionRollback = Object.fromEntries(storage)
    expect(() => saveWorkspaceState({ ...revisionZero, revision: 11 }, adapter))
      .toThrow(/동일 revision/)
    expect(Object.fromEntries(storage)).toEqual(beforeRevisionRollback)
    expect(() => saveWorkspaceState({ ...revisionZero, revision: 10 }, adapter))
      .toThrow(/이전 revision/)
    expect(Object.fromEntries(storage)).toEqual(beforeRevisionRollback)
    // A pre-upgrade peer may rewrite the legacy marker, but it cannot lower the separate commit key.
    storage.set(LEGACY_WORKSPACE_AUTHORITY_STORAGE_KEY, WORKSPACE_AUTHORITY_VALUE)
    storage.delete(WORKSPACE_STORAGE_KEY)
    const missingAfterClear = loadWorkspaceStateWithMetadata(adapter)
    expect(missingAfterClear).toMatchObject({
      source: 'authority',
      canPersist: false,
      state: explicitEmpty,
    })

    storage.set(WORKSPACE_STORAGE_KEY, JSON.stringify({ ...revisionZero, revision: 10 }))
    const staleAfterClear = loadWorkspaceStateWithMetadata(adapter)
    expect(staleAfterClear).toMatchObject({
      source: 'authority',
      canPersist: false,
      state: explicitEmpty,
    })

    storage.set(WORKSPACE_STORAGE_KEY, JSON.stringify({ ...revisionZero, revision: 12 }))
    const higherButUnboundAfterClear = loadWorkspaceStateWithMetadata(adapter)
    expect(higherButUnboundAfterClear).toMatchObject({
      source: 'authority',
      canPersist: false,
      state: explicitEmpty,
    })
  })

  it('recovers either side of an interrupted pending journal without deleting the last committed workspace', () => {
    const project = createProjectRecord('provided-upland-v1', 'journal base', {
      id: 'project-journal-base',
      now: '2026-08-30T09:00:00.000Z',
    })
    const base = { ...EMPTY_WORKSPACE_STATE, revision: 5, projects: [project] }
    const next = { ...EMPTY_WORKSPACE_STATE, revision: 6 }
    const storage = new Map<string, string>()
    const adapter = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value) },
      removeItem: (key: string) => { storage.delete(key) },
    }
    saveWorkspaceState(base, adapter)

    const pending = serializeWorkspaceAuthority(next, { phase: 'pending', previous: base })
    storage.set(WORKSPACE_AUTHORITY_STORAGE_KEY, pending)
    const beforePayload = loadWorkspaceStateWithMetadata(adapter)
    expect(beforePayload).toMatchObject({ source: 'v2', canPersist: true, state: base })
    expect(workspaceAuthorityPreviousMatchesState(beforePayload.authority!, base)).toBe(true)

    storage.set(WORKSPACE_STORAGE_KEY, JSON.stringify(next))
    const afterPayload = loadWorkspaceStateWithMetadata(adapter)
    expect(afterPayload).toMatchObject({ source: 'v2', canPersist: true, state: next })
    expect(workspaceAuthorityMatchesState(afterPayload.authority!, next)).toBe(true)

    saveWorkspaceState(next, adapter, base)
    const finalized = parseWorkspaceCommitAuthority(storage.get(WORKSPACE_AUTHORITY_STORAGE_KEY) ?? null)
    expect(finalized).toMatchObject({ phase: 'committed', previous: null })
    expect(workspaceAuthorityMatchesState(finalized!, next)).toBe(true)
  })

  it('does not report a save failure after the payload and structured commit are durable', () => {
    const project = createProjectRecord('provided-upland-v1', 'post-commit base', {
      id: 'project-post-commit-base',
      now: '2026-09-01T03:00:00.000Z',
    })
    const base = { ...EMPTY_WORKSPACE_STATE, revision: 1, projects: [project] }
    const next = { ...base, revision: 2, projects: [] }
    const storage = new Map<string, string>()
    const stableAdapter = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value) },
      removeItem: (key: string) => { storage.delete(key) },
    }
    saveWorkspaceState(base, stableAdapter)
    storage.delete(LEGACY_WORKSPACE_AUTHORITY_STORAGE_KEY)
    storage.set(LEGACY_WORKSPACE_STORAGE_KEY, 'legacy-preimage')

    expect(() => saveWorkspaceState(next, {
      getItem: stableAdapter.getItem,
      setItem: (key, value) => {
        if (key === LEGACY_WORKSPACE_AUTHORITY_STORAGE_KEY) {
          throw new DOMException('compatibility marker blocked', 'QuotaExceededError')
        }
        storage.set(key, value)
      },
      removeItem: stableAdapter.removeItem,
    }, base)).not.toThrow()

    expect(JSON.parse(storage.get(WORKSPACE_STORAGE_KEY)!)).toEqual(next)
    expect(workspaceAuthorityMatchesState(
      parseWorkspaceCommitAuthority(storage.get(WORKSPACE_AUTHORITY_STORAGE_KEY) ?? null)!,
      next,
    )).toBe(true)
    expect(storage.has(LEGACY_WORKSPACE_AUTHORITY_STORAGE_KEY)).toBe(false)
    expect(storage.get(LEGACY_WORKSPACE_STORAGE_KEY)).toBe('legacy-preimage')
    expect(loadWorkspaceStateWithMetadata(stableAdapter)).toMatchObject({ source: 'v2', state: next })
  })

  it('leaves the prior v2 recoverable when payload write and pending-marker rollback both fail', () => {
    const project = createProjectRecord('provided-upland-v1', 'rollback base', {
      id: 'project-rollback-base',
      now: '2026-08-30T09:00:00.000Z',
    })
    const base = { ...EMPTY_WORKSPACE_STATE, revision: 3, projects: [project] }
    const next = { ...EMPTY_WORKSPACE_STATE, revision: 4 }
    const storage = new Map<string, string>()
    const stableAdapter = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value) },
      removeItem: (key: string) => { storage.delete(key) },
    }
    saveWorkspaceState(base, stableAdapter)
    let commitWrites = 0
    expect(() => saveWorkspaceState(next, {
      getItem: stableAdapter.getItem,
      setItem: (key, value) => {
        if (key === WORKSPACE_AUTHORITY_STORAGE_KEY) {
          commitWrites += 1
          if (commitWrites === 2) throw new DOMException('rollback blocked', 'QuotaExceededError')
        }
        if (key === WORKSPACE_STORAGE_KEY) throw new DOMException('payload blocked', 'QuotaExceededError')
        storage.set(key, value)
      },
      removeItem: stableAdapter.removeItem,
    }, base)).toThrow(AggregateError)

    expect(JSON.parse(storage.get(WORKSPACE_STORAGE_KEY)!)).toEqual(base)
    const recovered = loadWorkspaceStateWithMetadata(stableAdapter)
    expect(recovered).toMatchObject({ source: 'v2', state: base })
    expect(workspaceAuthorityPreviousMatchesState(recovered.authority!, base)).toBe(true)
  })

  it('rejects legacy magic on the structured commit key and preserves unbound candidate bytes', () => {
    const baseProject = createProjectRecord('provided-upland-v1', 'ABA base', {
      id: 'project-aba-base',
      now: '2026-08-30T09:00:00.000Z',
    })
    const replacementProject = createProjectRecord('provided-upland-v1', 'ABA replacement', {
      id: 'project-aba-replacement',
      now: '2026-08-30T09:00:00.000Z',
    })
    const base = { ...EMPTY_WORKSPACE_STATE, revision: 8, projects: [baseProject] }
    const replacement = { ...EMPTY_WORKSPACE_STATE, revision: 9, projects: [replacementProject] }
    const storage = new Map<string, string>()
    const adapter = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value) },
      removeItem: (key: string) => { storage.delete(key) },
    }
    saveWorkspaceState(base, adapter)
    storage.set(WORKSPACE_STORAGE_KEY, JSON.stringify(replacement))
    const rejected = loadWorkspaceStateWithMetadata(adapter)
    expect(rejected.rejectedCurrent).toBe(JSON.stringify(replacement))

    storage.set(WORKSPACE_AUTHORITY_STORAGE_KEY, serializeWorkspaceAuthority(replacement))
    expect(loadWorkspaceStateWithMetadata(adapter)).toMatchObject({ source: 'v2', state: replacement })
    expect(storage.get(WORKSPACE_STORAGE_KEY)).toBe(JSON.stringify(replacement))

    storage.set(WORKSPACE_AUTHORITY_STORAGE_KEY, WORKSPACE_AUTHORITY_VALUE)
    const magicCommit = loadWorkspaceStateWithMetadata(adapter)
    expect(magicCommit.authority).toMatchObject({ schemaVersion: 'invalid' })
    expect(magicCommit.source).toBe('authority')
    expect(magicCommit.rejectedCurrent).toBeUndefined()
    expect(storage.get(WORKSPACE_STORAGE_KEY)).toBe(JSON.stringify(replacement))
  })

  it('accepts only a one-step deletion-only transition from a cached legacy writer, including a fresh upgraded reader', async () => {
    const dataset = await validLocalRecord()
    const deletedProject = createProjectRecord(dataset.id, '삭제 호환성', {
      id: 'project-delete-compatibility',
      now: '2026-08-30T09:00:00.000Z',
    })
    const retainedProject = createProjectRecord('provided-upland-v1', '반드시 보존', {
      id: 'project-retained-after-legacy-delete',
      now: '2026-08-30T09:00:00.000Z',
    })
    const base = {
      ...EMPTY_WORKSPACE_STATE,
      revision: 5,
      projects: [deletedProject, retainedProject],
      localDatasets: [dataset],
    }
    const deletion = {
      ...EMPTY_WORKSPACE_STATE,
      revision: 6,
      projects: [retainedProject],
      datasetTombstones: [{
        schemaVersion: 'dataset-tombstone-v1' as const,
        datasetId: dataset.id,
        deletedAt: '2026-08-30T10:00:00.000Z',
        revision: 6,
      }],
    }
    expect(isSafeLegacyDestructiveTransition(base, deletion)).toBe(true)
    expect(isSafeLegacyDestructiveTransition(base, { ...deletion, revision: 7 })).toBe(false)
    expect(isSafeLegacyDestructiveTransition(base, {
      ...deletion,
      projects: [retainedProject, createProjectRecord('provided-upland-v1', '추가 금지', {
        id: 'project-illegal-addition',
        now: '2026-08-30T10:00:00.000Z',
      })],
    })).toBe(false)

    const secondDataset = {
      ...dataset,
      id: 'zz-dataset-quarantine-second',
      name: '두 번째 격리 대상',
      fileName: '두번째-격리.csv',
    }
    const secondDeletedProject = createProjectRecord(secondDataset.id, '두 번째 격리', {
      id: 'project-delete-compatibility-second',
      now: '2026-08-30T09:00:00.000Z',
    })
    const multiBase = {
      ...base,
      projects: [secondDeletedProject, deletedProject, retainedProject],
      // Reverse lexical order so the authority manifest cannot silently sort this sequence.
      localDatasets: [secondDataset, dataset],
    }
    const multiDeletion = {
      ...deletion,
      datasetTombstones: [secondDataset.id, dataset.id].map((datasetId) => ({
        schemaVersion: 'dataset-tombstone-v1' as const,
        datasetId,
        deletedAt: '2026-08-30T10:00:00.000Z',
        revision: 6,
      })),
    }
    const multiAuthority = parseWorkspaceCommitAuthority(serializeWorkspaceAuthority(multiBase))!
    expect(multiAuthority.manifest?.localDatasets.map((entry) => entry.id))
      .toEqual([secondDataset.id, dataset.id])
    expect(isSafeLegacyDestructiveTransition(multiBase, multiDeletion)).toBe(true)
    expect(isSafeLegacyDestructiveTransitionFromAuthority(multiAuthority, multiDeletion)).toBe(true)
    expect(isSafeLegacyDestructiveTransition(multiBase, {
      ...multiDeletion,
      datasetTombstones: [...multiDeletion.datasetTombstones].reverse(),
    })).toBe(false)
    expect(isSafeLegacyDestructiveTransitionFromAuthority(multiAuthority, {
      ...multiDeletion,
      datasetTombstones: [...multiDeletion.datasetTombstones].reverse(),
    })).toBe(false)
    const thirdDataset = {
      ...dataset,
      id: 'yy-dataset-order-retained-third',
      name: '세 번째 보존 대상',
      fileName: '세번째-보존.csv',
    }
    const thirdProject = createProjectRecord(thirdDataset.id, '세 번째 보존', {
      id: 'project-order-retained-third',
      now: '2026-08-30T09:00:00.000Z',
    })
    const orderBase = {
      ...multiBase,
      projects: [secondDeletedProject, deletedProject, thirdProject, retainedProject],
      localDatasets: [secondDataset, dataset, thirdDataset],
    }
    const canonicalOrderBase = parseWorkspaceV2State(orderBase)!
    const orderAuthority = parseWorkspaceCommitAuthority(serializeWorkspaceAuthority(canonicalOrderBase))!
    const orderPreservingDeletion = {
      ...canonicalOrderBase,
      revision: 6,
      projects: canonicalOrderBase.projects.filter((project) => project.datasetId !== secondDataset.id),
      localDatasets: canonicalOrderBase.localDatasets.filter((entry) => entry.id !== secondDataset.id),
      datasetTombstones: [{
        schemaVersion: 'dataset-tombstone-v1' as const,
        datasetId: secondDataset.id,
        deletedAt: '2026-08-30T10:00:00.000Z',
        revision: 6,
      }],
    }
    expect(isSafeLegacyDestructiveTransition(canonicalOrderBase, orderPreservingDeletion)).toBe(true)
    expect(isSafeLegacyDestructiveTransitionFromAuthority(orderAuthority, orderPreservingDeletion)).toBe(true)
    const reorderedRetainedDatasets = {
      ...orderPreservingDeletion,
      localDatasets: [...orderPreservingDeletion.localDatasets].reverse(),
    }
    expect(isSafeLegacyDestructiveTransition(canonicalOrderBase, reorderedRetainedDatasets)).toBe(false)
    expect(isSafeLegacyDestructiveTransitionFromAuthority(orderAuthority, reorderedRetainedDatasets)).toBe(false)

    const storage = new Map<string, string>()
    const adapter = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value) },
      removeItem: (key: string) => { storage.delete(key) },
    }
    saveWorkspaceState(base, adapter)
    const tamperedManifest = JSON.parse(storage.get(WORKSPACE_AUTHORITY_STORAGE_KEY)!)
    tamperedManifest.manifest.projects[0].digest = '0000000000000000'
    storage.set(WORKSPACE_AUTHORITY_STORAGE_KEY, JSON.stringify(tamperedManifest))
    const manifestRepair = loadWorkspaceStateWithMetadata(adapter)
    expect(manifestRepair).toMatchObject({ source: 'v2', canPersist: true, state: base })
    expect(manifestRepair.rejectedCurrent).toBeUndefined()
    saveWorkspaceState(manifestRepair.state, adapter, base)
    const committed = parseWorkspaceCommitAuthority(storage.get(WORKSPACE_AUTHORITY_STORAGE_KEY) ?? null)!
    expect(committed.manifest?.projects[0]?.digest).not.toBe('0000000000000000')
    expect(committed.manifest?.projects.map((project) => project.datasetId))
      .toEqual([dataset.id, 'provided-upland-v1'])
    expect(isSafeLegacyDestructiveTransitionFromAuthority(committed, deletion)).toBe(true)
    const unrelatedCoDeletion = { ...deletion, projects: [] }
    expect(isSafeLegacyDestructiveTransition(base, unrelatedCoDeletion)).toBe(false)
    expect(isSafeLegacyDestructiveTransitionFromAuthority(committed, unrelatedCoDeletion)).toBe(false)

    const canonicalBase = parseWorkspaceV2State(base)!
    const projectOnlyDeletion = {
      ...canonicalBase,
      revision: 6,
      projects: canonicalBase.projects.filter((project) => project.id === deletedProject.id),
    }
    expect(isSafeLegacyDestructiveTransition(canonicalBase, projectOnlyDeletion)).toBe(true)
    expect(isSafeLegacyDestructiveTransitionFromAuthority(committed, projectOnlyDeletion)).toBe(true)

    const priorManifestAuthority = JSON.parse(serializeWorkspaceAuthority(base))
    for (const project of priorManifestAuthority.manifest.projects) delete project.datasetId
    priorManifestAuthority.manifestDigest = workspaceTestDigest(priorManifestAuthority.manifest)
    const parsedPriorManifestAuthority = parseWorkspaceCommitAuthority(JSON.stringify(priorManifestAuthority))!
    expect(parsedPriorManifestAuthority.schemaVersion).toBe('soil-workspace-authority-v3')
    expect(isSafeLegacyDestructiveTransitionFromAuthority(parsedPriorManifestAuthority, deletion)).toBe(false)
    expect(isSafeLegacyDestructiveTransitionFromAuthority(parsedPriorManifestAuthority, projectOnlyDeletion)).toBe(true)
    const duplicateRetainedProject = { ...deletion, projects: [retainedProject, retainedProject] }
    expect(isSafeLegacyDestructiveTransition(base, duplicateRetainedProject)).toBe(false)
    expect(isSafeLegacyDestructiveTransitionFromAuthority(committed, duplicateRetainedProject)).toBe(false)
    expect(isSafeLegacyDestructiveTransition(base, { ...deletion, datasetTombstones: [] })).toBe(false)
    expect(isSafeLegacyDestructiveTransitionFromAuthority(committed, { ...deletion, datasetTombstones: [] })).toBe(false)

    const unboundTamper = JSON.parse(storage.get(WORKSPACE_AUTHORITY_STORAGE_KEY)!)
    unboundTamper.manifest.projects[0].digest = '0000000000000000'
    storage.set(WORKSPACE_AUTHORITY_STORAGE_KEY, JSON.stringify(unboundTamper))
    storage.set(WORKSPACE_STORAGE_KEY, JSON.stringify(deletion))
    const blockedByManifestDigest = loadWorkspaceStateWithMetadata(adapter)
    expect(blockedByManifestDigest).toMatchObject({ source: 'authority', canPersist: false })
    expect(blockedByManifestDigest.rejectedCurrent).toBeUndefined()
    expect(storage.get(WORKSPACE_STORAGE_KEY)).toBe(JSON.stringify(deletion))
    storage.set(WORKSPACE_AUTHORITY_STORAGE_KEY, serializeWorkspaceAuthority(base))

    // Exact predecessor writes only the legacy v2 payload. A fresh upgraded reader has no in-memory fallback.
    storage.set(WORKSPACE_STORAGE_KEY, JSON.stringify(deletion))
    storage.set(LEGACY_WORKSPACE_AUTHORITY_STORAGE_KEY, WORKSPACE_AUTHORITY_VALUE)
    const freshReader = loadWorkspaceStateWithMetadata(adapter)
    expect(freshReader).toMatchObject({ source: 'v2', canPersist: true, state: deletion })
    expect(freshReader.rejectedCurrent).toBeUndefined()
    saveWorkspaceState(freshReader.state, adapter, base)
    const adopted = parseWorkspaceCommitAuthority(storage.get(WORKSPACE_AUTHORITY_STORAGE_KEY) ?? null)!
    expect(workspaceAuthorityMatchesState(adopted, deletion)).toBe(true)
    expect(loadWorkspaceStateWithMetadata(adapter).state.projects.map((project) => project.id))
      .toEqual(['project-retained-after-legacy-delete'])

    expect(isSafeLegacyDestructiveTransitionFromAuthority(committed, {
      ...deletion,
      projects: [{ ...retainedProject, name: '변조 금지' }],
    })).toBe(false)
  })

  it('accepts a predecessor deletion that rolls a matching tombstone through the supported 512-entry cap', async () => {
    const dataset = await validLocalRecord()
    const deletedProject = createProjectRecord(dataset.id, 'cap 삭제 대상', {
      id: 'project-cap-delete',
      now: '2026-08-30T09:00:00.000Z',
    })
    const retainedProject = createProjectRecord('provided-upland-v1', 'cap 보존 대상', {
      id: 'project-cap-retained',
      now: '2026-08-30T09:00:00.000Z',
    })
    const priorTombstones = Array.from({ length: 512 }, (_, index) => ({
      schemaVersion: 'dataset-tombstone-v1' as const,
      // Deliberately reverse lexical ID order: authority must preserve newest-first queue order.
      datasetId: `dataset-cap-prior-${String(511 - index).padStart(3, '0')}`,
      deletedAt: '2026-08-29T09:00:00.000Z',
      revision: 1,
    }))
    const base = {
      ...EMPTY_WORKSPACE_STATE,
      revision: 30,
      projects: [deletedProject, retainedProject],
      localDatasets: [dataset],
      datasetTombstones: priorTombstones,
    }
    const deletion = {
      ...EMPTY_WORKSPACE_STATE,
      revision: 31,
      projects: [retainedProject],
      datasetTombstones: [{
        schemaVersion: 'dataset-tombstone-v1' as const,
        datasetId: dataset.id,
        deletedAt: '2026-08-30T10:00:00.000Z',
        revision: 31,
      }, ...priorTombstones].slice(0, 512),
    }

    expect(isSafeLegacyDestructiveTransition(base, deletion)).toBe(true)
    expect(isSafeLegacyDestructiveTransition(base, {
      ...deletion,
      datasetTombstones: deletion.datasetTombstones.slice(0, 511),
    })).toBe(false)
    expect(isSafeLegacyDestructiveTransition({
      ...base,
      datasetTombstones: priorTombstones.slice(0, 511),
    }, {
      ...deletion,
      datasetTombstones: [deletion.datasetTombstones[0], ...priorTombstones.slice(0, 510)],
    })).toBe(false)
    expect(isSafeLegacyDestructiveTransition(base, {
      ...deletion,
      datasetTombstones: deletion.datasetTombstones.map((tombstone, index) => index === 1
        ? { ...tombstone, deletedAt: '2026-08-30T11:00:00.000Z' }
        : tombstone),
    })).toBe(false)
    const storage = new Map<string, string>()
    const adapter = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value) },
      removeItem: (key: string) => { storage.delete(key) },
    }
    saveWorkspaceState(base, adapter)
    const committed = parseWorkspaceCommitAuthority(storage.get(WORKSPACE_AUTHORITY_STORAGE_KEY) ?? null)!
    expect(committed.manifest?.datasetTombstones.map((entry) => entry.id))
      .toEqual(priorTombstones.map((tombstone) => tombstone.datasetId))
    expect(isSafeLegacyDestructiveTransitionFromAuthority(committed, deletion)).toBe(true)
    expect(isSafeLegacyDestructiveTransitionFromAuthority(committed, {
      ...deletion,
      datasetTombstones: deletion.datasetTombstones.slice(0, 511),
    })).toBe(false)

    const newTombstone = deletion.datasetTombstones[0]
    const invalidCapTransitions: Array<{
      name: string
      state: WorkspaceState
      source: 'invalid' | 'authority'
    }> = [
      {
        name: 'grows past the writer cap',
        state: { ...deletion, datasetTombstones: [newTombstone, ...priorTombstones] },
        source: 'invalid',
      },
      {
        name: 'evicts the newest retained tombstone instead of the oldest tail',
        state: { ...deletion, datasetTombstones: [newTombstone, ...priorTombstones.slice(1)] },
        source: 'authority',
      },
      {
        name: 'appends the new tombstone instead of prepending it',
        state: { ...deletion, datasetTombstones: [...priorTombstones.slice(0, 511), newTombstone] },
        source: 'authority',
      },
      {
        name: 'reorders retained tombstones',
        state: {
          ...deletion,
          datasetTombstones: [
            newTombstone,
            priorTombstones[1],
            priorTombstones[0],
            ...priorTombstones.slice(2, 511),
          ],
        },
        source: 'authority',
      },
    ]
    for (const invalid of invalidCapTransitions) {
      expect(isSafeLegacyDestructiveTransition(base, invalid.state), invalid.name).toBe(false)
      expect(isSafeLegacyDestructiveTransitionFromAuthority(committed, invalid.state), invalid.name).toBe(false)
      const invalidRaw = JSON.stringify(invalid.state)
      storage.set(WORKSPACE_STORAGE_KEY, invalidRaw)
      storage.set(LEGACY_WORKSPACE_AUTHORITY_STORAGE_KEY, WORKSPACE_AUTHORITY_VALUE)
      expect(loadWorkspaceStateWithMetadata(adapter), invalid.name).toMatchObject({
        source: invalid.source,
        canPersist: false,
      })
      expect(storage.get(WORKSPACE_STORAGE_KEY), invalid.name).toBe(invalidRaw)
      expect(storage.get(WORKSPACE_AUTHORITY_STORAGE_KEY), invalid.name)
        .toBe(serializeWorkspaceAuthority(base))
    }

    storage.set(WORKSPACE_STORAGE_KEY, JSON.stringify(deletion))
    storage.set(LEGACY_WORKSPACE_AUTHORITY_STORAGE_KEY, WORKSPACE_AUTHORITY_VALUE)
    expect(loadWorkspaceStateWithMetadata(adapter)).toMatchObject({
      source: 'v2',
      canPersist: true,
      state: deletion,
    })
  })

  describe('연구자가 올린 지표 수대로 분석', () => {
    const rows = 40

    it('accepts a single recognised indicator and keeps only that column', () => {
      const csv = csvWith(['토지이용', '권역', '유기물', '농가명'], Array.from({ length: rows }, (_, row) => ['밭', '전북', variedValue(row, 3), `농가-${row}`]))
      const parsed = parseLocalDatasetCsv(csv, { fileName: '하나.csv' })
      expect(parsed.indicatorKeys).toEqual(['organic_matter'])
      expect(parsed.indicators).toEqual([{ key: 'organic_matter', displayName: '유기물', domain: 'chemical', direction: 'more', source: 'catalog' }])
      expect(parsed.values[0]).toHaveLength(1)
      expect(parsed.mdsExcluded).toEqual([])
      expect(parsed.ignoredColumns).toEqual(['농가명'])
    })

    it('analyses a 10-indicator subset, reports the missing defaults, and counts complete rows over the chosen set only', () => {
      const chosen = INDICATOR_CATALOGS.upland.slice(0, 10)
      const headers = ['토지이용', ...chosen.map((indicator) => indicator.displayName), 'EC_미측정']
      const csv = csvWith(headers, Array.from({ length: rows }, (_, row) => ['밭', ...chosen.map((_, column) => variedValue(row, column)), '']))
      const inspected = inspectLocalDatasetCsv(csv, { fileName: '열개.csv' })
      expect(inspected.dataset.indicatorKeys).toEqual(chosen.map((indicator) => indicator.key))
      expect(inspected.dataset.completeRows).toBe(rows)
      expect(inspected.preview.missingPrimary).toHaveLength(11)
      expect(inspected.preview.customCandidates).toEqual([])
    })

    it('fails with no_indicators when nothing is recognisable, and lists numeric columns that can be added', () => {
      const csv = csvWith(['토지이용', '권역', '내맘대로지표', '메모'], Array.from({ length: rows }, (_, row) => ['밭', '전북', variedValue(row, 1), '비고']))
      const run = () => inspectLocalDatasetCsv(csv, { fileName: '모름.csv' })
      expect(run).toThrow(DatasetImportError)
      try { run() } catch (error) { expect((error as DatasetImportError).code).toBe('no_indicators') }
    })

    it('adds a researcher-defined numeric column with the chosen domain and direction', () => {
      const csv = csvWith(['토지이용', '유기물', '지렁이수', '메모'], Array.from({ length: rows }, (_, row) => ['밭', variedValue(row, 3), variedValue(row, 9), '비고']))
      const before = inspectLocalDatasetCsv(csv, { fileName: '추가.csv' })
      expect(before.preview.customCandidates).toEqual(['지렁이수'])
      expect(before.dataset.indicatorKeys).toEqual(['organic_matter'])
      const after = inspectLocalDatasetCsv(csv, {
        fileName: '추가.csv',
        customIndicators: [{ column: '지렁이수', domain: 'biological', direction: 'more' }],
      })
      expect(after.dataset.indicators.map((indicator) => [indicator.key, indicator.displayName, indicator.domain, indicator.source]))
        .toEqual([['organic_matter', '유기물', 'chemical', 'catalog'], ['custom_1', '지렁이수', 'biological', 'custom']])
      expect(after.dataset.ignoredColumns).toEqual(['메모'])
      expect(() => inspectLocalDatasetCsv(csv, {
        fileName: '추가.csv',
        customIndicators: [{ column: '메모', domain: 'biological', direction: 'more' }],
      })).toThrow(/숫자 지표로 사용할 수 없습니다/)
    })

    it('flags porosity against bulk density and suggests dropping the derived indicator', () => {
      const headers = ['토지이용', '용적밀도', '공극률', '유기물', 'pH']
      const csv = csvWith(headers, Array.from({ length: rows }, (_, row) => {
        const bd = 1 + variedValue(row, 0) / 200
        return ['밭', bd.toFixed(4), ((1 - bd / 2.65) * 100 + (row % 3) * 0.01).toFixed(4), variedValue(row, 5), variedValue(row, 7)]
      }))
      const inspected = inspectLocalDatasetCsv(csv, { fileName: '공극률.csv' })
      expect(inspected.preview.redundancy.pairs).toHaveLength(1)
      expect(inspected.preview.redundancy.pairs[0]).toMatchObject({ a: 'bulk_density', b: 'porosity', suggested: 'porosity' })
      expect(inspected.dataset.mdsExcluded).toEqual([expect.objectContaining({ key: 'porosity', pairKey: 'bulk_density' })])

      const swapped = inspectLocalDatasetCsv(csv, { fileName: '공극률.csv', mdsExcludedKeys: ['bulk_density'] })
      expect(swapped.dataset.mdsExcluded.map((entry) => entry.key)).toEqual(['bulk_density'])
      const keepBoth = inspectLocalDatasetCsv(csv, { fileName: '공극률.csv', mdsExcludedKeys: [] })
      expect(keepBoth.dataset.mdsExcluded).toEqual([])
      const both = inspectLocalDatasetCsv(csv, { fileName: '공극률.csv', mdsExcludedKeys: ['bulk_density', 'porosity'] })
      expect(both.dataset.mdsExcluded).toEqual([])
      const loose = inspectLocalDatasetCsv(csv, { fileName: '공극률.csv', redundancyThreshold: 0.999999 })
      expect(loose.preview.redundancy.pairs).toEqual([])
    })

    it('flags sand·silt·clay (sum 100) as one group although no pair reaches |r| 0.95', async () => {
      const headers = ['토지이용', '모래 지표', '미사 지표', '점토 지표', '유기물', 'pH']
      const csv = csvWith(headers, Array.from({ length: rows }, (_, row) => {
        const a = 20 + ((row * 37) % 41)
        const b = 15 + ((row * 53) % 31)
        const sand = a, silt = b, clay = 100 - a - b
        return ['밭', sand.toFixed(2), silt.toFixed(2), clay.toFixed(2), variedValue(row, 5), variedValue(row, 7)]
      }))
      const inspected = inspectLocalDatasetCsv(csv, {
        fileName: '토성.csv',
        customIndicators: ['모래 지표', '미사 지표', '점토 지표'].map((column) => ({ column, domain: 'physical' as const, direction: 'optimum' as const })),
      })
      expect(inspected.preview.redundancy.pairs).toEqual([])
      const groups = inspected.preview.redundancy.groups ?? []
      expect(groups).toHaveLength(1)
      expect(groups[0].members).toEqual(['custom_1', 'custom_2', 'custom_3'])
      expect(groups[0].memberR2.every((r2) => r2 > 0.999)).toBe(true)
      expect(inspected.dataset.mdsExcluded).toHaveLength(1)
      const [excluded] = inspected.dataset.mdsExcluded
      expect('groupKeys' in excluded && excluded.groupKeys).toHaveLength(2)

      // 연구자가 고른 쪽을 뺀다. 묶음에서 둘을 빼면(짝 둘 다 빼기와 같이) 근거가 사라지므로 빼지 않는다
      const clayOut = inspectLocalDatasetCsv(csv, {
        fileName: '토성.csv',
        customIndicators: ['모래 지표', '미사 지표', '점토 지표'].map((column) => ({ column, domain: 'physical' as const, direction: 'optimum' as const })),
        mdsExcludedKeys: ['custom_3'],
      })
      expect(clayOut.dataset.mdsExcluded).toEqual([{ key: 'custom_3', groupKeys: ['custom_1', 'custom_2'], r2: expect.any(Number) }])
      const twoOut = inspectLocalDatasetCsv(csv, {
        fileName: '토성.csv',
        customIndicators: ['모래 지표', '미사 지표', '점토 지표'].map((column) => ({ column, domain: 'physical' as const, direction: 'optimum' as const })),
        mdsExcludedKeys: ['custom_1', 'custom_3'],
      })
      expect(twoOut.dataset.mdsExcluded).toEqual([])

      // 묶음 제외 기록도 저장·해시 검사를 통과한다
      const referenceContentSha256 = PROVIDED_DATASETS.find((dataset) => dataset.landUse === 'upland')!.referenceContentSha256
      const parsed = clayOut.dataset
      const content = { ...parsed, referenceContentSha256, analysisUnit: 'independent_plot_row' as const }
      const record = createLocalDatasetRecord({
        ...parsed,
        name: '토성',
        analysisUnit: 'independent_plot_row',
        referenceContentSha256,
        sourceSha256: 'c'.repeat(64),
        contentSha256: await sha256Text(canonicalLocalDatasetContent(content)),
      }, { id: 'dataset-texture', now: '2026-10-06T00:00:00.000Z' })
      expect(await hasValidLocalDatasetContent(record)).toBe(true)
    })

    it('restores both new subset records and pre-existing 21-indicator v1 records', async () => {
      const csv = csvWith(['토지이용', '유기물', 'pH', '지렁이수'], Array.from({ length: rows }, (_, row) => ['논', variedValue(row, 3), variedValue(row, 4), variedValue(row, 9)]))
      const parsed = parseLocalDatasetCsv(csv, { fileName: '부분.csv', customIndicators: [{ column: '지렁이수', domain: 'biological', direction: 'more' }] })
      const referenceContentSha256 = PROVIDED_DATASETS.find((dataset) => dataset.landUse === 'paddy')!.referenceContentSha256
      const content = { ...parsed, referenceContentSha256, analysisUnit: 'independent_plot_row' as const }
      const subset = createLocalDatasetRecord({
        ...parsed,
        name: '부분 지표',
        analysisUnit: 'independent_plot_row',
        referenceContentSha256,
        sourceSha256: 'b'.repeat(64),
        contentSha256: await sha256Text(canonicalLocalDatasetContent(content)),
      }, { id: 'dataset-subset', now: '2026-10-02T00:00:00.000Z' })
      expect(subset.schemaVersion).toBe('local-dataset-v2')
      expect(await hasValidLocalDatasetContent(subset)).toBe(true)

      const legacyKeys = INDICATOR_CATALOGS.upland.map((indicator) => indicator.key)
      const legacyValues = Array.from({ length: 32 }, (_, row) => legacyKeys.map((_, column) => variedValue(row, column)))
      const legacyRegions = legacyValues.map(() => '전체')
      const upRef = PROVIDED_DATASETS.find((dataset) => dataset.landUse === 'upland')!.referenceContentSha256
      const legacy = createLocalDatasetRecord({
        name: '예전 자료', analysisUnit: 'independent_plot_row', sourceSha256: 'c'.repeat(64), referenceContentSha256: upRef,
        contentSha256: await sha256Text(canonicalLocalDatasetContent({ landUse: 'upland', referenceContentSha256: upRef, indicatorKeys: legacyKeys, values: legacyValues, regions: legacyRegions, analysisUnit: 'independent_plot_row' })),
        fileName: 'old.csv', landUse: 'upland', totalRows: 32, completeRows: 32, excludedRows: 0, exactDuplicateRows: 0,
        indicatorKeys: legacyKeys, values: legacyValues, regions: legacyRegions, regionCount: 1, ignoredColumns: [],
      }, { id: 'dataset-legacy', now: '2026-09-01T00:00:00.000Z' })
      expect(legacy.schemaVersion).toBe('local-dataset-v1')
      expect(await hasValidLocalDatasetContent(legacy)).toBe(true)

      const state = { schemaVersion: 'soil-workspace-v2', revision: 1, projects: [], localDatasets: [subset, legacy], datasetTombstones: [] }
      const restored = parseWorkspaceV2State(JSON.parse(JSON.stringify(state)))
      expect(restored?.localDatasets.map((dataset) => dataset.schemaVersion)).toEqual(['local-dataset-v2', 'local-dataset-v1'])
      expect(localDatasetIndicators(restored!.localDatasets[1])).toHaveLength(21)

      const tamperedMeta = JSON.parse(JSON.stringify(state))
      tamperedMeta.localDatasets[0].indicators[2].source = 'catalog'
      expect(parseWorkspaceV2State(tamperedMeta)).toBeNull()
      const wrongWidth = JSON.parse(JSON.stringify(state))
      wrongWidth.localDatasets[0].indicatorKeys.pop()
      expect(parseWorkspaceV2State(wrongWidth)).toBeNull()
    })
  })
})
