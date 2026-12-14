/** 업로드 파일의 자동 인식 외부 준거·관리 이력. 값은 이 탭 메모리에만 보관한다. */
export type ManagementRole = 'organicMaterial' | 'inputAmount' | 'tillage' | 'cover' | 'rotation'
export const MANAGEMENT_ROLES: readonly ManagementRole[] = ['organicMaterial', 'inputAmount', 'tillage', 'cover', 'rotation']
export type AuxiliaryRole = 'crop' | 'yield' | 'yieldUnit' | 'certificationYear' | 'harvestYear' | ManagementRole
export const AUXILIARY_ROLES: readonly AuxiliaryRole[] = ['crop', 'yield', 'yieldUnit', 'certificationYear', 'harvestYear', ...MANAGEMENT_ROLES]
export const AUXILIARY_HEADERS: Record<AuxiliaryRole, readonly string[]> = {
  crop: ['작물', '품목', '작물명', '품목명', 'crop'],
  yield: ['생산량', '수량', '수확량', 'yield'],
  yieldUnit: ['생산량 단위', '생산량단위', '수량 단위', '수확량 단위', 'yield unit', 'yield_unit'],
  certificationYear: ['최초 인증연도', '최초인증연도', '인증연도', 'certification_year', 'certification year'],
  harvestYear: ['수확연도', '조사연도', '수확 연도', '조사 연도', 'harvest year', 'survey year'],
  organicMaterial: ['유기물 자재', '유기물자재', '유기물 투입자재', '유기자재'],
  inputAmount: ['투입량', '유기물 투입량', '유기물자재 투입량', '자재 투입량'],
  tillage: ['경운', '경운 방식', '경운방법'],
  cover: ['피복', '피복 여부', '피복작물'],
  rotation: ['윤작', '윤작 여부', '윤작작물'],
}
/** 키가 없으면 열 이름으로 자동 인식; null이면 이 인식된 열만 해제. 다른 열을 직접 고르는 UI는 없다. */
export type AuxiliaryColumnSelection = Partial<Record<AuxiliaryRole, string | null>>
export interface LocalAuxiliaryCategorical {
  kind: 'categorical'
  column: string
  values: (string | null)[]
  blankRows: number
}
export interface LocalAuxiliaryNumeric {
  kind: 'numeric'
  column: string
  values: (number | null)[]
  blankRows: number
  invalidRows: number[]
}
export interface LocalAuxiliaryData {
  rowCount: number
  crop: LocalAuxiliaryCategorical | null
  yield: LocalAuxiliaryNumeric | null
  yieldUnit: LocalAuxiliaryCategorical | null
  certificationYear: LocalAuxiliaryNumeric | null
  harvestYear: LocalAuxiliaryNumeric | null
  management: Partial<Record<ManagementRole, LocalAuxiliaryCategorical | LocalAuxiliaryNumeric>>
}
export interface LocalAuxiliaryEntry extends LocalAuxiliaryData {
  datasetId: string
  contentSha256: string
}
export function yieldUnit(raw: string): 'kg/ha' | 'kg/10a' | null {
  const unit = raw.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
  if (/^(kg\/ha|kgha|kg\/헥타르)$/.test(unit)) return 'kg/ha'
  if (/^(kg\/10a|kg10a|kg\/10아르)$/.test(unit)) return 'kg/10a'
  return null
}
/** 미확인 단위는 임의 환산하지 않는다. 무표기는 일관된 원단위라는 가정하에 작물 안 순위만 사용한다. */
export function standardizeYield(value: number, rawUnit: string | null, header: string): number | null {
  const declared = rawUnit === null ? '' : rawUnit
  const suffix = header.match(/\((kg\s*\/\s*(?:ha|10a))\)/i)?.[1] ?? ''
  const unit = yieldUnit(declared || suffix)
  if (declared && !unit) return null
  return unit === 'kg/ha' ? value / 10 : value
}

const registry = new Map<string, Readonly<LocalAuxiliaryEntry>>()
function frozenColumn<T extends LocalAuxiliaryCategorical | LocalAuxiliaryNumeric>(column: T | null | undefined): T | null {
  if (!column) return null
  const copy = { ...column, values: Object.freeze([...column.values]) } as T
  if (copy.kind === 'numeric') (copy as LocalAuxiliaryNumeric).invalidRows = Object.freeze([...(column as LocalAuxiliaryNumeric).invalidRows]) as number[]
  return Object.freeze(copy)
}
export function registerLocalAuxiliary(datasetId: string, data: LocalAuxiliaryData | null, dataset: { completeRows: number; contentSha256: string }): boolean {
  registry.delete(datasetId)
  if (!data) return false
  const columns = [data.crop, data.yield, data.yieldUnit, data.certificationYear, data.harvestYear, ...Object.values(data.management)].filter((c) => c != null)
  if (!columns.length) return false
  if (data.rowCount !== dataset.completeRows || columns.some((column) => column.values.length !== dataset.completeRows)) throw new Error('보조 열의 행 수가 분석 행 수와 다릅니다.')
  const management = Object.fromEntries(MANAGEMENT_ROLES.filter((role) => data.management[role]).map((role) => [role, frozenColumn(data.management[role])])) as LocalAuxiliaryData['management']
  registry.set(datasetId, Object.freeze({
    datasetId, contentSha256: dataset.contentSha256, rowCount: data.rowCount,
    crop: frozenColumn(data.crop), yield: frozenColumn(data.yield), yieldUnit: frozenColumn(data.yieldUnit),
    certificationYear: frozenColumn(data.certificationYear), harvestYear: frozenColumn(data.harvestYear),
    management: Object.freeze(management),
  }))
  return true
}
/** 이 탭 메모리 전용. 새로고침·다른 탭·제공 자료에서는 null. */
export function getLocalAuxiliary(datasetId: string): Readonly<LocalAuxiliaryEntry> | null { return registry.get(datasetId) ?? null }
export function clearLocalAuxiliary(datasetId: string): void { registry.delete(datasetId) }
export function clearAllLocalAuxiliary(): void { registry.clear() }
