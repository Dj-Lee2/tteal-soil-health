import { useEffect, type Dispatch, type SetStateAction } from 'react'

/** Close a CSS drawer when its desktop rail breakpoint becomes active. */
export function useCloseAtMinWidth(
  open: boolean,
  setOpen: Dispatch<SetStateAction<boolean>>,
  minWidth: number,
): void {
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined
    const media = window.matchMedia(`(min-width: ${minWidth}px)`)
    const closeAtDesktop = () => {
      if (!media.matches || !open) return
      setOpen(false)
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          document.querySelector<HTMLElement>('[data-route-main], main[tabindex="-1"], main')?.focus({ preventScroll: true })
        })
      })
    }
    closeAtDesktop()
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', closeAtDesktop)
      return () => media.removeEventListener('change', closeAtDesktop)
    }
    media.addListener?.(closeAtDesktop)
    return () => media.removeListener?.(closeAtDesktop)
  }, [minWidth, open, setOpen])
}
