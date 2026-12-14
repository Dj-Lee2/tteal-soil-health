import { describe, expect, it } from 'vitest'
import { chartTipPosition, chartTipStyle } from '../components/chartTip'

describe('차트 툴팁 위치', () => {
  it('가운데에서는 말풍선과 꼬리가 같은 곳을 가리킨다', () => {
    expect(chartTipPosition(200, 50, 400, 60)).toEqual({ px: 200, py: 50, dx: 0 })
  })

  it('가장자리에서는 말풍선만 안쪽으로 들어오고 꼬리는 가리킨 곳에 남는다', () => {
    const left = chartTipPosition(10, 40, 400, 60)
    expect(left.px).toBe(60)
    expect(left.px + left.dx).toBe(10)
    const right = chartTipPosition(395, 40, 400, 60)
    expect(right.px).toBe(340)
    expect(right.px + right.dx).toBe(395)
  })

  it('스타일에 위치와 꼬리 이동값을 담는다', () => {
    const style = chartTipStyle({ px: 60, py: 40, dx: -50 }) as Record<string, unknown>
    expect(style.left).toBe(60)
    expect(style.top).toBe(40)
    expect(style['--caret-dx']).toBe('-50px')
  })
})
