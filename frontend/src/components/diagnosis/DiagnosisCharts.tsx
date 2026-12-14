import { useMemo, useState } from 'react'
import type { DomainScore } from '../../observed/diagnosis'
import { domainLabel } from '../../observed/shi-provisional'
import { useMeasuredWidth } from '../../observed/use-measured-width'
import { chartTipPosition, chartTipStyle } from '../chartTip'

// 내 포장 진단 결과 그림 — 게이지(내 SHI), 기준분포 위치(히스토그램), 영역별 점수(삼각 레이더).
// 모두 diagnoseField가 이미 계산한 값만 그린다(새 점수·기준 없음). 등급 색은 DESIGN §4 등급 5색,
// 시리즈 색은 --chart-1..3 토큰. 사용자 좌표 = CSS px(폭을 재서 viewBox에 그대로 씀)라 축 글자는 14px 고정.

// shi-recompute의 gradeIndex와 같은 경계(값 < 구간 상한이면 그 등급).
function gradeIndexOf(value: number, cuts: number[]): number {
  const v = Math.min(100, Math.max(0, value))
  for (let i = 0; i < cuts.length; i += 1) {
    if (v < cuts[i]) return i
  }
  return cuts.length
}

const fmt1 = (v: number) => v.toFixed(1)

/* ---------- 게이지: 내 SHI ---------- */

const GAUGE_NOTCHES = 50 // 눈금 하나 = 2점

export function ShiGauge({ shi, gradeLabel, gradeCuts }: { shi: number; gradeLabel: string; gradeCuts: number[] }) {
  const { ref, width } = useMeasuredWidth<HTMLDivElement>(300)
  const W = Math.max(240, Math.min(width, 340))
  const R = Math.round(W / 2 - 44) // 양옆 44px: 0·100 눈금 글자 자리
  const cx = W / 2
  const cy = R + 34
  const H = cy + 10
  const notchLen = Math.max(14, Math.round(R * 0.15))
  const angleOf = (v: number) => Math.PI * (1 - Math.min(100, Math.max(0, v)) / 100)
  const pt = (v: number, r: number): [number, number] => [cx + r * Math.cos(angleOf(v)), cy - r * Math.sin(angleOf(v))]
  const step = 100 / GAUGE_NOTCHES
  const notchWidth = ((Math.PI * R) / GAUGE_NOTCHES) * 0.56
  const ticks = [0, ...gradeCuts, 100]

  return (
    <div className="chart-wrap diagnosis-gauge" ref={ref}>
      <svg
        viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img"
        aria-label={`내 SHI ${fmt1(shi)}, ${gradeLabel} 등급. 등급 구간 ${ticks.join(' · ')}`}
      >
        {Array.from({ length: GAUGE_NOTCHES }, (_, k) => {
          const v = (k + 0.5) * step
          const [x1, y1] = pt(v, R - notchLen)
          const [x2, y2] = pt(v, R)
          return (
            <line
              key={k}
              className={`diagnosis-gauge__notch${v <= shi ? ` dg-g${gradeIndexOf(v, gradeCuts) + 1}` : ''}`}
              x1={x1.toFixed(1)} y1={y1.toFixed(1)} x2={x2.toFixed(1)} y2={y2.toFixed(1)}
              strokeWidth={notchWidth.toFixed(2)}
            />
          )
        })}
        {ticks.map((t) => {
          const [x, y] = pt(t, R + 12)
          const c = Math.cos(angleOf(t))
          const anchor = c < -0.3 ? 'end' : c > 0.3 ? 'start' : 'middle'
          return (
            <text key={t} className="diagnosis-chart__tick" x={x.toFixed(1)} y={(y + 5).toFixed(1)} textAnchor={anchor}>
              {t}
            </text>
          )
        })}
        <text className="diagnosis-gauge__value" x={cx} y={cy - 6} textAnchor="middle">{fmt1(shi)}</text>
      </svg>
    </div>
  )
}

/* ---------- 기준분포 위치: 히스토그램 ---------- */

const DIST_BIN = 2

