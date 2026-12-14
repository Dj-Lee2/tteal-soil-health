import { BUILTIN_FRAMEWORKS, FRAMEWORK_STATUS_LABEL, type FrameworkId } from './preset-registry'

export type DiagnosisChoice = FrameworkId | 'working' | `saved:${string}`
export interface DiagnosisOption { id: DiagnosisChoice; label: string }

type Adoption = { frameworkId: string } | null
type Framework = { id: string; name: string }
const CANDIDATES: FrameworkId[] = ['nias-v1', 'nias-absolute', 'cash-v2']

export function diagnosisDefault(base: string, adoption: Adoption, frameworks: readonly Framework[]): DiagnosisChoice {
  if (!base.startsWith('/projects/project-')) return 'nias-v1'
  const confirmed = frameworks.find((item) => item.id === adoption?.frameworkId)
  return confirmed ? `saved:${confirmed.id}` : 'working'
}

export function diagnosisChoices(base: string, adoption: Adoption, frameworks: readonly Framework[], availableCandidates: readonly FrameworkId[]): DiagnosisOption[] {
  const candidates = CANDIDATES.filter((id) => availableCandidates.includes(id))
  if (!base.startsWith('/projects/project-')) {
    return candidates.length ? [...candidates, 'current' as const].map((id) => ({
      id, label: `${BUILTIN_FRAMEWORKS[id].name} · ${id === 'current' ? FRAMEWORK_STATUS_LABEL[BUILTIN_FRAMEWORKS[id].status] : '후보'}`,
    })) : []
  }
  const confirmed = frameworks.find((item) => item.id === adoption?.frameworkId)
  if (!confirmed && candidates.length === 0) return []
  return [
    ...(confirmed ? [{ id: `saved:${confirmed.id}` as const, label: `프로젝트 기준안 · ${confirmed.name}` }] : []),
    { id: 'working', label: '작업 중 평가체계' } as const,
    ...candidates.map((id) => ({ id, label: `${BUILTIN_FRAMEWORKS[id].name} · 후보` })),
  ]
}
