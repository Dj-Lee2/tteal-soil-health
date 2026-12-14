import uplandReference from '../../public/shi-fields-v0.1.json'
import paddyReference from '../../public/shi-fields-paddy-v0.1.json'
import { INDICATOR_CATALOGS, KNOWN_INDICATORS, knownIndicator, recognitionOrder } from './catalog'
import { impossibleMeasurementReason, isSafeMeasurementValue, MAX_ABS_MEASUREMENT_VALUE } from './numeric-contract'
import { proposeRedundancy, resolveExclusions, DEFAULT_REDUNDANCY_THRESHOLD, type RedundancyReport } from './redundancy'
import {
  AUXILIARY_HEADERS,
  AUXILIARY_ROLES,
  MANAGEMENT_ROLES,
  standardizeYield,
  type AuxiliaryColumnSelection,
  type AuxiliaryRole,
  type LocalAuxiliaryCategorical,
  type LocalAuxiliaryData,
  type LocalAuxiliaryNumeric,
} from './auxiliary'
import type { IndicatorDirection, IndicatorDomain, LocalIndicatorMeta, ParsedLocalDataset } from './types'
import type { SoilSystem } from '../context/SoilSystemContext'
import { normalizeTexture, textureClass, type TextureRecord } from '../observed/soil-texture'

export type DatasetImportErrorCode =
  | 'empty_file'
  | 'too_many_rows'
  | 'too_many_columns'
  | 'invalid_header'
  | 'land_use_required'
  | 'mixed_land_use'
  | 'unknown_land_use'
  | 'ambiguous_land_use_columns'
  | 'land_use_mismatch'
  | 'missing_indicators'
  | 'no_indicators'
  | 'invalid_custom_indicator'
  | 'ambiguous_indicators'
  | 'too_few_complete_rows'
  | 'invalid_csv_syntax'
  | 'invalid_spreadsheet'
  | 'invalid_encoding'
  | 'invalid_numeric_value'
  | 'invalid_texture'
  | 'value_out_of_range'
  | 'constant_indicators'
  | 'invalid_auxiliary_column'

export class DatasetImportError extends Error {
  readonly code: DatasetImportErrorCode
  readonly details?: string[]

  constructor(code: DatasetImportErrorCode, message: string, details?: string[]) {
    super(message)
    this.name = 'DatasetImportError'
    this.code = code
    this.details = details
  }
}

export function countExactDuplicateRows(values: readonly (readonly number[])[]): number {
  const fingerprints = new Map<string, number>()
  for (const row of values) {
    const fingerprint = row.join('|')
    fingerprints.set(fingerprint, (fingerprints.get(fingerprint) ?? 0) + 1)
  }
  return [...fingerprints.values()].reduce((sum, count) => sum + Math.max(0, count - 1), 0)
}

const LAND_USE_HEADERS = ['토지이용', '논밭구분', '경지구분', 'land_use', 'landuse']
const REGION_HEADERS = ['권역', '지역', '시도', 'region', 'province']
/** 권역 열이 없을 때 대신 묶을 열(연구자 파일에 흔한 이름, 10-13 UX 점검 P1). 권역 열이 있으면 그쪽이 먼저다. */
const REGION_FALLBACK_HEADERS = ['권역명', '지역명', '도', '시군', '시군구', '시·군', 'district', 'county', 'city']
const TEXTURE_HEADERS = ['토성', '토양토성', 'texture', 'soil_texture', 'soil texture']
const SAND_HEADERS = ['모래', '모래%', 'sand', 'sand%']
const SILT_HEADERS = ['미사', '미사%', 'silt', 'silt%']
const CLAY_HEADERS = ['점토', '점토%', 'clay', 'clay%']
const MAX_ROWS = 3000
const MAX_COLUMNS = 128
/** 계산을 막는 최소 완전사례 수(2026-11-11 연구자 결정: 30 → 10). 10~29행은 경고와 함께 분석한다. */
export const MIN_COMPLETE_ROWS = 10
/** 권장 완전사례 수 — 이보다 적으면 백분위 기준·대표지표 선발이 표본에 크게 좌우된다는 안내를 계속 보인다. */
export const RECOMMENDED_COMPLETE_ROWS = 30

/** 0부터 센 열 번호 → 엑셀 열 이름(A, B, …, Z, AA). */
function columnLetter(index: number): string {
  let name = ''
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name
  return name
}

export function normalizeColumnName(value: string): string {
  return value
    .normalize('NFKC')
    .trim()
    .toLocaleLowerCase('ko-KR')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, '')
    .replace(/\s+(?:mg\/m[³3]|kg\/cm[²2]|g\/kg|mg\/kg|cmol(?:c|\+)?\/kg|g\/cm[³3]|dS\/m|mS\/cm|MPa|kPa|%)\s*$/i, '')
    .replace(/[βΒ]/g, 'beta')
    .replace(/[^a-z0-9가-힣]+/g, '')
}

function delimiterFor(text: string): string {
  const first = text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] ?? ''
  const choices = [',', '\t', ';']
  return choices
    .map((delimiter) => ({ delimiter, count: first.split(delimiter).length - 1 }))
    .sort((a, b) => b.count - a.count)[0]?.delimiter ?? ','
}

function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let state: 'unquoted' | 'quoted' | 'after_quote' = 'unquoted'
  let physicalLine = 1
  const source = text.replace(/^\uFEFF/, '')

  const syntaxError = (reason: string): never => {
    throw new DatasetImportError(
      'invalid_csv_syntax',
      'CSV 따옴표 형식이 올바르지 않습니다. 따옴표는 셀 전체를 감쌀 때만 사용해 주세요.',
      [`${physicalLine}행 ${row.length + 1}열: ${reason}`],
    )
  }
  const finishCell = () => {
    row.push(cell.trim())
    cell = ''
    state = 'unquoted'
  }
  const finishRow = () => {
    finishCell()
    if (row.some((value) => value !== '')) rows.push(row)
    row = []
  }

  for (let i = 0; i < source.length; i += 1) {
    const char = source[i]
    if (state === 'quoted') {
      if (char === '"' && source[i + 1] === '"') {
        cell += '"'
        i += 1
      } else if (char === '"') {
        state = 'after_quote'
      } else {
        cell += char
        if (char === '\n') physicalLine += 1
      }
      continue
    }

    if (state === 'after_quote') {
      if (char === delimiter) finishCell()
      else if (char === '\n' || char === '\r') {
        if (char === '\r' && source[i + 1] === '\n') i += 1
        finishRow()
        physicalLine += 1
      } else syntaxError('닫는 따옴표 뒤에 구분자나 줄바꿈이 아닌 문자가 있습니다.')
      continue
    }

    if (char === '"') {
      if (cell !== '') syntaxError('셀 중간에서 따옴표가 시작되었습니다.')
      state = 'quoted'
    } else if (char === delimiter) finishCell()
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i += 1
      finishRow()
      physicalLine += 1
    } else cell += char
  }

  if (state === 'quoted') syntaxError('파일 끝까지 닫는 따옴표가 없습니다.')
  finishRow()
  return rows
}

