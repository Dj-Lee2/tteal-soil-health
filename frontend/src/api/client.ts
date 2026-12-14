const API_PATHS = {
  runtime: '/health/live',
  observedResearch: '/api/v1/research/observed-upland',
  observedEvaluation: '/api/v1/research/observed-upland/evaluation-framework',
} as const

export class ApiError extends Error {
  readonly status: number
  readonly details?: unknown
  readonly retryAfter?: number

  constructor(message: string, status: number, details?: unknown, retryAfter?: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.details = details
    this.retryAfter = retryAfter
  }
}

function detailMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== 'object') return fallback
  const detail = (payload as Record<string, unknown>).detail
  if (typeof detail === 'string' && detail.trim()) return detail
  if (Array.isArray(detail)) {
    const messages = detail
      .map((item) => {
        if (!item || typeof item !== 'object') return undefined
        const message = (item as Record<string, unknown>).msg
        return typeof message === 'string' ? message : undefined
      })
      .filter((message): message is string => Boolean(message))
    if (messages.length > 0) return messages.join(' ')
  }
  const message = (payload as Record<string, unknown>).message
  if (typeof message === 'string' && message.trim()) return message
  const nestedError = (payload as Record<string, unknown>).error
  if (nestedError && typeof nestedError === 'object') {
    const nestedMessage = (nestedError as Record<string, unknown>).message
    if (typeof nestedMessage === 'string' && nestedMessage.trim()) return nestedMessage
  }
  return fallback
}

function statusMessage(status: number): string {
  if (status === 404) return '자료를 찾을 수 없습니다. (HTTP 404)'
  if (status === 429) return '요청이 너무 많습니다. 잠시 뒤 다시 시도해 주세요. (HTTP 429)'
  if (status >= 500) return `서버가 잠시 응답하지 않습니다. (HTTP ${status})`
  return `요청이 실패했습니다. (HTTP ${status})`
}

async function requestJson(path: string, init?: RequestInit, timeoutMs = 45_000): Promise<unknown> {
  let response: Response
  let rawBody: string
  const controller = new AbortController()
  let timedOut = false
  const externalSignal = init?.signal
  const forwardAbort = () => controller.abort(externalSignal?.reason)
  if (externalSignal?.aborted) forwardAbort()
  else externalSignal?.addEventListener('abort', forwardAbort, { once: true })
  const timeout = window.setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  try {
    response = await fetch(path, { ...init, signal: controller.signal })
    rawBody = await response.text()
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      if (!timedOut && externalSignal?.aborted) throw error
      throw new ApiError('요청 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.', 408)
    }
    throw new ApiError('계산 서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.', 0, error)
  } finally {
    window.clearTimeout(timeout)
    externalSignal?.removeEventListener('abort', forwardAbort)
  }

  const contentType = response.headers.get('content-type') ?? ''
  let payload: unknown
  if (contentType.includes('application/json')) {
    try {
      payload = rawBody ? JSON.parse(rawBody) : undefined
    } catch (error) {
      throw new ApiError('API가 해석할 수 없는 JSON을 반환했습니다.', response.status, error)
    }
  } else {
    payload = rawBody ? { detail: rawBody } : undefined
  }

  if (!response.ok) {
    // JSON이 아닌 오류 본문(프록시 HTML·평문)은 화면에 그대로 내지 않는다 — 원문은 details에만 남긴다.
    const fallback = statusMessage(response.status)
    throw new ApiError(
      contentType.includes('application/json') ? detailMessage(payload, fallback) : fallback,
      response.status,
      payload,
      response.status === 503 ? Math.max(0, Number(response.headers.get('Retry-After') ?? 10)) : undefined,
    )
  }
  return payload
}

export function getRuntimeStatus(signal?: AbortSignal): Promise<unknown> {
  return requestJson(
    API_PATHS.runtime,
    {
      cache: 'no-store',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      signal,
    },
    10_000,
  )
}

export function getObservedResearch(
  signal?: AbortSignal,
  path: string = API_PATHS.observedResearch,
): Promise<unknown> {
  return requestJson(path, {
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
    signal,
  })
}

export function getObservedEvaluation(signal?: AbortSignal): Promise<unknown> {
  return requestJson(API_PATHS.observedEvaluation, {
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
    signal,
  })
}

const PUBLIC_EVALUATION_PATH = '/model-design-framework-v0.1.json'
const PUBLIC_OBSERVED_PATH = '/observed-snapshot-public-v0.1.json'
const PUBLIC_EVIDENCE_PATH = '/evidence-library-v0.1.json'
const PUBLIC_SHI_FIELDS_PATH = '/shi-fields-v0.1.json'
const PUBLIC_DISTRIBUTION_PATH = '/distribution-fields-v0.1.json'

export function getPublicEvaluation(signal?: AbortSignal): Promise<unknown> {
  return requestJson(PUBLIC_EVALUATION_PATH, {
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
    signal,
  })
}

export function getPublicObservedResearch(
  signal?: AbortSignal,
  path: string = PUBLIC_OBSERVED_PATH,
): Promise<unknown> {
  return requestJson(path, {
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
    signal,
  })
}

export function getPublicEvidenceLibrary(signal?: AbortSignal): Promise<unknown> {
  return requestJson(PUBLIC_EVIDENCE_PATH, {
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
    signal,
  })
}

