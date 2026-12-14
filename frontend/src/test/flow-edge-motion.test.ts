import { describe, expect, it } from 'vitest'
import { PACKET_DWELL_MS, PACKET_TAIL_MS, PACKET_TRAVEL_MS, packetPosition } from '../observed/flow-edge-motion'

const step = PACKET_TRAVEL_MS + PACKET_DWELL_MS
const edges = 6

describe('노드 흐름 이동하는 점', () => {
  it('노드에 머문 뒤 연결선을 0→1로 지나간다', () => {
    expect(packetPosition(0, edges)).toMatchObject({ edge: 0, progress: 0, node: 0, visible: true })
    expect(packetPosition(PACKET_DWELL_MS + PACKET_TRAVEL_MS / 2, edges)).toMatchObject({ edge: 0, progress: 0.5, node: 0 })
    expect(packetPosition(step + 10, edges)).toMatchObject({ edge: 1, progress: 0, node: 1 })
  })

  it('노드를 0부터 끝까지 순서대로 들른다', () => {
    const visited: number[] = []
    for (let t = 0; t < edges * step + 100; t += 20) {
      const { node } = packetPosition(t, edges)
      if (visited[visited.length - 1] !== node) visited.push(node)
    }
    expect(visited).toEqual([0, 1, 2, 3, 4, 5, 6])
  })

  it('끝 노드에 닿으면 잠깐 뒤 숨고, 한 바퀴 뒤 처음부터 다시', () => {
    expect(packetPosition(edges * step + 100, edges)).toMatchObject({ edge: 5, progress: 1, node: 6, visible: true })
    expect(packetPosition(edges * step + 700, edges).visible).toBe(false)
    const cycle = edges * step + PACKET_DWELL_MS + PACKET_TAIL_MS
    expect(packetPosition(cycle + 1, edges)).toMatchObject({ edge: 0, node: 0, visible: true })
  })
})