function landUseValue(value: string): SoilSystem | null {
  const normalized = normalizeColumnName(value)
  if (normalized === '논' || normalized === 'paddy' || normalized === 'ricepaddy') return 'paddy'
  if (normalized === '밭' || normalized === 'upland' || normalized === 'field') return 'upland'
  return null
}

function indicesForHeader(headers: string[], candidates: string[]): number[] {
  const normalized = new Set(candidates.map(normalizeColumnName))
  return headers.flatMap((header, index) => normalized.has(normalizeColumnName(header)) ? [index] : [])
}

function indexForHeader(headers: string[], candidates: string[]): number {
  return indicesForHeader(headers, candidates)[0] ?? -1
}

function parseNumber(value: string): number | null | undefined {
  const raw = value.trim()
  if (raw === '' || /^(na|n\/a|null|nan|-+)$/i.test(raw)) return null
  const token = raw.endsWith('%') ? raw.slice(0, -1).trim() : raw
  const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/
  // 천 단위 쉼표는 첫 묶음이 0으로 시작하지 않을 때만(1,234). '0,339'는 소수점 쉼표라 339로 읽으면 1000배가 된다.
  const grouped = /^[+-]?[1-9]\d{0,2}(?:,\d{3})+(?:\.\d*)?(?:[eE][+-]?\d+)?$/
  if (!decimal.test(token) && !grouped.test(token)) return undefined
  const parsed = Number(token.replace(/,/g, ''))
  return Number.isNaN(parsed) ? undefined : parsed
}

export const MIN_INDICATORS = 1
export const MAX_CUSTOM_NAME = 80

/** 사전에 없는 숫자 열을 지표로 넣을 때 연구자가 정하는 값. */
export interface CustomIndicatorChoice {
  column: string
  displayName?: string
  domain: IndicatorDomain
  direction: IndicatorDirection
}

export interface LocalImportOptions {
  fileName: string
  landUse?: SoilSystem
  customIndicators?: readonly CustomIndicatorChoice[]
  /** 연구자가 확정한 중복 제외 지표 키. 생략하면 자동 제안을 그대로 쓴다. */
  mdsExcludedKeys?: readonly string[]
  redundancyThreshold?: number
  /** 외부 타당성 확인용 보조 열. 역할을 생략하면 열 이름으로 자동 인식, null이면 쓰지 않는다. */
  auxiliaryColumns?: AuxiliaryColumnSelection
}

export interface LocalImportPreview {
  /** 논·밭 기본 지표 중 이 파일에 없는 것(오류 아님, 안내용). */
  missingPrimary: string[]
  /** 열 이름 줄 위에서 건너뛴 제목·설명 줄 수(엑셀 보고서 모양 파일). */
  skippedLeadingRows: number
  /** 인식하지 못했지만 숫자로만 채워진 열 — 연구자가 지표로 추가할 수 있다. */
  customCandidates: string[]
  redundancy: RedundancyReport
  /** 권역으로 묶은 열 이름. 없으면 null(전체 한 권역). */
  regionColumn: string | null
  /** 열 이름 아래 단위 줄을 건너뛰었는지. */
  unitRowSkipped: boolean
  /** 사전 지표로 알아봤지만 값이 하나도 없어 뺀 열(측정하지 않은 지표). */
  emptyIndicators: string[]
  /** 읽은 엑셀 시트(CSV에는 없음). */
  sheetName?: string
  valueWarnings: { name: string; impossible: number[]; outside: number[] }[]
  /** 분석·보조·추가 지표에서 빼고 값은 저장하지 않은 좌표 열. */
  locationColumns: string[]
  unitWarnings: { name: string; found: string; expected: string }[]
  /** 보조 열로 고를 수 있는 열(지표·토지이용·권역·토성 열 제외). */
  auxiliaryCandidates: string[]
  /** 이번 확인에서 쓴 보조 열(자동 인식 또는 연구자 선택). */
  auxiliaryColumns: Record<AuxiliaryRole, string | null>
  /** 자동 인식 후보 열이 둘 이상이라 고르지 않은 역할. */
  auxiliaryAmbiguous: AuxiliaryRole[]
}

export interface LocalImportResult {
  dataset: ParsedLocalDataset
  preview: LocalImportPreview
  /**
   * 분석 행 순서의 보조 열 값. 데이터셋 기록과 분리되어 저장·내보내기·서버 요청에 들어가지 않는다.
   * 고른 보조 열이 없으면 null.
   */
  auxiliary: LocalAuxiliaryData | null
}

const LATITUDE_HEADERS = new Set(['위도', 'latitude', 'lat'])
const LONGITUDE_HEADERS = new Set(['longitude', 'lon', 'long', 'lng'])

/** 맨몸 '경도'만 좌표로 판정한다. 명시된 토양 경도·단위는 무조건 지표다. */
function locationColumnIndices(headers: string[], rows: string[][]): Set<number> {
  const normalized = headers.map(normalizeColumnName)
  const hasLatitude = normalized.some((name) => LATITUDE_HEADERS.has(name))
  return new Set(headers.flatMap((header, index) => {
    const name = normalized[index]
    if (LATITUDE_HEADERS.has(name) || LONGITUDE_HEADERS.has(name) || /gps|좌표/.test(name)) return [index]
    if (header.trim().normalize('NFKC') !== '경도') return []
    const numeric = rows.map((row) => (row[index] ?? '').trim()).filter(Boolean)
    const eastLongitude = numeric.length > 0 && numeric.every((raw) => {
      const value = parseNumber(raw)
      return raw.includes('.') && typeof value === 'number' && value >= 124 && value <= 132
    })
    return hasLatitude || eastLongitude ? [index] : []
  }))
}

