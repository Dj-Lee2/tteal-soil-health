import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { PropsWithChildren } from 'react'
import { ApiError, getObservedResearch, getPublicObservedResearch } from '../api/client'
import { normalizeObservedResearch } from '../observed/normalize'
import type { ObservedResearchSnapshot } from '../observed/types'

export type ObservedSource = 'api' | 'public' | 'none'

type ObservedResourceState =
  | { status: 'loading' }
  | { status: 'unavailable' }
  | { status: 'error'; error: Error }
  | { status: 'ready'; snapshot: ObservedResearchSnapshot }

interface ObservedResearchContextValue {
  resources: ObservedResourceState
  reload: () => Promise<void>
}

const ObservedResearchContext = createContext<ObservedResearchContextValue | null>(null)

export function ObservedResearchProvider({
  children,
  source = 'api',
  publicPath,
  apiPath,
}: PropsWithChildren<{ source?: ObservedSource; publicPath?: string; apiPath?: string }>) {
  const [resources, setResources] = useState<ObservedResourceState>({ status: 'loading' })
  const requestSequence = useRef(0)
  const activeRequest = useRef<AbortController | null>(null)

  const reload = useCallback(async () => {
    activeRequest.current?.abort()
    const controller = new AbortController()
    activeRequest.current = controller
    const requestId = ++requestSequence.current
    setResources({ status: 'loading' })
    if (source === 'none') {
      setResources({ status: 'unavailable' })
      activeRequest.current = null
      return
    }
    try {
      // 시스템별 스냅샷을 읽는다. api 엔드포인트가 없는 시스템(논)은 어느 모드든 공개 아티팩트를 읽는다.
      const usePublic = source === 'public' || !apiPath
      const payload = usePublic
        ? await getPublicObservedResearch(controller.signal, publicPath)
        : await getObservedResearch(controller.signal, apiPath)
      if (requestId !== requestSequence.current) return
      setResources({ status: 'ready', snapshot: normalizeObservedResearch(payload) })
    } catch (error) {
      if (requestId !== requestSequence.current) return
      if (error instanceof ApiError && error.status === 404) {
        setResources({ status: 'unavailable' })
        return
      }
      setResources({
        status: 'error',
        error: error instanceof Error ? error : new Error('관측 연구 집계를 불러올 수 없습니다.'),
      })
    } finally {
      if (activeRequest.current === controller) activeRequest.current = null
    }
  }, [source, publicPath, apiPath])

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
  return <ObservedResearchContext.Provider value={value}>{children}</ObservedResearchContext.Provider>
}

export function useObservedResearch(): ObservedResearchContextValue {
  const value = useContext(ObservedResearchContext)
  if (!value) throw new Error('useObservedResearch must be used inside ObservedResearchProvider')
  return value
}

export function useObservedSnapshot(): ObservedResearchSnapshot {
  const { resources } = useObservedResearch()
  if (resources.status !== 'ready') {
    throw new Error('Observed research snapshot is not ready.')
  }
  return resources.snapshot
}
