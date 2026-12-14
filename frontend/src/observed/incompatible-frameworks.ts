import { isCompatibleFramework, isSavedFramework } from './shi-frameworks'
import type { ShiFields } from './shi-recompute'
import { isRecord } from './framework-storage-validation'

export interface IncompatibleFramework {
  index: number
  name: string
  savedAt: string
  json: string
}

function readList(key: string): unknown[] {
  const parsed: unknown = JSON.parse(globalThis.localStorage.getItem(key) ?? '[]')
  if (!Array.isArray(parsed)) throw new Error('저장 평가체계 목록 형식이 올바르지 않습니다.')
  return parsed
}

export function listIncompatibleFrameworks(key: string, data: ShiFields): IncompatibleFramework[] {
  const list = readList(key)
  return list.flatMap((entry, index) => {
    if (isSavedFramework(entry) && isCompatibleFramework(entry, data)) return []
    const name = isRecord(entry) && typeof entry.name === 'string' && entry.name.trim() ? entry.name : `이름 없는 평가체계 ${index + 1}`
    const date = isRecord(entry) && typeof entry.savedAt === 'string' ? Date.parse(entry.savedAt) : NaN
    const idDate = isRecord(entry) && typeof entry.id === 'string' && /^fw-[0-9a-z]+$/.test(entry.id)
      ? parseInt(entry.id.slice(3), 36) : NaN
    const stamp = Number.isFinite(date) ? date : idDate
    const savedAt = Number.isFinite(stamp) && stamp >= Date.UTC(2020, 0, 1) && stamp < Date.UTC(2100, 0, 1)
      ? new Date(stamp).toLocaleString('ko-KR') : '저장 시각 확인 불가'
    return [{ index, name, savedAt, json: JSON.stringify(entry, null, 2) }]
  })
}

export function removeIncompatibleFramework(key: string, data: ShiFields, index: number, expectedJson?: string): void {
  const list = readList(key)
  if (!Number.isInteger(index) || index < 0 || index >= list.length
    || (expectedJson !== undefined && JSON.stringify(list[index], null, 2) !== expectedJson)
    || (isSavedFramework(list[index]) && isCompatibleFramework(list[index], data))) {
    throw new Error('분리된 평가체계가 변경되었습니다. 목록을 다시 확인해 주세요.')
  }
  const encoded = JSON.stringify(list.filter((_, i) => i !== index))
  globalThis.localStorage.setItem(key, encoded)
  if (globalThis.localStorage.getItem(key) !== encoded) throw new Error('삭제 내용을 확인할 수 없습니다.')
}