function recognizedColumns(headers: string[], landUse: SoilSystem, excluded = new Set<number>()): {
  matches: { index: number; meta: LocalIndicatorMeta }[]
  missingPrimary: string[]
  ambiguous: string[]
} {
  const normalizedHeaders = headers.map(normalizeColumnName)
  const matches: { index: number; meta: LocalIndicatorMeta }[] = []
  const ambiguous: string[] = []
  const claimed = new Set<number>()
  for (const indicator of recognitionOrder(landUse)) {
    const aliases = new Set(indicator.aliases.map(normalizeColumnName))
    const found = normalizedHeaders.flatMap((header, index) => aliases.has(header) && !claimed.has(index) && !excluded.has(index) ? [index] : [])
    if (found.length === 0) continue
    if (found.length > 1) ambiguous.push(indicator.displayName)
    claimed.add(found[0])
    matches.push({
      index: found[0],
      meta: { key: indicator.key, displayName: indicator.displayName, domain: indicator.domain, direction: indicator.direction, source: 'catalog' },
    })
  }
  // 화면·저장 순서는 연구자 파일의 열 순서를 따른다.
  matches.sort((left, right) => left.index - right.index)
  const foundKeys = new Set(matches.map((match) => match.meta.key))
  const missingPrimary = INDICATOR_CATALOGS[landUse].filter((indicator) => !foundKeys.has(indicator.key)).map((indicator) => indicator.displayName)
  return { matches, missingPrimary, ambiguous }
}

function numericOnlyColumn(dataRows: string[][], index: number): boolean {
  let seen = 0
  for (const row of dataRows) {
    const raw = (row[index] ?? '').trim()
    if (!raw) continue
    const parsed = parseNumber(raw)
    if (parsed === undefined) return false
    if (parsed !== null) seen += 1
  }
  return seen > 0
}

/** 보조 열 역할마다 쓸 열 번호. 자동 인식은 후보가 정확히 하나일 때만 고른다. */
function resolveAuxiliaryColumns(
  headers: string[],
  eligible: (index: number) => boolean,
  selection: AuxiliaryColumnSelection,
): { columns: Record<AuxiliaryRole, number>; ambiguous: AuxiliaryRole[] } {
  const columns = Object.fromEntries(AUXILIARY_ROLES.map((role) => [role, -1])) as Record<AuxiliaryRole, number>
  const ambiguous: AuxiliaryRole[] = []
  // 확인 줄의 개별 해제만 허용한다. 중복 열은 별칭 우선순위(예: 최초 인증연도 → 인증연도)로 자동 결정한다.
  for (const role of AUXILIARY_ROLES) {
    const chosen = selection[role]
    if (chosen === null || chosen === undefined) continue
    const found = headers.flatMap((header, index) => (header === chosen ? [index] : []))
    if (found.length !== 1 || !eligible(found[0])) {
      throw new DatasetImportError('invalid_auxiliary_column', '보조 열로 고른 열을 사용할 수 없습니다. 지표·토지이용·권역·토성이 아닌 열 하나를 골라 주세요.', [chosen])
    }
    if (AUXILIARY_ROLES.some((other) => columns[other] === found[0])) {
      throw new DatasetImportError('invalid_auxiliary_column', '한 열을 두 보조 역할에 함께 쓸 수 없습니다.', [chosen])
    }
    columns[role] = found[0]
  }
  const taken = (index: number) => AUXILIARY_ROLES.some((role) => columns[role] === index)
  for (const role of AUXILIARY_ROLES) {
    if (selection[role] !== undefined) continue
    const found = AUXILIARY_HEADERS[role].flatMap((alias) => indicesForHeader(headers, [alias]).filter((index) => eligible(index) && !taken(index)))
    if (found.length > 0) columns[role] = found[0]
  }
  return { columns, ambiguous }
}

const AUXILIARY_LABEL_MAX = 40

function auxiliaryCategory(raw: string): string | null {
  const value = raw.trim()
  if (value === '' || /^(na|n\/a|null|nan|-+)$/i.test(value)) return null
  return value.slice(0, AUXILIARY_LABEL_MAX)
}

/** 생산량·투입량: 0 이상 유한한 수. 연도: 네 자리 정수. */
function auxiliaryNumber(raw: string, role: 'yield' | 'inputAmount' | 'certificationYear' | 'harvestYear'): number | null | undefined {
  const parsed = parseNumber(raw)
  if (parsed === null || parsed === undefined) return parsed
  if (!Number.isFinite(parsed) || !isSafeMeasurementValue(parsed)) return undefined
  if (role === 'yield' || role === 'inputAmount') return parsed >= 0 ? parsed : undefined
  return Number.isInteger(parsed) && parsed >= 1000 && parsed <= 9999 ? parsed : undefined
}

const DOMAINS: readonly IndicatorDomain[] = ['physical', 'chemical', 'biological']
const DIRECTIONS: readonly IndicatorDirection[] = ['more', 'less', 'optimum']

// 확정 평가에서는 불완전·비숫자 행을 버리지 않는다. 연구용 완전사례 파서와
// 열 인식·숫자 해석·보조 역할은 공유하되 행별 실패를 결과에서 따로 보고한다.
export interface EvaluationImportRow {
  number: number
  name: string | null
  region: string | null
  crop: string | null
  values: (number | null)[]
  invalid: string[]
  invalidReasons?: Record<string, '빈칸' | '숫자가 아닌 값' | '불가능한 값'>
  outside?: string[]
  yield: number | null
  certificationYear: number | null
  harvestYear: number | null
  texture: TextureRecord | null
}
export interface EvaluationImport {
  landUse: SoilSystem
  /** 분석·보조 지표에 포함하지 않은 위치 열. */
  locationColumns?: string[]
  keys: string[]
  rows: EvaluationImportRow[]
  regionColumn: string | null
  cropColumn: string | null
  yieldColumn: string | null
  yearColumn: string | null
  unitWarnings?: { name: string; found: string; expected: string }[]
}

/** 연구 업로드와 평가 업로드가 공유하는 관측값·열 단위 판정. */
function measurementStatus(value: number, key: string, range?: { cohort_min: number; cohort_max: number }): 'impossible' | 'outside' | null {
  if (impossibleMeasurementReason(key, value)) return 'impossible'
  return range && (value < range.cohort_min || value > range.cohort_max) ? 'outside' : null
}

