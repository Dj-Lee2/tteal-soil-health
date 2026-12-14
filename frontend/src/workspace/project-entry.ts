const LAST_STAGE_STORAGE_PREFIX = 'soil.project.last-stage.'

const PROJECT_STAGE_REMAINDERS = new Set([
  'overview',
  'data',
  'distribution',
  'indicators',
  'scoring',
  'integration',
  'validation',
  'assessment',
  'flow',
  'diagnosis',
  'methods',
  'evidence',
  'regions',
])

interface StageOptions {
  hasRegions: boolean
}

function normalizePath(path: string): string {
  return path.replace(/\/+$/, '')
}

export function lastProjectStageKey(projectId: string): string {
  return `${LAST_STAGE_STORAGE_PREFIX}${projectId}`
}

export function isProjectStageRemainder(remainder: string, { hasRegions }: StageOptions): boolean {
  if (remainder === 'regions' && !hasRegions) return false
  return PROJECT_STAGE_REMAINDERS.has(remainder)
}

export function rememberProjectStagePath(
  projectId: string,
  base: string,
  pathname: string,
  options: StageOptions,
): void {
  const normalizedBase = normalizePath(base)
  const normalizedPath = normalizePath(pathname)
  if (!normalizedPath.startsWith(`${normalizedBase}/`)) return
  const remainder = normalizedPath.slice(normalizedBase.length + 1)
  if (remainder.includes('/') || !isProjectStageRemainder(remainder, options)) return
  // 노드 흐름은 보기 방식이다. 마지막 단계 기록을 덮어쓰면 '단계별'이 개요로 되돌아간다.
  if (remainder === 'flow') return
  try {
    window.localStorage.setItem(lastProjectStageKey(projectId), `${normalizedBase}/${remainder}`)
  } catch {
    /* optional convenience only */
  }
}

export function preferredProjectEntryPath(projectId: string, base: string, options: StageOptions): string {
  const normalizedBase = normalizePath(base)
  // 처음 여는 프로젝트는 개요(설명 + 절차)부터, 다시 열면 마지막에 보던 화면.
  const fallback = `${normalizedBase}/overview`
  try {
    const stored = window.localStorage.getItem(lastProjectStageKey(projectId))
    if (!stored) return fallback
    const normalizedStored = normalizePath(stored)
    if (!normalizedStored.startsWith(`${normalizedBase}/`)) return fallback
    const remainder = normalizedStored.slice(normalizedBase.length + 1)
    if (remainder.includes('/') || !isProjectStageRemainder(remainder, options)) return fallback
    return `${normalizedBase}/${remainder}`
  } catch {
    return fallback
  }
}

const STAGE_LABELS: Record<string, string> = {
  overview: '개요',
  data: '0 자료 확인',
  distribution: '1 분포·전처리',
  indicators: '2 대표지표 선발',
  scoring: '3 점수화',
  integration: '4 가중·통합',
  validation: '5 검증·저장',
  diagnosis: '내 포장 진단',
  methods: '계산 방법',
  evidence: '문헌 근거·Q&A',
  regions: '권역 자료',
}

/** 프로젝트 목록에 '이어서 열 곳'으로 보여줄 마지막 화면 이름. 기록이 없으면 개요. */
export function lastProjectStageLabel(projectId: string): string {
  try {
    const stored = window.localStorage.getItem(lastProjectStageKey(projectId))
    const remainder = stored ? normalizePath(stored).split('/').pop() ?? '' : ''
    return STAGE_LABELS[remainder] ?? STAGE_LABELS.overview
  } catch {
    return STAGE_LABELS.overview
  }
}
