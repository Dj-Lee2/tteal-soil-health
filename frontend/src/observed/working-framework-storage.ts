import type { AppliedMdsSelection } from './mds-selection'
import { hasConsistentPcaWeighting, isAppliedMdsSelection, isVersionedShiSettings } from './shi-frameworks'
import { frameworkBinding, isRecord, matchesFrameworkBinding, type FrameworkBinding } from './framework-storage-validation'
import type { ShiFields, ShiSettings } from './shi-recompute'

export interface WorkingEnvelope {
  schemaVersion: 'working-framework-v2'
  calculationVersion: 'selected-set-weighting-v2'
  binding: FrameworkBinding
  settings: ShiSettings
  appliedMds: AppliedMdsSelection | null
  /** Rejected earlier records, never consumed by computation. Same storage key. */
  quarantined?: string[]
}

export function decodeWorkingEnvelope(value: unknown, data: ShiFields): WorkingEnvelope | null {
  if (!isRecord(value) || value.schemaVersion !== 'working-framework-v2'
    || value.calculationVersion !== 'selected-set-weighting-v2'
    || !matchesFrameworkBinding(value.binding, data)
    || !isVersionedShiSettings(value.settings, true)
    || value.settings.included.length !== data.indicators.length
    || !isAppliedMdsSelection(value.appliedMds)
    || !hasConsistentPcaWeighting(value.settings, value.appliedMds)
    || (value.appliedMds && value.appliedMds.provenance.sourceSha256 !== data.sourceSha256)
    || (value.quarantined !== undefined && (!Array.isArray(value.quarantined)
      || !value.quarantined.every((entry) => typeof entry === 'string')))) return null
  return value as unknown as WorkingEnvelope
}

export function restoreWorkingEnvelope(data: ShiFields, key: string): { saved: WorkingEnvelope | null; notice: string | null } {
  try {
    const raw = globalThis.localStorage.getItem(key)
    if (!raw) return { saved: null, notice: null }
    let parsed: unknown
    try { parsed = JSON.parse(raw) } catch { parsed = null }
    const saved = decodeWorkingEnvelope(parsed, data)
    return { saved, notice: saved ? null : '자료·기준·지표 순서를 확인할 수 없는 이전 작업은 분리하고 기본 설정으로 시작했습니다.' }
  } catch {
    return { saved: null, notice: '이전 작업을 불러오지 못했습니다. 브라우저 저장소 설정을 확인해 주세요.' }
  }
}

export function persistWorkingEnvelope(data: ShiFields, settings: ShiSettings, appliedMds: AppliedMdsSelection | null, key: string): void {
  const next: WorkingEnvelope = {
    schemaVersion: 'working-framework-v2', calculationVersion: 'selected-set-weighting-v2',
    binding: frameworkBinding(data), settings, appliedMds,
  }
  if (!decodeWorkingEnvelope(next, data)) throw new Error('작업 설정을 저장할 수 없습니다.')
  const storage = globalThis.localStorage
  const raw = storage.getItem(key) // Failed read must never authorize overwriting earlier work.
  if (raw) {
    let parsed: unknown
    try { parsed = JSON.parse(raw) } catch { parsed = null }
    const retained = isRecord(parsed) && Array.isArray(parsed.quarantined)
      && parsed.quarantined.every((entry) => typeof entry === 'string') ? parsed.quarantined as string[] : []
    next.quarantined = [...retained]
    if (!decodeWorkingEnvelope(parsed, data)) {
      // Flatten only our own valid retention array; unbound legacy and malformed JSON
      // are preserved byte-for-byte. Repeated source changes do not nest archives.
      const rejected = retained.length && isRecord(parsed)
        ? JSON.stringify(Object.fromEntries(Object.entries(parsed).filter(([field]) => field !== 'quarantined')))
        : raw
      if (!next.quarantined.includes(rejected)) next.quarantined.push(rejected)
    }
    if (!next.quarantined.length) delete next.quarantined
  }
  const encoded = JSON.stringify(next)
  storage.setItem(key, encoded)
  if (storage.getItem(key) !== encoded) throw new Error('작업 저장 내용을 확인할 수 없습니다.')
}
