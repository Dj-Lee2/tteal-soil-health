import { useLayoutEffect, useRef, useState } from 'react'

// SVG 차트의 viewBox 폭을 실제 렌더 폭과 1:1로 맞추기 위한 컨테이너 폭 측정 훅.
// 사용자 좌표 = CSS px가 되어 축·범례 글자를 고정 px(--fs-micro 14px)로 둘 수 있다.
// jsdom(테스트)에는 ResizeObserver가 없으므로 fallback 폭을 그대로 쓴다.
export function useMeasuredWidth<T extends HTMLElement>(fallback: number) {
  const ref = useRef<T | null>(null)
  const [width, setWidth] = useState(fallback)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const update = () => {
      const w = Math.round(el.clientWidth)
      if (w > 0) setWidth(w)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return { ref, width }
}
