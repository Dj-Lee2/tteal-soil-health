import { useState } from 'react'
import { useMeasuredWidth } from '../../observed/use-measured-width'
import type { PerIndicatorFit } from '../../observed/curve-fitting'
import { GRADE_LABELS, curveName, scoreValue, type CurveDirection, type CurveFamily, type FieldIndicator, type IndicatorSpec } from '../../observed/shi-recompute'
import { chartTipPosition, chartTipStyle } from '../chartTip'

export function ScoringCurve({ direction, spec, indicator, curve, aiccFit, values, gradeCuts, overlays }: { direction: CurveDirection; spec: IndicatorSpec; indicator: FieldIndicator; curve: CurveFamily; aiccFit?: PerIndicatorFit | null; values: number[]; gradeCuts: number[]; overlays?: { name: string; score: (value: number) => number }[] }) {
  // viewBox 폭 = 실제 렌더 폭(사용자 좌표 1:1) — 축 눈금이 카드 폭과 무관하게 14px로 고정된다.
  const { ref: wrapRef, width: W } = useMeasuredWidth<HTMLDivElement>(288)
  const H = Math.round(Math.min(200, Math.max(132, W * 0.34)))
  const padL = 34
  const padR = 12
  const padT = 10
  const padB = 24
  const plotW = W - padL - padR
  const plotH = H - padT - padB

  const stepBounds = curve === 'step'
    ? direction === 'optimum' ? Object.values(spec.stepRanges ?? {}).flat().flat() : spec.steps ?? []
    : []
  const bounds = curve === 'step' ? stepBounds
    : direction === 'optimum'
    ? [spec.lower, spec.optLow, spec.optHigh, spec.upper]
    : [spec.lower, spec.upper]
  const lo = Math.min(...bounds, indicator.cohortP5)
  const hi = Math.max(...bounds, indicator.cohortP95)
  const span = hi - lo || 1
  // 값이 음수일 수 없는 지표(기준·관측 하한이 0 이상)는 여백을 넣어도 축이 0 아래로 내려가지 않게 한다(11-08 디자인 점검).
  const xMin = lo >= 0 ? Math.max(0, lo - span * 0.08) : lo - span * 0.08
  const xMax = hi + span * 0.08
  const sx = (x: number) => padL + ((x - xMin) / (xMax - xMin)) * plotW
  const sy = (y: number) => padT + (1 - y) * plotH

  const samples = 72
  const line: string[] = []
  if (curve === 'step') {
    const edges = [...new Set(stepBounds)].filter((x) => x > xMin && x < xMax).sort((a, b) => a - b)
    const xPositions = [xMin, ...edges, xMax]
    line.push(`${sx(xMin).toFixed(1)},${sy(scoreValue(xMin, direction, spec, curve)).toFixed(1)}`)
    for (let k = 1; k < xPositions.length; k += 1) {
      const x = xPositions[k]
      const before = scoreValue(x - (xMax - xMin) * 1e-10, direction, spec, curve)
      line.push(`${sx(x).toFixed(1)},${sy(before).toFixed(1)}`)
      if (k < xPositions.length - 1) line.push(`${sx(x).toFixed(1)},${sy(scoreValue(x + (xMax - xMin) * 1e-10, direction, spec, curve)).toFixed(1)}`)
    }
  } else for (let i = 0; i <= samples; i += 1) {
    const x = xMin + ((xMax - xMin) * i) / samples
    line.push(`${sx(x).toFixed(1)},${sy(scoreValue(x, direction, spec, curve, aiccFit)).toFixed(1)}`)
  }
  const guides = curve === 'step' ? [...new Set(stepBounds)].sort((a, b) => a - b)
    : direction === 'optimum'
    ? [spec.lower, spec.optLow, spec.optHigh, spec.upper]
    : [spec.lower, spec.upper]

  // Observed fields as a rug strip just above the x-axis: x = measured value, y = a
  // deterministic jitter that only de-overlaps dots (density along x is the signal, and
  // the strip stays put when the curve or thresholds change — the data is not the model).
  // One path with round caps renders all complete-case dots as a single cheap DOM node.
  const axisY = sy(0)
  const dots: string[] = []
  values.forEach((v, k) => {
    if (!Number.isFinite(v) || v < xMin || v > xMax) return
    const jitter = ((k * 0.618034) % 1) * 8
    dots.push(`M${sx(v).toFixed(1)} ${(axisY - 1.8 - jitter).toFixed(1)}h.01`)
  })

  const round = (n: number) => Math.round(n * 100) / 100

  // Grade bands as the plot background (Cornell-manual style): full-width horizontal zones
  // colored by grade (bottom 매우 낮음 → top 매우 높음), driven by the live grade cuts, with
  // the y-axis ticked in 0–100 score at every grade boundary.
  const gradeBounds = [0, ...gradeCuts.map((c) => c / 100), 1]

  const [tip, setTip] = useState<{ px: number; py: number; dx: number; vx: number; x: number; s: number; grade: string } | null>(null)

  return (
    <div className="chart-wrap" ref={wrapRef}>
    <svg className="scoring-curve" viewBox={`0 0 ${W} ${H}`} role="img"
      aria-label={`${indicator.displayName} 점수 곡선(실측 ${values.length}개 분포 점, 등급 배경 포함): ${overlays?.length ? overlays.map((item) => item.name).join(' · ') : curveName(direction, curve, aiccFit, spec.literature === true)}`}
      onMouseMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect()
        const vx = Math.min(W - padR, Math.max(padL, ((e.clientX - rect.left) / rect.width) * W))
        const x = xMin + ((vx - padL) / plotW) * (xMax - xMin)
        const s = overlays?.length ? overlays[0].score(x) : scoreValue(x, direction, spec, curve, aiccFit)
        const gi = gradeCuts.filter((c) => s * 100 >= c).length
        setTip({
          ...chartTipPosition((vx / W) * rect.width, Math.max(e.clientY - rect.top, 40), rect.width, 60),
          vx, x, s,
          grade: GRADE_LABELS[gi],
        })
      }}
      onMouseLeave={() => setTip(null)}>
      {gradeBounds.slice(0, -1).map((lo2, i) => {
        const hi2 = gradeBounds[i + 1]
        return (
          <rect key={`g${i}`} className={`scoring-curve__grade scoring-curve__grade--g${i + 1}`}
            x={padL} width={plotW} y={sy(hi2)} height={Math.max(0, sy(lo2) - sy(hi2))} />
        )
      })}
      <line className="scoring-curve__axis" x1={padL} y1={sy(0)} x2={W - padR} y2={sy(0)} />
      <line className="scoring-curve__grid" x1={padL} y1={sy(1)} x2={W - padR} y2={sy(1)} />
      {gradeCuts.map((c, i) => (
        <line key={`gc${i}`} className="scoring-curve__gradeline"
          x1={padL} y1={sy(c / 100)} x2={W - padR} y2={sy(c / 100)} />
      ))}
      {[0, ...gradeCuts, 100].map((v) => (
        <text key={`yt${v}`} className="scoring-curve__tick" x={padL - 4} y={sy(v / 100) + 3} textAnchor="end">{v}</text>
      ))}
      {guides.map((g, i) => (
        <line key={i} className="scoring-curve__guide" x1={sx(g)} y1={padT} x2={sx(g)} y2={sy(0)} />
      ))}
      {overlays?.length ? overlays.map((item, index) => <polyline key={index} fill="none" stroke={['#194f8a', '#b45a20', '#608249', '#783e85'][index % 4]} strokeWidth="2.5" points={Array.from({ length: 257 }, (_, i) => {
        const x = xMin + (xMax - xMin) * i / 256
        return `${sx(x).toFixed(1)},${sy(Math.max(0, Math.min(1, item.score(x)))).toFixed(1)}`
      }).join(' ')} />) : <polyline className="scoring-curve__line" points={line.join(' ')} />}
      {dots.length > 0 && <path className="scoring-curve__dots" d={dots.join('')} />}
      <text className="scoring-curve__tick" x={padL} y={H - 6} textAnchor="start">{round(xMin)}</text>
      <text className="scoring-curve__tick" x={W - padR} y={H - 6} textAnchor="end">{round(xMax)}</text>
      {tip ? (
        <>
          <line className="scoring-curve__cross" x1={tip.vx} y1={padT} x2={tip.vx} y2={sy(0)} />
          <circle className="scoring-curve__crossdot" cx={tip.vx} cy={sy(tip.s)} r={3} />
        </>
      ) : null}
    </svg>
    {tip ? (
      <div className="chart-tip" aria-hidden="true" style={chartTipStyle(tip)}>
        {round(tip.x)} → {(tip.s * 100).toFixed(0)}점
        <small>{tip.grade}</small>
      </div>
    ) : null}
    </div>
  )
}
