import type { CSSProperties } from 'react'

/**
 * 차트 툴팁 말풍선 위치(.chart-wrap 기준 px).
 * 말풍선은 차트 가장자리에서 margin만큼 안쪽으로 당겨 넣고(px), 꼬리는 실제로 가리킨 x를 향하게
 * 그 차이(dx)를 따로 둔다 — 가장자리 막대를 가리켜도 꼬리가 그 막대 위에 온다.
 */
export function chartTipPosition(x: number, y: number, width: number, margin: number) {
  const px = Math.min(Math.max(x, margin), width - margin)
  return { px, py: y, dx: x - px }
}

export function chartTipStyle(tip: { px: number; py: number; dx: number }): CSSProperties {
  return { left: tip.px, top: tip.py, '--caret-dx': `${tip.dx}px` } as CSSProperties
}