export function getPublicShiFields(signal?: AbortSignal, path: string = PUBLIC_SHI_FIELDS_PATH): Promise<unknown> {
  return requestJson(path, {
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
    signal,
  })
}

export function getPublicDistributionFields(signal?: AbortSignal, path: string = PUBLIC_DISTRIBUTION_PATH): Promise<unknown> {
  return requestJson(path, {
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
    signal,
  })
}

export interface QaAnswer {
  answer: string
  model: string
}

export async function askLiteratureQa(question: string, signal?: AbortSignal): Promise<QaAnswer> {
  const payload = await requestJson('/api/v1/qa', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ question }),
    signal,
  })
  const record = payload as Record<string, unknown>
  if (typeof record.answer !== 'string' || typeof record.model !== 'string') {
    throw new Error('답변 응답 형식이 올바르지 않습니다.')
  }
  return { answer: record.answer, model: record.model }
}

export interface MdsStability {
  iterations: number
  completed: number
  clusterCount: number
  largestCluster: number
  selectionFrequency: number[]
  selectionCiLow: number[]
  selectionCiHigh: number[]
  jaccardMedian: number
  jaccardP05: number
  retainedMedian: number
  warnings: string[]
}

// The server keeps computing after the browser disconnects. Keep its slot reserved until
// the response arrives; an aborted queued request never reaches the server.
let stabilityQueue: Promise<void> = Promise.resolve()

function abortedStability(): DOMException {
  return new DOMException('선발 안정성 계산 취소', 'AbortError')
}

async function waitForStabilityRetry(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw abortedStability()
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => { signal?.removeEventListener('abort', abort); resolve() }, ms)
    const abort = () => { window.clearTimeout(timer); reject(abortedStability()) }
    signal?.addEventListener('abort', abort, { once: true })
  })
}

/** 서버 계산 — 시군을 통째로 뽑는 재표집은 반복이 많아야 의미가 있어 브라우저에서 돌리지 않는다. */
export async function computeMdsStability(
  columns: number[][],
  clusterIndex: number[],
  options: {
    corr: string
    retention: string
    manualComponents: number
    selection: string
    loadingThreshold: number
    redundancyR: number
    cumulativeTarget?: number
    rotation?: string
    /** 브라우저가 구한 병렬분석 임계값 — 서버가 같은 기준으로 성분 수를 정하게 넘긴다. */
    parallelThresholds?: number[] | null
    iterations?: number
  },
  signal?: AbortSignal,
): Promise<MdsStability> {
  const run = async (): Promise<MdsStability> => {
    if (signal?.aborted) throw abortedStability()
    let payload: unknown
    const retryStarted = Date.now()
    for (let attempt = 0; ; attempt += 1) {
      if (signal?.aborted) throw abortedStability()
      try {
        // Do not abort a sent request: the backend still occupies its semaphore slot.
        payload = await requestJson('/api/v1/compute/mds', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            columns,
            cluster_index: clusterIndex,
            corr: options.corr,
            retention: options.retention,
            manual_components: options.retention === 'manual' ? options.manualComponents : null,
            selection: options.selection,
            loading_threshold: options.loadingThreshold,
            redundancy_r: options.redundancyR,
            ...(options.cumulativeTarget !== undefined ? { cumulative_target: options.cumulativeTarget } : {}),
            ...(options.rotation ? { rotation: options.rotation } : {}),
            ...(options.retention === 'parallel' && options.parallelThresholds ? { parallel_thresholds: options.parallelThresholds } : {}),
            stability: true,
            iterations: options.iterations ?? 1000,
          }),
        }, 120_000)
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 503 || attempt >= 12 || signal?.aborted) throw error
        const seconds = Number.isFinite(error.retryAfter) ? error.retryAfter! : 3
        const delay = Math.max(0, Math.min(30, seconds)) * 1000 + Math.random() * 1000
        const remaining = 60_000 - (Date.now() - retryStarted)
        if (remaining <= 0) throw error
        await waitForStabilityRetry(Math.min(delay, remaining), signal)
        continue
      }
      if (signal?.aborted) throw abortedStability()
      break
    }
    const record = (payload as Record<string, unknown>).stability as Record<string, unknown> | undefined
    if (!record || !Array.isArray(record.selection_frequency)) {
      throw new Error('안정성 응답 형식이 올바르지 않습니다.')
    }
    return {
      iterations: Number(record.iterations),
      completed: Number(record.completed),
      clusterCount: Number(record.cluster_count),
      largestCluster: Number(record.largest_cluster),
      selectionFrequency: (record.selection_frequency as number[]).map(Number),
      selectionCiLow: (record.selection_ci_low as number[]).map(Number),
      selectionCiHigh: (record.selection_ci_high as number[]).map(Number),
      jaccardMedian: Number(record.jaccard_median),
      jaccardP05: Number(record.jaccard_p05),
      retainedMedian: Number(record.retained_median),
      warnings: Array.isArray(record.warnings) ? (record.warnings as string[]) : [],
    }
  }
  const pending = stabilityQueue.then(run)
  stabilityQueue = pending.then(() => undefined, () => undefined)
  return pending
}