export function ShiDistribution({ values, shi, referenceMean, gradeCuts }: {
  values: number[]
  shi: number
  referenceMean: number
  gradeCuts: number[]
}) {
  const { ref, width: W } = useMeasuredWidth<HTMLDivElement>(320)
  const H = 150
  const padX = 12
  const padT = 26
  const stripH = 6
  const baseY = H - 22 - stripH - 6
  const plotW = Math.max(1, W - padX * 2)
  const plotH = baseY - padT
  const bins = Math.round(100 / DIST_BIN)
  const counts = useMemo(() => {
    const c = new Array<number>(bins).fill(0)
    values.forEach((v) => {
      if (!Number.isFinite(v)) return
      c[Math.min(bins - 1, Math.max(0, Math.floor(v / DIST_BIN)))] += 1
    })
    return c
  }, [values, bins])
  const maxCount = Math.max(1, ...counts)
  const sx = (v: number) => padX + (Math.min(100, Math.max(0, v)) / 100) * plotW
  const bw = plotW / bins
  const bounds = [0, ...gradeCuts, 100]
  const myX = sx(shi)
  const labelAnchor = myX < padX + 50 ? 'start' : myX > W - padX - 50 ? 'end' : 'middle'
  const [tip, setTip] = useState<{ px: number; py: number; dx: number; lo: number; count: number } | null>(null)

  return (
    <div className="chart-wrap diagnosis-dist" ref={ref}>
      <svg
        viewBox={`0 0 ${W} ${H}`} role="img"
        aria-label={`기준분포 ${values.length}포장의 SHI 분포. 내 포장 ${fmt1(shi)}, 기준분포 평균 ${fmt1(referenceMean)}`}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect()
          const fx = ((e.clientX - rect.left) / rect.width) * W
          const i = Math.min(bins - 1, Math.max(0, Math.floor(((fx - padX) / plotW) * bins)))
          setTip({
            ...chartTipPosition(e.clientX - rect.left, Math.max(e.clientY - rect.top, 34), rect.width, 56),
            lo: i * DIST_BIN,
            count: counts[i],
          })
        }}
        onMouseLeave={() => setTip(null)}
      >
        {counts.map((c, i) => {
          if (c === 0) return null
          const h = Math.max(1.5, (c / maxCount) * plotH)
          return (
            <rect
              key={i}
              className={`diagnosis-dist__bar${(i + 0.5) * DIST_BIN <= shi ? ' diagnosis-dist__bar--below' : ''}`}
              x={(padX + i * bw + 0.5).toFixed(1)} y={(baseY - h).toFixed(1)}
              width={Math.max(0.5, bw - 1).toFixed(1)} height={h.toFixed(1)}
            />
          )
        })}
        {bounds.slice(0, -1).map((lo, i) => (
          <rect
            key={`g${i}`}
            className={`diagnosis-dist__grade dg-g${i + 1}`}
            x={(sx(lo) + (i === 0 ? 0 : 1)).toFixed(1)} y={baseY + 6}
            width={Math.max(0, sx(bounds[i + 1]) - sx(lo) - (i === 0 ? 0 : 1)).toFixed(1)} height={stripH}
          />
        ))}
        <line className="diagnosis-dist__mean" x1={sx(referenceMean).toFixed(1)} y1={padT - 2} x2={sx(referenceMean).toFixed(1)} y2={baseY} />
        <line className="diagnosis-dist__mine" x1={myX.toFixed(1)} y1={padT - 6} x2={myX.toFixed(1)} y2={baseY + 6 + stripH} />
        <text className="diagnosis-dist__label" x={myX.toFixed(1)} y={padT - 11} textAnchor={labelAnchor}>내 포장 {fmt1(shi)}</text>
        {bounds.map((t, i) => (
          <text
            key={t} className="diagnosis-chart__tick" x={sx(t).toFixed(1)} y={H - 4}
            textAnchor={i === 0 ? 'start' : i === bounds.length - 1 ? 'end' : 'middle'}
          >
            {t}
          </text>
        ))}
      </svg>
      {tip ? (
        <div className="chart-tip" aria-hidden="true" style={chartTipStyle(tip)}>
          {tip.count}개 포장<small>SHI {tip.lo}–{tip.lo + DIST_BIN}</small>
        </div>
      ) : null}
    </div>
  )
}

/* ---------- 영역별 점수: 삼각 레이더 ---------- */

export function DomainRadar({ domains, gradeCuts }: { domains: DomainScore[]; gradeCuts: number[] }) {
  const { ref, width } = useMeasuredWidth<HTMLDivElement>(300)
  const W = Math.max(250, Math.min(width, 340))
  const n = domains.length
  const R = Math.round(Math.min(118, (W / 2 - 40) / 0.866))
  const labelPad = 46
  const cx = W / 2
  const cy = labelPad + R
  const H = Math.round(cy + R * 0.5 + labelPad)
  const angle = (i: number) => -Math.PI / 2 + (2 * Math.PI * i) / n
  const pt = (i: number, v: number): [number, number] => [cx + ((R * v) / 100) * Math.cos(angle(i)), cy + ((R * v) / 100) * Math.sin(angle(i))]
  const poly = (vals: number[]) => vals.map((v, i) => pt(i, v).map((c) => c.toFixed(1)).join(',')).join(' ')
  const rings = [...gradeCuts, 100]
  const mine = domains.map((d) => d.mine ?? 0)
  const reference = domains.map((d) => d.reference ?? 0)
  const summary = domains
    .map((d) => `${domainLabel(d.domain)} 내 포장 ${d.mine == null ? '없음' : fmt1(d.mine)}, 기준분포 평균 ${d.reference == null ? '없음' : fmt1(d.reference)}`)
    .join(' · ')

  return (
    <div className="chart-wrap diagnosis-radar" ref={ref}>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={`영역별 점수: ${summary}`}>
        {rings.map((lv) => (
          <polygon
            key={lv}
            className={`diagnosis-radar__ring${lv === 100 ? ' diagnosis-radar__ring--outer' : ''}`}
            points={poly(domains.map(() => lv))}
          />
        ))}
        {domains.map((d, i) => {
          const [x, y] = pt(i, 100)
          return <line key={d.domain} className="diagnosis-radar__axis" x1={cx} y1={cy} x2={x.toFixed(1)} y2={y.toFixed(1)} />
        })}
        <polygon className="diagnosis-radar__ref" points={poly(reference)} />
        <polygon className="diagnosis-radar__mine" points={poly(mine)} />
        {mine.map((v, i) => {
          const [x, y] = pt(i, v)
          return <circle key={i} className="diagnosis-radar__dot" cx={x.toFixed(1)} cy={y.toFixed(1)} r={4} />
        })}
        {domains.map((d, i) => {
          const [x, y] = pt(i, 100)
          const top = Math.sin(angle(i)) < -0.5
          const ly = top ? y - 28 : y + 22
          return (
            <g key={`l${d.domain}`}>
              <text className="diagnosis-radar__name" x={x.toFixed(1)} y={ly.toFixed(1)} textAnchor="middle">{domainLabel(d.domain)}</text>
              <text className="diagnosis-radar__value" x={x.toFixed(1)} y={(ly + 18).toFixed(1)} textAnchor="middle">
                {d.mine == null ? '—' : fmt1(d.mine)}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}
