import { useSyncExternalStore } from 'react'

/** 미디어 쿼리 일치 여부. matchMedia가 없는 환경(일부 테스트·구형 브라우저)에서는 `fallback`. */
export function useMediaQuery(query: string, fallback = false): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (typeof window.matchMedia !== 'function') return () => undefined
      const media = window.matchMedia(query)
      if (typeof media.addEventListener === 'function') {
        media.addEventListener('change', onChange)
        return () => media.removeEventListener('change', onChange)
      }
      media.addListener?.(onChange)
      return () => media.removeListener?.(onChange)
    },
    () => (typeof window.matchMedia === 'function' ? window.matchMedia(query).matches : fallback),
    () => fallback,
  )
}
