import { useEffect, useState } from 'react'
import { parallelAnalysisThresholds, peekParallelThresholds, primeParallelThresholds } from './mds-analysis'

// 병렬분석 임계값을 화면을 멈추지 않고 구한다. Web Worker가 있으면 거기서, 없으면(테스트 환경 등)
// 한 박자 뒤 메인 스레드에서 구한다. 같은 크기는 한 번만 구하고 캐시를 같이 쓴다.

type Listener = (thresholds: number[]) => void
const pending = new Map<string, Listener[]>()
let worker: Worker | null | undefined
let nextId = 1

function getWorker(): Worker | null {
  if (worker !== undefined) return worker
  try {
    worker = typeof Worker === 'undefined'
      ? null
      : new Worker(new URL('./parallel-analysis.worker.ts', import.meta.url), { type: 'module' })
  } catch {
    worker = null
  }
  if (worker) {
    worker.onmessage = (event: MessageEvent<{ rows: number; indicators: number; thresholds?: number[] }>) => {
      const { rows, indicators, thresholds } = event.data
      const key = `${rows}:${indicators}`
      const listeners = pending.get(key) ?? []
      pending.delete(key)
      // 워커가 실패하면 메인 스레드에서 같은 값을 구한다.
      const value = thresholds ?? parallelAnalysisThresholds(rows, indicators)
      primeParallelThresholds(rows, indicators, value)
      listeners.forEach((listener) => listener(value))
    }
    worker.onerror = () => {
      const stuck = [...pending.entries()]
      pending.clear()
      worker?.terminate()
      worker = null
      for (const [key, listeners] of stuck) {
        const [rows, indicators] = key.split(':').map(Number)
        const value = parallelAnalysisThresholds(rows, indicators)
        listeners.forEach((listener) => listener(value))
      }
    }
  }
  return worker
}

export function requestParallelThresholds(rows: number, indicators: number, listener: Listener): () => void {
  const cached = peekParallelThresholds(rows, indicators)
  if (cached) {
    listener(cached)
    return () => undefined
  }
  const key = `${rows}:${indicators}`
  let active = true
  const wrapped: Listener = (value) => {
    if (active) listener(value)
  }
  const waiting = pending.get(key)
  if (waiting) {
    waiting.push(wrapped)
  } else {
    pending.set(key, [wrapped])
    const target = getWorker()
    if (target) {
      target.postMessage({ id: nextId++, rows, indicators })
    } else {
      window.setTimeout(() => {
        const listeners = pending.get(key) ?? []
        pending.delete(key)
        const value = parallelAnalysisThresholds(rows, indicators)
        listeners.forEach((fn) => fn(value))
      }, 30)
    }
  }
  return () => {
    active = false
  }
}

/** 병렬분석 임계값(구하는 중이면 null). 행 3개 미만이면 늘 null. */
export function useParallelThresholds(rows: number, indicators: number): number[] | null {
  const key = `${rows}:${indicators}`
  const [state, setState] = useState<{ key: string; thresholds: number[] } | null>(() => {
    const cached = rows >= 3 && indicators >= 1 ? peekParallelThresholds(rows, indicators) : null
    return cached ? { key, thresholds: cached } : null
  })
  const ready = state?.key === key ? state.thresholds : null
  useEffect(() => {
    if (ready || rows < 3 || indicators < 1) return undefined
    return requestParallelThresholds(rows, indicators, (thresholds) => setState({ key, thresholds }))
  }, [ready, rows, indicators, key])
  return ready
}
