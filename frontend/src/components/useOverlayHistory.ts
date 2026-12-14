import { useCallback, useEffect, useId, useRef } from 'react'

/** An open overlay owns one same-URL history entry. Back closes only the top overlay. */
export function useOverlayHistory(onClose: () => void, open = true) {
  const closeRef = useRef(onClose)
  const finishRef = useRef<(() => void) | null>(null)
  const closingRef = useRef(false)
  const marker = useRef(`soil-overlay-${useId()}`)
  useEffect(() => { closeRef.current = onClose })
  useEffect(() => {
    if (!open) return undefined
    closingRef.current = false
    const id = marker.current
    // StrictMode replays effects in development; do not create two Back entries.
    if (window.history.state?.soilOverlay !== id) {
      window.history.pushState({ ...window.history.state, soilOverlay: id }, '', window.location.href)
    }
    const onPop = () => {
      if (window.history.state?.soilOverlay === id) return
      closingRef.current = true
      const finish = finishRef.current
      finishRef.current = null
      if (finish) finish()
      else closeRef.current()
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [open])
  return useCallback((after?: () => void) => {
    if (closingRef.current) return
    closingRef.current = true
    finishRef.current = after ?? null
    if (window.history.state?.soilOverlay === marker.current) window.history.back()
    else {
      closeRef.current()
      finishRef.current?.()
      finishRef.current = null
    }
  }, [])
}