function indicatorUnitWarning(header: string, meta: LocalIndicatorMeta, landUse: SoilSystem): { name: string; found: string; expected: string }[] {
  const expected = knownIndicator(meta.key, landUse)?.unit
  // 단위가 명시된 이름만 대조한다. 지표 약어 괄호(예: DHA)는 단위가 아니다.
  const found = header.match(/(?:\(|\[|\s)(%|Mg\/m[³3]|kg\/cm[²2]|g\/kg|mg\/kg|cmol(?:c|⁺)?\/kg|g\/cm[³3]|dS\/m|mS\/cm|MPa|kPa|1:5)(?:\)|\])?\s*$/i)?.[1]
  return expected && found && found.toLowerCase().replace('³', '3') !== expected.toLowerCase().replace('³', '3')
    ? [{ name: meta.displayName, found, expected }] : []
}

const NAME_HEADERS = ['시료명', '시료번호', '시료 이름', '시료 번호', '포장명', '포장번호', '포장 이름', '포장 번호', 'sample_id', 'sample name', 'field_id', 'field name']

export function inspectEvaluationCsv(text: string, landUse: SoilSystem): EvaluationImport {
  if (!text.trim()) throw new DatasetImportError('empty_file', '파일에 분석할 내용이 없습니다.')
  return inspectEvaluationTable(parseDelimited(text, delimiterFor(text)), landUse)
}

export function inspectEvaluationTable(table: string[][], landUse: SoilSystem): EvaluationImport {
  if (table.length < 2) throw new DatasetImportError('empty_file', '열 이름 아래에 측정값 행이 없습니다.')
  const skipped = headerRowIndex(table)
  const { header: headers, rows: allRows } = dropEmptyColumns(table[skipped], table.slice(skipped + 1))
  const unitSkipped = allRows.length > 1 && isUnitRow(allRows[0])
  const rows = unitSkipped ? allRows.slice(1) : allRows
  if (rows.length > MAX_ROWS || headers.length > MAX_COLUMNS) throw new DatasetImportError('too_many_rows', '파일의 행 또는 열 수가 허용 범위를 넘습니다.')
  if (!rows.length) throw new DatasetImportError('empty_file', '측정값 행이 없습니다.')
  if (headers.some((h) => !h.trim() || h.length > 255)) throw new DatasetImportError('invalid_header', '열 이름을 확인해 주세요.')
  const landColumns = indicesForHeader(headers, LAND_USE_HEADERS)
  if (landColumns.length > 1) throw new DatasetImportError('ambiguous_land_use_columns', '논·밭 구분 열이 둘 이상입니다.')
  const landColumn = landColumns[0] ?? -1
  if (landColumn >= 0 && rows.some((row) => landUseValue(row[landColumn] ?? '') !== landUse)) throw new DatasetImportError('land_use_mismatch', '선택한 토지이용과 파일의 논·밭 구분이 일치하지 않습니다.')
  const locationIndices = locationColumnIndices(headers, rows)
  const recognized = recognizedColumns(headers, landUse, locationIndices)
  if (recognized.ambiguous.length) throw new DatasetImportError('ambiguous_indicators', '같은 지표로 해석되는 열이 둘 이상 있습니다.', recognized.ambiguous)
  const matches = recognized.matches
  const reserved = new Set([landColumn, ...matches.map((m) => m.index), ...locationIndices].filter((n) => n >= 0))
  const nameIndex = indexForHeader(headers, NAME_HEADERS)
  const regionIndex = indexForHeader(headers, REGION_HEADERS) >= 0 ? indexForHeader(headers, REGION_HEADERS) : indexForHeader(headers, REGION_FALLBACK_HEADERS)
  const textureIndex = indexForHeader(headers, TEXTURE_HEADERS)
  for (const index of [nameIndex, regionIndex, textureIndex]) if (index >= 0) reserved.add(index)
  const auxiliary = resolveAuxiliaryColumns(headers, (index) => !reserved.has(index), {})
  const at = (role: AuxiliaryRole) => auxiliary.columns[role]
  const ranges = new Map((landUse === 'upland' ? uplandReference : paddyReference).indicators.map((indicator) => [indicator.key, indicator]))
  const entries = rows.map((row, index): EvaluationImportRow => {
    const invalid: string[] = []
    const invalidReasons: NonNullable<EvaluationImportRow['invalidReasons']> = {}
    const outside: string[] = []
    const values = matches.map(({ index: col, meta }) => {
      const parsed = parseNumber(row[col] ?? '')
      const status = typeof parsed === 'number' && isSafeMeasurementValue(parsed) ? measurementStatus(parsed, meta.key, ranges.get(meta.key)) : null
      const reason = parsed === null ? '빈칸' : parsed === undefined || !isSafeMeasurementValue(parsed) ? '숫자가 아닌 값' : status === 'impossible' ? '불가능한 값' : null
      if (reason) { invalid.push(meta.displayName); invalidReasons[meta.key] = reason }
      if (status === 'outside') outside.push(meta.key)
      return reason ? null : parsed ?? null
    })
    const numeric = (role: 'yield' | 'certificationYear' | 'harvestYear') => at(role) < 0 ? null : auxiliaryNumber(row[at(role)] ?? '', role)
    const rawYield = numeric('yield')
    const rawUnit = at('yieldUnit') >= 0 ? row[at('yieldUnit')] ?? '' : null
    const standardized = typeof rawYield === 'number' ? standardizeYield(rawYield, rawUnit, headers[at('yield')]) : null
    const texture = textureIndex >= 0 ? normalizeTexture(row[textureIndex] ?? '') : null
    return {
      number: index + 1, name: nameIndex >= 0 ? (row[nameIndex] ?? '').trim().slice(0, 100) || null : null,
      region: regionIndex >= 0 ? (row[regionIndex] ?? '').trim().slice(0, 40) || null : null,
      crop: at('crop') >= 0 ? auxiliaryCategory(row[at('crop')] ?? '') : null,
      values, invalid, invalidReasons, outside, yield: standardized ?? null,
      certificationYear: numeric('certificationYear') ?? null,
      harvestYear: numeric('harvestYear') ?? null,
      texture: texture ? { texture, clay: null } : null,
    }
  })
  return { landUse, locationColumns: headers.filter((_, index) => locationIndices.has(index)), keys: matches.map((m) => m.meta.key), rows: entries,
    regionColumn: regionIndex < 0 ? null : headers[regionIndex], cropColumn: at('crop') < 0 ? null : headers[at('crop')],
    yieldColumn: at('yield') < 0 ? null : headers[at('yield')], yearColumn: at('certificationYear') < 0 ? null : headers[at('certificationYear')],
    unitWarnings: matches.flatMap(({ index, meta }) => indicatorUnitWarning(headers[index], meta, landUse)),
  }
}

export function parseLocalDatasetCsv(text: string, options: LocalImportOptions): ParsedLocalDataset {
  return inspectLocalDatasetCsv(text, options).dataset
}

