import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { PropsWithChildren } from 'react'
import { ApiError, getObservedEvaluation, getPublicEvaluation } from '../api/client'
import { normalizeObservedEvaluation } from '../observed/evaluation-normalize'
import type { ObservedEvaluationFramework } from '../observed/evaluation-types'

export type EvaluationSource = 'api' | 'public'

export type ObservedEvaluationState =
  | { status: 'loading' }
  | { status: 'unavailable' }
  | { status: 'error'; error: Error }
  | { status: 'ready'; framework: ObservedEvaluationFramework }

interface ObservedEvaluationContextValue {
  resources: ObservedEvaluationState
  reload: () => Promise<void>
}

const ObservedEvaluationContext = createContext<ObservedEvaluationContextValue | null>(null)

export function ObservedEvaluationProvider({
  children,
  source = 'api',
}: PropsWithChildren<{ source?: EvaluationSource }>) {
  const [resources, setResources] = useState<ObservedEvaluationState>({ status: 'loading' })
  const requestSequence = useRef(0)
  const activeRequest = useRef<AbortController | null>(null)

  const reload = useCallback(async () => {
    activeRequest.current?.abort()
    const controller = new AbortController()
    activeRequest.current = controller
    const requestId = ++requestSequence.current
    setResources({ status: 'loading' })
    try {
      const fetcher = source === 'public' ? getPublicEvaluation : getObservedEvaluation
      const payload = await fetcher(controller.signal)
      if (requestId !== requestSequence.current) return
      setResources({ status: 'ready', framework: normalizeObservedEvaluation(payload) })
    } catch (error) {
      if (requestId !== requestSequence.current) return
      if (error instanceof ApiError && error.status === 404) {
        setResources({ status: 'unavailable' })
        return
      }
      setResources({
        status: 'error',
        error: error instanceof Error ? error : new Error('평가 설계 framework를 불러올 수 없습니다.'),
      })
    } finally {
      if (activeRequest.current === controller) activeRequest.current = null
    }
  }, [source])

  useEffect(() => {
    const timer = window.setTimeout(() => void reload(), 0)
    return () => {
      window.clearTimeout(timer)
      requestSequence.current += 1
      activeRequest.current?.abort()
      activeRequest.current = null
    }
  }, [reload])

  const value = useMemo(() => ({ resources, reload }), [resources, reload])
  return <ObservedEvaluationContext.Provider value={value}>{children}</ObservedEvaluationContext.Provider>
}

export function useObservedEvaluation(): ObservedEvaluationContextValue {
  const value = useContext(ObservedEvaluationContext)
  if (!value) throw new Error('useObservedEvaluation must be used inside ObservedEvaluationProvider')
  return value
}
