// 프로젝트 기준안(F12): 저장한 평가체계 중 하나를 "왜 이 체계로 정했는지" 근거와 함께 프로젝트 기준안으로 표시한다.
// 평가체계 목록(shi.frameworks.*)과 따로 저장해, 기존 저장본·검증 규칙을 바꾸지 않는다. 브라우저 로컬 기록이며
// 서버로 보내지 않는다. 프로젝트 기준안이 가리키는 체계가 지워지거나 자료가 달라지면 프로젝트 기준안도 무효로 본다.

export interface AdoptedFramework {
  schemaVersion: 'shi-adoption-v1'
  frameworkId: string
  /** 기준안 지정 당시 체계 이름(이름을 바꿔도 기록은 남는다) */
  frameworkName: string
  /** 기준안 지정 당시 자료 지문 — 다른 자료로 바뀌면 프로젝트 기준안을 보이지 않는다 */
  sourceSha256: string
  reason: string
  adoptedAt: string
}

export const ADOPTION_REASON_MAX = 500

export function adoptionKey(system: string): string {
  return system === 'upland' ? 'shi.adopted.v1' : `shi.adopted.${system}.v1`
}

export function isAdoptedFramework(value: unknown): value is AdoptedFramework {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return record.schemaVersion === 'shi-adoption-v1'
    && typeof record.frameworkId === 'string' && record.frameworkId.length > 0
    && typeof record.frameworkName === 'string'
    && typeof record.sourceSha256 === 'string' && record.sourceSha256.length > 0
    && typeof record.reason === 'string' && record.reason.trim().length > 0
    && record.reason.length <= ADOPTION_REASON_MAX
    && typeof record.adoptedAt === 'string' && !Number.isNaN(Date.parse(record.adoptedAt))
}

/** 저장소를 읽을 수 없거나 형식이 다르면 null(원본은 지우지 않는다). */
export function readAdoption(key: string): AdoptedFramework | null {
  try {
    const raw = globalThis.localStorage?.getItem(key)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    return isAdoptedFramework(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function persistAdoption(key: string, adoption: AdoptedFramework | null): void {
  const storage = globalThis.localStorage
  if (!storage) throw new Error('브라우저 저장소를 사용할 수 없습니다.')
  if (adoption === null) {
    storage.removeItem(key)
    return
  }
  if (!isAdoptedFramework(adoption)) throw new Error('프로젝트 기준안 기록이 올바르지 않습니다.')
  const encoded = JSON.stringify(adoption)
  storage.setItem(key, encoded)
  if (storage.getItem(key) !== encoded) throw new Error('프로젝트 기준안 기록을 확인할 수 없습니다.')
}

export function makeAdoption(
  framework: { id: string; name: string },
  sourceSha256: string,
  reason: string,
  now: Date = new Date(),
): AdoptedFramework {
  return {
    schemaVersion: 'shi-adoption-v1',
    frameworkId: framework.id,
    frameworkName: framework.name,
    sourceSha256,
    reason: reason.trim().slice(0, ADOPTION_REASON_MAX),
    adoptedAt: now.toISOString(),
  }
}

/** 프로젝트 기준안이 지금 목록의 체계를 가리키고 같은 자료일 때만 유효. */
export function activeAdoption(
  adoption: AdoptedFramework | null,
  frameworks: { id: string }[],
  sourceSha256: string | undefined,
): AdoptedFramework | null {
  if (!adoption || !sourceSha256 || adoption.sourceSha256 !== sourceSha256) return null
  return frameworks.some((fw) => fw.id === adoption.frameworkId) ? adoption : null
}