export function inspectLocalDatasetCsv(text: string, options: LocalImportOptions): LocalImportResult {
  if (!text.trim()) throw new DatasetImportError('empty_file', '파일에 분석할 내용이 없습니다.')
  return inspectLocalDatasetTable(parseDelimited(text, delimiterFor(text)), options)
}

export function hasRecognizedIndicatorHeaders(table: readonly string[][]): boolean {
  const aliases = new Set(KNOWN_INDICATORS.flatMap((indicator) => indicator.aliases.map(normalizeColumnName)))
  return table.slice(0, 10).some((row) => row.some((cell) => aliases.has(normalizeColumnName(cell))))
}

/** 열 이름으로 알아보는 칸 수(토지이용·권역·사전 지표). 첫 줄이 제목 줄인지 가리는 데만 쓴다. */
function knownHeaderCount(row: readonly string[]): number {
  const names = new Set([...LAND_USE_HEADERS, ...REGION_HEADERS, ...REGION_FALLBACK_HEADERS].map(normalizeColumnName))
  for (const indicator of KNOWN_INDICATORS) for (const alias of indicator.aliases) names.add(normalizeColumnName(alias))
  return row.filter((cell) => cell.trim() && names.has(normalizeColumnName(cell))).length
}

/**
 * 엑셀 보고서처럼 맨 위에 제목·설명 줄이 있는 파일: 첫 줄에서 알아보는 열 이름이 없고, 10줄 안에 알아보는 이름이
 * 2개 이상인 줄이 있으면 그 줄을 열 이름 줄로 본다. 그 밖에는 예전처럼 첫 줄이 열 이름이다.
 */
function headerRowIndex(table: readonly string[][]): number {
  if (knownHeaderCount(table[0] ?? []) > 0) return 0
  for (let index = 1; index < Math.min(table.length - 1, 10); index += 1) {
    if (knownHeaderCount(table[index]) >= 2) return index
  }
  return 0
}

/** 열 이름도 값도 모두 빈 열(엑셀에서 서식만 남은 오른쪽 열)을 뺀다. */
const UNIT_CELL = /^(?:\(?\s*(?:g\/kg|mg\/kg|cmolc?\/kg|cmol\(\+\)\/kg|cmolc\/kg|me\/100g|ds\/m|ms\/cm|g\/cm3|g\/cm³|mg\/m3|%|‰|mpa|kpa|bar|μg\/g|ug\/g|mg\/l|단위|unit|units|1:5|\(1:5\))[^0-9]*\)?)$/i

/** 숫자가 하나도 없고 단위로 보이는 칸이 둘 이상인 줄 = 단위 줄. */
function isUnitRow(row: readonly string[]): boolean {
  const cells = row.map((cell) => cell.trim()).filter(Boolean)
  if (cells.length < 2 || cells.some((cell) => parseNumber(cell) !== undefined && parseNumber(cell) !== null)) return false
  return cells.filter((cell) => UNIT_CELL.test(cell)).length >= 2
}

function dropEmptyColumns(header: string[], rows: string[][]): { header: string[]; rows: string[][] } {
  const keep = header.map((name, column) => name.trim() !== '' || rows.some((row) => (row[column] ?? '').trim() !== ''))
  if (keep.every(Boolean)) return { header, rows }
  return {
    header: header.filter((_, column) => keep[column]),
    rows: rows.map((row) => row.filter((_, column) => keep[column])),
  }
}

