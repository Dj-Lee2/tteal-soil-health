// 노드 흐름 연결선 움직임(2026-10-03 연구자 선택 'C 이동하는 점'): 점 하나가 0→6 노드를 차례로 들르며 지나가고,
// 점이 닿은 노드는 테두리가 잠깐 켜진다. 한 바퀴 뒤 잠깐 쉬었다가 처음부터 다시.
// 움직임 줄이기(prefers-reduced-motion)면 점을 그리지 않는다.

/** 연결선 하나를 지나는 시간(ms) · 노드에 머무는 시간 · 끝 노드 뒤 쉬는 시간. */
export const PACKET_TRAVEL_MS = 700
export const PACKET_DWELL_MS = 260
export const PACKET_TAIL_MS = 900
/** 끝 노드에 닿은 뒤 점을 숨기기까지(ms). */
const PACKET_HIDE_AFTER_MS = 500

export interface PacketPosition {
  /** 지금 점이 있는 연결선 번호(0부터). */
  edge: number
  /** 그 연결선 위 진행(0~1). 노드에 머무는 동안은 0. */
  progress: number
  /** 점이 닿아 있는 노드 번호(0~edges). */
  node: number
  visible: boolean
}

/** 흐른 시간 → 점 위치. 순수 함수(시험용). */
export function packetPosition(elapsed: number, edges: number): PacketPosition {
  const step = PACKET_TRAVEL_MS + PACKET_DWELL_MS
  const cycle = edges * step + PACKET_DWELL_MS + PACKET_TAIL_MS
  const t = ((elapsed % cycle) + cycle) % cycle
  const finished = t >= edges * step
  const edge = finished ? edges - 1 : Math.floor(t / step)
  const inStep = t - edge * step
  const progress = finished ? 1 : inStep < PACKET_DWELL_MS ? 0 : Math.min(1, (inStep - PACKET_DWELL_MS) / PACKET_TRAVEL_MS)
  return {
    edge,
    progress,
    node: finished ? edges : edge,
    visible: !(finished && t > edges * step + PACKET_HIDE_AFTER_MS),
  }
}

export function prefersReducedMotion(): boolean {
  try {
    return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

/** 점이 닿은 노드 테두리를 잠깐 켠다. 켜진 표시는 지금 노드 하나에만 둔다(앞 노드의 0.9초 빛은 다음 노드에 닿기 전에 끝난다). */
function light(container: HTMLElement, index: number) {
  const nodes = [...container.querySelectorAll<HTMLElement>('[data-flow-node]')]
  nodes.forEach((node) => node.removeAttribute('data-flow-lit'))
  const node = nodes[index]
  if (!node) return
  void node.offsetWidth
  node.setAttribute('data-flow-lit', '')
}

/**
 * 점을 움직이기 시작한다. 멈추는 함수를 돌려준다.
 * 연결선 모양은 화면 폭·결과 높이에 따라 바뀌므로 매 프레임 다시 읽는다(움직임을 처음부터 다시 시작하지 않는다).
 * 프레임 사이 시간은 50ms로 잘라 쌓는다 — 설정을 바꿔 다시 계산하느라 화면이 잠깐 멈춰도 점이 건너뛰지 않는다.
 */
export function startFlowPacket(svg: SVGSVGElement, container: HTMLElement): () => void {
  let frame = 0
  let last = 0
  let elapsed = 0
  let lastLit = -1
  let lastNode = -1
  const tick = (now: number) => {
    frame = requestAnimationFrame(tick)
    if (last) elapsed += Math.min(50, Math.max(0, now - last))
    last = now
    const edges = [...svg.querySelectorAll<SVGPathElement>('.flow-edge')]
    const dot = svg.querySelector<SVGCircleElement>('.flow-edge__dot')
    if (!dot || edges.length === 0) return
    const at = packetPosition(elapsed, edges.length)
    if (at.node < lastNode) lastLit = -1 // 한 바퀴 돌아 처음으로
    lastNode = at.node
    if (at.node !== lastLit) {
      light(container, at.node)
      lastLit = at.node
    }
    const path = edges[at.edge]
    if (path && typeof path.getPointAtLength === 'function' && typeof path.getTotalLength === 'function') {
      const point = path.getPointAtLength(at.progress * path.getTotalLength())
      dot.setAttribute('cx', `${point.x}`)
      dot.setAttribute('cy', `${point.y}`)
    }
    dot.style.opacity = at.visible ? '1' : '0'
  }
  frame = requestAnimationFrame(tick)
  return () => {
    cancelAnimationFrame(frame)
    container.querySelectorAll('[data-flow-lit]').forEach((node) => node.removeAttribute('data-flow-lit'))
  }
}