export function inspectLocalDatasetTable(table: string[][], options: LocalImportOptions): LocalImportResult {
  if (table.length < 2) throw new DatasetImportError('empty_file', '열 이름 아래에 측정값 행이 없습니다. 포장마다 한 행씩 값을 넣어 올려 주세요.')
  const skippedLeadingRows = headerRowIndex(table)
  const { header: headers, rows: allDataRows } = dropEmptyColumns(table[skippedLeadingRows], table.slice(skippedLeadingRows + 1))
  // 열 이름 바로 아래 줄이 단위 줄(g/kg·mg/kg·% 등)이면 건너뛰고 알린다(10-13 UX 점검 P5).
  const unitRowSkipped = allDataRows.length > 1 && isUnitRow(allDataRows[0])
  const dataRows = unitRowSkipped ? allDataRows.slice(1) : allDataRows
  const firstDataRowNumber = skippedLeadingRows + 2 + (unitRowSkipped ? 1 : 0)
  if (dataRows.length === 0) throw new DatasetImportError('empty_file', '열 이름 아래에 측정값 행이 없습니다. 포장마다 한 행씩 값을 넣어 올려 주세요.')
  if (headers.length > MAX_COLUMNS) throw new DatasetImportError('too_many_columns', `열은 ${MAX_COLUMNS}개까지 불러올 수 있습니다.`)
  const badHeaders = headers.flatMap((header, column) => (!header.trim() || header.length > 255 ? [`${skippedLeadingRows + 1}행 ${columnLetter(column)}열`] : []))
  if (badHeaders.length > 0) {
    throw new DatasetImportError(
      'invalid_header',
      '비어 있거나 255자를 넘는 열 이름이 있습니다. 열 이름 줄의 칸을 채우거나 그 열을 지워 주세요.',
      badHeaders,
    )
  }
  if (dataRows.length > MAX_ROWS) throw new DatasetImportError('too_many_rows', `행은 ${MAX_ROWS.toLocaleString()}개까지 불러올 수 있습니다.`)

  const landUseColumns = indicesForHeader(headers, LAND_USE_HEADERS)
  if (landUseColumns.length > 1) {
    throw new DatasetImportError(
      'ambiguous_land_use_columns',
      '논·밭 메타데이터 열이 두 개 이상입니다. 하나의 canonical 토지이용 열만 남겨 주세요.',
      landUseColumns.map((index) => headers[index]),
    )
  }
  const landUseColumn = landUseColumns[0] ?? -1
  const explicitLandUses = new Set<SoilSystem>()
  const unknownLandUses = new Set<string>()
  let missingLandUseRows = 0
  if (landUseColumn >= 0) {
    for (const row of dataRows) {
      const rawValue = (row[landUseColumn] ?? '').trim()
      const value = landUseValue(rawValue)
      if (value) explicitLandUses.add(value)
      else if (rawValue) unknownLandUses.add(rawValue.slice(0, 40))
      else if (row.some((cell) => cell.trim())) missingLandUseRows += 1
    }
  }
  if (missingLandUseRows > 0) {
    throw new DatasetImportError(
      'unknown_land_use',
      `토지이용 열이 비어 있는 행이 ${missingLandUseRows.toLocaleString('ko-KR')}개 있습니다. 모든 분석 행을 논 또는 밭으로 확인해 주세요.`,
      [`빈 토지이용 ${missingLandUseRows}행`],
    )
  }
  if (unknownLandUses.size > 0) {
    throw new DatasetImportError(
      'unknown_land_use',
      '토지이용 열에 논·밭으로 확인할 수 없는 값이 있습니다.',
      [...unknownLandUses].slice(0, 8),
    )
  }
  if (explicitLandUses.size > 1) {
    throw new DatasetImportError('mixed_land_use', '논과 밭이 섞인 파일은 하나의 분석으로 합치지 않습니다. 파일을 나누어 올려 주세요.')
  }
  const explicit = [...explicitLandUses][0]
  if (options.landUse && explicit && options.landUse !== explicit) {
    throw new DatasetImportError('land_use_mismatch', '선택한 토지이용과 파일의 논·밭 구분이 일치하지 않습니다.')
  }
  const landUse = options.landUse ?? explicit
  if (!landUse) {
    throw new DatasetImportError('land_use_required', '파일에서 논·밭을 확정할 수 없습니다. 업로드할 때 한 번 선택해 주세요.')
  }

  const locationIndices = locationColumnIndices(headers, dataRows)
  const recognized = recognizedColumns(headers, landUse, locationIndices)
  if (recognized.ambiguous.length > 0) {
    throw new DatasetImportError('ambiguous_indicators', '같은 지표로 해석되는 열이 둘 이상 있습니다. 한 열만 남겨 주세요.', recognized.ambiguous)
  }
  // 양식의 지표 열 중 값을 하나도 넣지 않은 열은 '측정하지 않은 지표'로 보고 뺀다(2026-11-11 연구자 결정).
  // 남겨 두면 모든 행이 결측이 되어 완전사례가 0행이 된다.
  const columnHasValue = (index: number) => dataRows.some((row) => (row[index] ?? '').trim() !== '')
  const emptyMatches = recognized.matches.filter((match) => !columnHasValue(match.index))
  const matches = recognized.matches.filter((match) => columnHasValue(match.index))
  const emptyIndicators = emptyMatches.map((match) => match.meta.displayName)
  const missingPrimary = recognized.missingPrimary.filter((name) => !emptyIndicators.includes(name))
  const emptyColumnIndices = new Set(emptyMatches.map((match) => match.index))

  const primaryRegionColumn = indexForHeader(headers, REGION_HEADERS)
  const regionColumn = primaryRegionColumn >= 0 ? primaryRegionColumn : indexForHeader(headers, REGION_FALLBACK_HEADERS)
  const textureColumn = indexForHeader(headers, TEXTURE_HEADERS)
  const grainColumns = [SAND_HEADERS, SILT_HEADERS, CLAY_HEADERS].map((names) => indexForHeader(headers, names))
  const contextColumns = [textureColumn, ...grainColumns].filter((column) => column >= 0)
  const reserved = new Set([landUseColumn, regionColumn, ...contextColumns, ...matches.map((match) => match.index)].filter((index) => index >= 0))
  // 보조 열은 지표가 아니다: 지표·맥락 열과 값이 빈 지표 열을 빼고 고르며, 고른 열은 지표 추가 후보에서 뺀다.
  const auxiliaryEligible = (index: number) => !reserved.has(index) && !emptyColumnIndices.has(index) && !locationIndices.has(index)
  const auxiliaryCandidates = headers.filter((_, index) => auxiliaryEligible(index))
  const auxiliaryResolved = resolveAuxiliaryColumns(headers, auxiliaryEligible, options.auxiliaryColumns ?? {})
  // 인식된 보조 열은 확인 줄에서 해제했더라도 SHI 지표로 재해석하지 않는다.
  const auxiliaryIndices = new Set(headers.flatMap((_, index) =>
    AUXILIARY_ROLES.some((role) => auxiliaryResolved.columns[role] === index || AUXILIARY_HEADERS[role].some((alias) => normalizeColumnName(headers[index]) === normalizeColumnName(alias))) ? [index] : []))
  const customCandidates = headers.flatMap((header, index) => (
    !reserved.has(index) && !locationIndices.has(index) && !auxiliaryIndices.has(index) && numericOnlyColumn(dataRows, index) ? [header] : []
  ))

  const customMatches: { index: number; meta: LocalIndicatorMeta }[] = []
  for (const choice of options.customIndicators ?? []) {
    const index = headers.indexOf(choice.column)
    const label = (choice.displayName ?? choice.column).trim().slice(0, MAX_CUSTOM_NAME)
    if (index < 0 || reserved.has(index) || !customCandidates.includes(choice.column)
      || !DOMAINS.includes(choice.domain) || !DIRECTIONS.includes(choice.direction) || !label) {
      throw new DatasetImportError('invalid_custom_indicator', '추가하려는 열을 숫자 지표로 사용할 수 없습니다.', [choice.column])
    }
    if (customMatches.some((match) => match.index === index)) continue
    reserved.add(index)
    customMatches.push({
      index,
      meta: { key: `custom_${customMatches.length + 1}`, displayName: label, domain: choice.domain, direction: choice.direction, source: 'custom' },
    })
  }

  const columns = [...matches, ...customMatches]
  if (columns.length < MIN_INDICATORS) {
    throw new DatasetImportError(
      'no_indicators',
      emptyIndicators.length > 0
        ? '지표 열에 측정값이 하나도 없습니다. 양식의 지표 열에 포장별 측정값을 입력해 올려 주세요.'
        : '알아볼 수 있는 토양 지표 열이 없습니다. 지표 이름을 양식과 같게 쓰거나, 아래 숫자 열을 지표로 추가해 주세요.',
      emptyIndicators.length > 0 ? [] : missingPrimary,
    )
  }
  const indices = columns.map((column) => column.index)
  const indicatorMeta = columns.map((column) => column.meta)
  const used = new Set([landUseColumn, regionColumn, ...contextColumns, ...indices].filter((index) => index >= 0))
  const ignoredColumns = headers.filter((_, index) => !used.has(index) && !emptyColumnIndices.has(index))
  const reference = landUse === 'upland' ? uplandReference : paddyReference
  const ranges = new Map(reference.indicators.map((indicator) => [indicator.key, indicator]))
  const values: number[][] = []
  const regions: string[] = []
  const textures: (TextureRecord | null)[] = []
  const hasTextureContext = contextColumns.length > 0
  let excludedRows = 0
  const auxiliaryCrop: LocalAuxiliaryCategorical | null = auxiliaryResolved.columns.crop >= 0
    ? { kind: 'categorical', column: headers[auxiliaryResolved.columns.crop], values: [], blankRows: 0 } : null
  const auxiliaryCategorical = (role: AuxiliaryRole): LocalAuxiliaryCategorical | null => (
    auxiliaryResolved.columns[role] >= 0 ? { kind: 'categorical', column: headers[auxiliaryResolved.columns[role]], values: [], blankRows: 0 } : null
  )
  const auxiliaryNumeric = (role: 'yield' | 'certificationYear' | 'harvestYear' | 'inputAmount'): LocalAuxiliaryNumeric | null => (
    auxiliaryResolved.columns[role] >= 0
      ? { kind: 'numeric', column: headers[auxiliaryResolved.columns[role]], values: [], blankRows: 0, invalidRows: [] } : null
  )
  const auxiliaryYield = auxiliaryNumeric('yield')
  const auxiliaryYear = auxiliaryNumeric('certificationYear')
  const auxiliaryHarvest = auxiliaryNumeric('harvestYear')
  const auxiliaryUnit = auxiliaryCategorical('yieldUnit')
  const auxiliaryManagement: LocalAuxiliaryData['management'] = {
    organicMaterial: auxiliaryCategorical('organicMaterial') ?? undefined,
    inputAmount: auxiliaryNumeric('inputAmount') ?? undefined,
    tillage: auxiliaryCategorical('tillage') ?? undefined,
    cover: auxiliaryCategorical('cover') ?? undefined,
    rotation: auxiliaryCategorical('rotation') ?? undefined,
  }

  // 숫자가 아닌 칸은 처음 하나에서 멈추지 않고 모두 모아 '몇 행 어느 지표'로 알린다(파일을 한 번에 고치게).
  // 화면에는 위치(행·지표)만 보인다 — 파일의 칸 값을 그대로 화면에 옮기지 않는다(업로드 오류 안내 규칙).
  const invalidCells: string[] = []
  let belowDetection = false
  for (const [rowIndex, row] of dataRows.entries()) {
    indices.forEach((index, indicatorIndex) => {
      const raw = row[index] ?? ''
      if (parseNumber(raw) === undefined) {
        invalidCells.push(`${rowIndex + firstDataRowNumber}행 ${indicatorMeta[indicatorIndex].displayName}`)
        if (/^\s*[<>＜＞]/.test(raw)) belowDetection = true
      }
    })
  }
  if (invalidCells.length > 0) {
    throw new DatasetImportError(
      'invalid_numeric_value',
      belowDetection
        ? `숫자가 아닌 측정값이 ${invalidCells.length.toLocaleString('ko-KR')}칸 있습니다. '<0.01' 같은 검출한계 표기는 값을 정해 숫자로 바꾸거나 빈 칸으로 두세요(빈 칸인 행은 분석에서 빠집니다).`
        : `숫자가 아닌 측정값이 ${invalidCells.length.toLocaleString('ko-KR')}칸 있습니다. 10진수(예: 6.5)로 입력하고, 소수점은 쉼표가 아니라 점으로 써 주세요.`,
      invalidCells,
    )
  }

  for (const [rowIndex, row] of dataRows.entries()) {
    const numeric = indices.map((index) => parseNumber(row[index] ?? ''))
    const unsafeIndicators = numeric.flatMap((value, indicatorIndex) => (
      typeof value === 'number' && !isSafeMeasurementValue(value)
        ? [indicatorMeta[indicatorIndex].displayName]
        : []
    ))
    if (unsafeIndicators.length > 0) {
      throw new DatasetImportError(
        'value_out_of_range',
        `계산 안전 범위(절대값 ${MAX_ABS_MEASUREMENT_VALUE.toLocaleString('ko-KR')} 이하)를 벗어난 측정값이 있습니다.`,
        unsafeIndicators.map((name) => `${rowIndex + firstDataRowNumber}행 ${name}`),
      )
    }
    if (numeric.some((value, indicatorIndex) => value === null || (typeof value === 'number' && measurementStatus(value, indicatorMeta[indicatorIndex].key, ranges.get(indicatorMeta[indicatorIndex].key)) === 'impossible'))) {
      excludedRows += 1
      continue
    }
    const complete = numeric as number[]
    if (hasTextureContext) {
      const name = textureColumn >= 0 ? (row[textureColumn] ?? '').trim() : ''
      const grainText = grainColumns.map((column) => column >= 0 ? (row[column] ?? '').trim() : '')
      const grain = grainText.map((item) => item ? parseNumber(item) : null)
      const named = name ? normalizeTexture(name) : null
      const classified = grain.every((value) => typeof value === 'number')
        ? textureClass(grain[0]!, grain[1]!, grain[2]!) : null
      if (name && !named) throw new DatasetImportError('invalid_texture', `${rowIndex + firstDataRowNumber}행 토성 분류를 확인해 주세요.`)
      if (grainText.some(Boolean) && (!classified || grain.some((value) => value === undefined))) {
        throw new DatasetImportError('invalid_texture', `${rowIndex + firstDataRowNumber}행 입도는 모래·미사·점토 합계 100%로 입력해 주세요.`)
      }
      if (named && classified && named !== classified) throw new DatasetImportError('invalid_texture', `${rowIndex + firstDataRowNumber}행 토성 분류와 입도가 일치하지 않습니다.`)
      const texture = named ?? classified
      textures.push(texture ? { texture, clay: typeof grain[2] === 'number' ? grain[2] : null } : null)
    }
    values.push(complete)
    // 보조 열은 분석 행(완전사례)에만 같은 순서로 둔다. 빈칸·잘못된 값이 있어도 분석을 막지 않는다.
    if (auxiliaryCrop) {
      const value = auxiliaryCategory(row[auxiliaryResolved.columns.crop] ?? '')
      auxiliaryCrop.values.push(value)
      if (value === null) auxiliaryCrop.blankRows += 1
    }
    for (const [role, column] of [['yield', auxiliaryYield], ['certificationYear', auxiliaryYear], ['harvestYear', auxiliaryHarvest], ['inputAmount', auxiliaryManagement.inputAmount]] as const) {
      if (!column || column.kind !== 'numeric') continue
      const parsed = auxiliaryNumber(row[auxiliaryResolved.columns[role]] ?? '', role)
      const unitText = auxiliaryUnit ? row[auxiliaryResolved.columns.yieldUnit] ?? '' : null
      const value = role === 'yield' && typeof parsed === 'number'
        ? standardizeYield(parsed, unitText, column.column) ?? undefined : parsed
      column.values.push(value ?? null)
      if (value === null) column.blankRows += 1
      else if (value === undefined) column.invalidRows.push(rowIndex + firstDataRowNumber)
    }
    for (const column of [auxiliaryUnit, ...MANAGEMENT_ROLES.filter((role) => role !== 'inputAmount').map((role) => auxiliaryManagement[role])]) {
      if (!column || column.kind !== 'categorical') continue
      const index = headers.indexOf(column.column)
      const value = auxiliaryCategory(row[index] ?? '')
      column.values.push(value)
      if (value === null) column.blankRows += 1
    }
    const region = (regionColumn >= 0 ? row[regionColumn] : '')?.trim().slice(0, 40) || '전체'
    regions.push(region)
  }

  // 제외된 행도 위치만 경고하고, 관측 범위 밖 값은 그대로 사용한다.
  const valueWarnings = columns.flatMap(({ index, meta }) => {
    const impossible: number[] = []
    const outside: number[] = []
    const range = ranges.get(meta.key)
    for (const [rowIndex, row] of dataRows.entries()) {
      const value = parseNumber(row[index] ?? '')
      if (typeof value !== 'number') continue
      const line = rowIndex + firstDataRowNumber
      const status = measurementStatus(value, meta.key, range)
      if (status === 'impossible') impossible.push(line)
      else if (status === 'outside') outside.push(line)
    }
    return impossible.length || outside.length ? [{ name: meta.displayName, impossible, outside }] : []
  })

  if (values.length < MIN_COMPLETE_ROWS) {
    // 무엇이 모자란지 바로 고칠 수 있게: 지금 몇 행인지, 빈칸이 많은 지표와 그 지표를 빼면 몇 행이 되는지(10-13 UX 점검 P2).
    const parsedRows = dataRows.map((row) => indices.map((index) => parseNumber(row[index] ?? '')))
    const blanks = indicatorMeta
      .map((indicator, indicatorIndex) => ({
        name: indicator.displayName,
        blank: parsedRows.filter((row) => row[indicatorIndex] === null).length,
        withoutIt: parsedRows.filter((row) => row.every((value, other) => other === indicatorIndex || value !== null)).length,
      }))
      .filter((entry) => entry.blank > 0)
      .sort((a, b) => b.blank - a.blank)
    if (parsedRows.every((row) => row.every((value) => value === null))) {
      throw new DatasetImportError('too_few_complete_rows', '모든 지표 값이 결측입니다. 양식의 지표 열에 포장별 측정값을 입력해 올려 주세요.')
    }
    throw new DatasetImportError(
      'too_few_complete_rows',
      `완전사례(결측 없는 행)가 ${values.length.toLocaleString('ko-KR')}개(전체 ${dataRows.length.toLocaleString('ko-KR')}행)로, 분석에 필요한 ${MIN_COMPLETE_ROWS}행보다 적습니다.${blanks.length > 0 ? ' 결측이 많은 지표 열을 제외하거나 값을 보완해 주세요.' : ' 포장 행을 추가해 주세요.'}`,
      [...blanks.map((entry) => `${entry.name} 결측 ${entry.blank}행 · 이 열을 제외하면 완전사례 ${entry.withoutIt}행`),
        ...valueWarnings.flatMap((entry) => entry.impossible.map((line) => `${line}행 ${entry.name} 불가능한 값`))],
    )
  }
  const constantIndicators = indicatorMeta
    .filter((_, indicatorIndex) => new Set(values.map((row) => row[indicatorIndex])).size < 2)
    .map((indicator) => indicator.displayName)
  if (constantIndicators.length > 0) {
    throw new DatasetImportError(
      'constant_indicators',
      '모든 분석 행에서 값이 같은 지표가 있습니다. PCA와 관측 분포 기준 점수화를 위해 변이가 있는 자료가 필요합니다.',
      constantIndicators,
    )
  }
  const threshold = options.redundancyThreshold ?? DEFAULT_REDUNDANCY_THRESHOLD
  const redundancy = proposeRedundancy(values, indicatorMeta, threshold)
  const mdsExcluded = resolveExclusions(redundancy, options.mdsExcludedKeys ?? redundancy.suggested)
  const analysisCount = indicatorMeta.length - mdsExcluded.length
  if (values.length <= analysisCount) {
    throw new DatasetImportError(
      'too_few_complete_rows',
      `완전사례 수(${values.length})가 분석 지표 수(${analysisCount})보다 많아야 상관·PCA가 성립합니다.`,
    )
  }
  const exactDuplicateRows = countExactDuplicateRows(values)
  const unitWarnings = matches.flatMap(({ index, meta }) => indicatorUnitWarning(headers[index], meta, landUse))
  return {
    dataset: {
      fileName: options.fileName,
      landUse,
      totalRows: dataRows.length,
      completeRows: values.length,
      excludedRows,
      exactDuplicateRows,
      indicatorKeys: indicatorMeta.map((indicator) => indicator.key),
      indicators: indicatorMeta,
      mdsExcluded,
      values,
      regions,
      ...(hasTextureContext ? { textures } : {}),
      regionCount: new Set(regions).size,
      ignoredColumns,
    },
    preview: {
      missingPrimary, skippedLeadingRows, customCandidates, redundancy, regionColumn: regionColumn >= 0 ? headers[regionColumn] : null, unitRowSkipped, emptyIndicators, valueWarnings, unitWarnings,
      locationColumns: headers.filter((_, index) => locationIndices.has(index)),
      auxiliaryCandidates,
      auxiliaryColumns: Object.fromEntries(AUXILIARY_ROLES.map((role) => [role,
        auxiliaryResolved.columns[role] >= 0 ? headers[auxiliaryResolved.columns[role]] : null,
      ])) as Record<AuxiliaryRole, string | null>,
      auxiliaryAmbiguous: auxiliaryResolved.ambiguous,
    },
    auxiliary: auxiliaryCrop || auxiliaryYield || auxiliaryYear || auxiliaryHarvest || auxiliaryUnit || Object.values(auxiliaryManagement).some(Boolean)
      ? { rowCount: values.length, crop: auxiliaryCrop, yield: auxiliaryYield, certificationYear: auxiliaryYear, harvestYear: auxiliaryHarvest, yieldUnit: auxiliaryUnit, management: auxiliaryManagement }
      : null,
  }
}
