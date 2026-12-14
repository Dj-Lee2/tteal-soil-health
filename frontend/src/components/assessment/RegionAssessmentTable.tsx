import { useId, useState } from 'react'
import { DisclosureChevron } from '../DisclosureChevron'
import { chartTipPosition, chartTipStyle } from '../chartTip'
import { ASSESSMENT_DOMAINS, weakIndicators, type DatasetAssessment, type RegionAssessment } from '../../observed/dataset-assessment'
import { domainLabel } from '../../observed/shi-provisional'
import { gradeLabelOf, usesLiteratureThreshold, type ShiFields, type ShiSettings } from '../../observed/shi-recompute'
import { knownIndicator } from '../../workspace/catalog'
import { useMeasuredWidth } from '../../observed/use-measured-width'
import { GRADE_TONE } from '../../observed/shi-view'
import { matchManagementOptions } from '../../observed/management-options'
import { cashScoreLabel, presetWeakScore } from '../../observed/cash-preset'

const fmt = (n: number, digits = 1) => Number.isFinite(n) ? n.toFixed(digits) : '—'
const compact = (n: number) => Number.isFinite(n) ? String(Number(n.toFixed(Math.abs(n) >= 100 ? 0 : Math.abs(n) >= 10 ? 1 : Math.abs(n) >= 1 ? 2 : 3))) : '—'
// 방사형 축 이름: 원자료 머리줄의 약어(Ca·Mg·K·Na·TN·CEC·MBC·MBN 등)를 쓰고, 전체 이름은 도움말·화면 읽기 이름에 둔다.
const AXIS_NAME: Record<string, string> = {
  water_stable_aggregates: '입단율', bulk_density: '용적밀도', soil_hardness: '경도', water_holding_capacity: '수분보유력',
  exchangeable_ca: 'Ca', exchangeable_mg: 'Mg', exchangeable_k: 'K', exchangeable_na: 'Na', total_nitrogen: 'TN',
  cation_exchange_capacity: 'CEC', ec: 'EC', ph: 'pH', organic_matter: '유기물', available_phosphorus: '유효인산',
  available_silicate: '유효규산', urease_activity: 'URE', beta_glucosidase_activity: 'β-Glu', dehydrogenase_activity: 'DHA',
  ap_activity: 'AP', microbial_biomass_carbon: 'MBC', microbial_biomass_nitrogen: 'MBN', soil_respiration: '토양호흡',
}
const axisName = (key: string, name: string) => AXIS_NAME[key] ?? (name.length > 6 ? `${name.slice(0, 5)}…` : name)

function IndicatorChart({ assessment, region }: { assessment: DatasetAssessment; region: RegionAssessment }) {
  const [active, setActive] = useState<{ k: number; px: number; py: number; dx: number } | null>(null)
  const { ref, width } = useMeasuredWidth<HTMLDivElement>(330)
  const ordered = ASSESSMENT_DOMAINS.flatMap((domain) => assessment.indicators.map((ind, k) => ind.domain === domain ? k : -1).filter((k) => k >= 0))
  const n = ordered.length
  const W = Math.min(520, Math.max(220, width))
  const H = W
  const pad = W < 400 ? 46 : 58
  const R = (W - 2 * pad) / 2
  const cx = W / 2
  const cy = H / 2
  const point = (index: number, value: number) => {
    // 반 칸 돌려 맨 위에 축 이름이 몰리지 않게 한다.
    const angle = -Math.PI / 2 + (index + 0.5) * 2 * Math.PI / n
    return [cx + R * value / 100 * Math.cos(angle), cy + R * value / 100 * Math.sin(angle)] as const
  }
  const at = (index: number, radius: number) => {
    const angle = -Math.PI / 2 + index * 2 * Math.PI / n
    return [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)] as const
  }
  const groups = ASSESSMENT_DOMAINS.map((domain) => {
    const first = ordered.findIndex((k) => assessment.indicators[k].domain === domain)
    const count = ordered.filter((k) => assessment.indicators[k].domain === domain).length
    return { domain, first, count }
  }).filter((g) => g.count > 0)
  const arc = (from: number, to: number, radius: number) => {
    const [x1, y1] = at(from, radius)
    const [x2, y2] = at(to, radius)
    return `M${x1.toFixed(1)},${y1.toFixed(1)} A${radius},${radius} 0 ${to - from > n / 2 ? 1 : 0} 1 ${x2.toFixed(1)},${y2.toFixed(1)}`
  }
  const polygon = (get: (k: number) => number) => ordered.map((k, i) => point(i, Number.isFinite(get(k)) ? get(k) : 0).map((v) => v.toFixed(1)).join(',')).join(' ')
  const summary = ordered.map((k) => `${assessment.indicators[k].displayName} 권역 ${fmt(region.indicatorDetails[k].meanScore)}, 전체 ${fmt(assessment.overallScores[k])}`).join('; ')
  const show = (k: number, x: number, y: number) => setActive({ k, ...chartTipPosition(x, Math.max(45, y), W, W / 2) })
  return <div className="assess-detail__chart">
    <h3>지표별 점수</h3>
    <div className="chart-wrap assess-detail__plot" ref={ref}>
      {n < 3 ? <svg className="assess-detail__bars" viewBox={`0 0 ${W} ${n * 72 + 16}`} role="img" aria-label={`지표별 점수: ${summary}`}>
        {ordered.map((k, i) => {
          const y = i * 72 + 8
          const score = region.indicatorDetails[k].meanScore
          const avg = assessment.overallScores[k]
          return <g key={k}>
            <text x="4" y={y + 15} className="diagnosis-radar__name">{assessment.indicators[k].displayName}</text>
            <rect x="4" y={y + 23} width={W - 40} height="15" className="assess-detail__track" />
            <rect x="4" y={y + 23} width={Math.max(0, (W - 40) * score / 100)} height="15" className="assess-detail__bar" />
            <line x1={4 + (W - 40) * avg / 100} x2={4 + (W - 40) * avg / 100} y1={y + 20} y2={y + 42} className="diagnosis-radar__ref" />
            <text x="4" y={y + 59} className="diagnosis-radar__value">이 권역 {fmt(score)} · 전체 {fmt(avg)}</text>
          </g>
        })}
      </svg> : <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`지표별 점수: ${summary}`}>
        {[...assessment.result.gradeCuts, 100].map((cut) => <polygon key={cut} points={polygon(() => cut)} className={`diagnosis-radar__ring${cut === 100 ? ' diagnosis-radar__ring--outer' : ''}`} />)}
        {ordered.map((k, i) => {
          const [x, y] = point(i, 100)
          return <line key={`axis-${k}`} x1={cx} y1={cy} x2={x} y2={y} className="assess-detail__axis" />
        })}
        {groups.length > 1 && groups.map((g) => {
          const [x, y] = at(g.first, R + 4)
          return <line key={`sep-${g.domain}`} x1={cx} y1={cy} x2={x} y2={y} className="assess-detail__sep" />
        })}
        {groups.map((g) => <path key={`band-${g.domain}`} d={g.count === n ? arc(0, n / 2, R + 4) + arc(n / 2, n, R + 4).replace(/^M[^A]*/, '') : arc(g.first, g.first + g.count, R + 4)}
          className={`assess-detail__band assess-detail__band--${g.domain}`} />)}
        <polygon points={polygon((k) => assessment.overallScores[k])} className="diagnosis-radar__ref" />
        <polygon points={polygon((k) => region.indicatorDetails[k].meanScore)} className="diagnosis-radar__mine" />
        {ordered.map((k, i) => {
          const [x, y] = point(i, 100)
          const [mx, my] = point(i, region.indicatorDetails[k].meanScore)
          const a = Math.atan2(y - cy, x - cx)
          const cos = Math.cos(a)
          const tx = cx + (R + 12) * cos
          const ty = cy + (R + 12) * Math.sin(a) + (Math.sin(a) > 0.5 ? 12 : Math.sin(a) < -0.5 ? -2 : 5)
          const ind = assessment.indicators[k]
          return <g key={k}>
            <text className="assess-detail__axisname" x={tx} y={ty}
              textAnchor={cos > 0.2 ? 'start' : cos < -0.2 ? 'end' : 'middle'}>{axisName(ind.key, ind.displayName)}</text>
            <circle className="diagnosis-radar__dot assess-detail__dot" cx={mx} cy={my} r="6" tabIndex={0} role="img"
              aria-label={`${assessment.indicators[k].displayName}: 권역 ${fmt(region.indicatorDetails[k].meanScore)}, 전체 ${fmt(assessment.overallScores[k])}`}
              onMouseEnter={() => show(k, mx, my)} onMouseLeave={() => setActive(null)}
              onFocus={() => show(k, mx, my)} onBlur={() => setActive(null)} />
          </g>
        })}
      </svg>}
      {active && <div className="chart-tip" aria-hidden="true" style={chartTipStyle(active)}>
        {assessment.indicators[active.k].displayName}<small>이 권역 {fmt(region.indicatorDetails[active.k].meanScore)} · 전체 평균 {fmt(assessment.overallScores[active.k])}</small>
      </div>}
    </div>
    <ul className="assess-detail__legend"><li><span className="diagnosis-swatch diagnosis-swatch--mine" />이 권역</li><li><span className="diagnosis-swatch diagnosis-swatch--ref" />전체 평균</li></ul>
    {n >= 3 && <ul className="assess-detail__domains" aria-label="축 색">{ASSESSMENT_DOMAINS.filter((domain) => ordered.some((k) => assessment.indicators[k].domain === domain)).map((domain) => <li key={domain} className={`assess-detail__key assess-detail__key--${domain}`}>{domainLabel(domain)}</li>)}</ul>}
  </div>
}

function reference(ind: ShiFields['indicators'][number], settings: ShiSettings, index: number, unit: string): string {
  if (ind.key === 'bulk_density' && ind.textureGroups) return '토성별 기준'
  const spec = settings.specs[index]
  const suffix = unit ? ` ${unit}` : ''
  if (ind.direction === 'optimum') return `적정 ${compact(spec.optLow)}–${compact(spec.optHigh)}${suffix}`
  if (usesLiteratureThreshold(ind, settings.basis[index])) return `만점 ${compact(ind.direction === 'more' ? spec.upper : spec.lower)} ${ind.direction === 'more' ? '이상' : '이하'}${suffix}`
  return `설정 기준값 ${compact(spec.lower)}–${compact(spec.upper)}${suffix}`
}

function direction(ind: ShiFields['indicators'][number], settings: ShiSettings, index: number, raw: number): 'low' | 'high' | 'in_range' {
  if (ind.direction === 'optimum') return raw < settings.specs[index].optLow ? 'low' : raw > settings.specs[index].optHigh ? 'high' : 'in_range'
  return ind.direction === 'less' ? 'high' : 'low'
}

function directionText(ind: ShiFields['indicators'][number], settings: ShiSettings, index: number, dir: 'low' | 'high' | 'in_range'): string {
  if (dir === 'in_range') return '설정 적정범위 안'
  if (ind.direction === 'optimum') return dir === 'low' ? '적정범위보다 낮음' : '적정범위보다 높음'
  if (usesLiteratureThreshold(ind, settings.basis[index])) return ind.direction === 'more' ? '만점 기준 미달' : '만점 기준 초과'
  return ind.direction === 'more' ? '기준 자료 대비 낮은 값' : '기준 자료 대비 높은 값'
}

function RegionDetail({ assessment, region, data, settings, landUse }: { assessment: DatasetAssessment; region: RegionAssessment; data: ShiFields; settings: ShiSettings; landUse: 'upland' | 'paddy' }) {
  const weakest = settings.preset ? region.indicatorDetails.flatMap((d, k) => presetWeakScore(d.meanScore, settings) ? [k] : [])
    : weakIndicators(region.indicatorDetails.map((d) => d.meanScore), assessment.result.gradeCuts)
  return <div className="assess-detail__grid">
    <IndicatorChart assessment={assessment} region={region} />
    <div className="assess-detail__weak"><h3>취약지표</h3>
      <ol>{weakest.map((k) => {
        const item = assessment.indicators[k]
        const ind = data.indicators[item.index]
        const detail = region.indicatorDetails[k]
        const unit = knownIndicator(ind.key, landUse)?.unit ?? ''
        const dir = direction(ind, settings, item.index, detail.rawMedian)
        const difference = detail.meanScore - assessment.overallScores[k]
        const options = matchManagementOptions(ind.key, dir === 'high' ? 'high' : 'low').slice(0, 3)
        return <li key={item.key}>
          <strong>{ind.displayName}</strong> <span className="assess-detail__score">{fmt(detail.meanScore)}점 · {gradeLabelOf(detail.meanScore, assessment.result.gradeCuts, settings)}</span>
          <div>전체 평균 대비 {difference >= 0 ? '+' : ''}{fmt(difference)}점 · 권역 원값 중앙값 {compact(detail.rawMedian)}{unit ? ` ${unit}` : ''}</div>
          <div>{settings.preset === 'cash-v2' ? `${cashScoreLabel(ind.key, settings.cashChoices ?? { texture: 'on', log: 'on', weights: 'equal', grades: 'document' })} · ${directionText(ind, settings, item.index, dir)}` : `${reference(ind, settings, item.index, unit)} · ${directionText(ind, settings, item.index, dir)}`}</div>
          <div>{settings.preset ? '선택한 취약 기준' : '낮음 이하'} 포장 {fmt(detail.lowRatio * 100, 0)}%</div>
          {options.length > 0 && <div>관리 후보: {options.map((option) => option.label).join(' · ')}</div>}
        </li>
      })}</ol>
      <p className="assess-detail__caveat">권역 평균 점수는 포장별 점수의 평균인 탐색적 계산값이며, 인과·처방을 뜻하지 않습니다.</p>
    </div>
  </div>
}

export function RegionAssessmentTable({ assessment, data, settings, landUse }: { assessment: DatasetAssessment; data: ShiFields; settings: ShiSettings; landUse: 'upland' | 'paddy' }) {
  const [expanded, setExpanded] = useState<string[]>([])
  const id = useId().replace(/:/g, '')
  const { ref, width } = useMeasuredWidth<HTMLDivElement>(720)
  const cuts = assessment.result.gradeCuts
  const toggle = (region: string) => setExpanded((prev) => prev.includes(region) ? prev.filter((r) => r !== region) : [...prev, region])
  return <div className="fw-matrix-scroll assess-region-scroll" role="region" aria-label="권역별 건강성 표" tabIndex={0} ref={ref}>
    <table className="fw-matrix assess-region-table"><thead><tr>
      <th scope="col">권역</th><th scope="col" className="num">포장</th><th scope="col" className="num">SHI 평균</th><th scope="col" className="num">95% CI</th><th scope="col">등급 분포</th>
      {ASSESSMENT_DOMAINS.map((domain) => <th scope="col" className="num" key={domain}>{domainLabel(domain)}</th>)}<th scope="col">점수 낮은 지표</th>
    </tr></thead><tbody>{assessment.regions.map((r, col) => {
      const open = expanded.includes(r.region)
      const panelId = `${id}-region-${col}`
      return <FragmentRow key={r.region} main={<tr className={`assess-region__row${open ? ' assess-region__row--open' : ''}`} onClick={() => toggle(r.region)}>
        <th scope="row"><button type="button" className="disc__button assess-region__toggle" aria-expanded={open} aria-controls={panelId}
          aria-label={`${r.region} 상세 ${open ? '접기' : '펼치기'}`} onClick={(e) => { e.stopPropagation(); toggle(r.region) }}>{r.region}<DisclosureChevron /></button></th>
        <td className="num">{r.n.toLocaleString()}</td>
        <td className="num"><strong>{fmt(r.mean)}</strong> <span className={`assess-grade-tag ${GRADE_TONE[gradeLabelOf(r.mean, cuts, settings)] ?? ''}`}>{gradeLabelOf(r.mean, cuts, settings)}</span></td>
        <td className="num assess-ci">{fmt(r.ci.lo)}–{fmt(r.ci.hi)}</td>
        <td className="assess-region__gradecell"><span className="shi-grade-bar assess-region__grades" role="img" aria-label={assessment.result.grades.map((grade, i) => `${grade.label} ${r.grades[i]}`).join(', ')}>{r.grades.map((count, i) => count ? <span key={i} className={`shi-grade-bar__seg ${GRADE_TONE[assessment.result.grades[i].label] ?? ''}`} style={{ width: `${count / r.n * 100}%` }} title={`${count}포장`} /> : null)}</span></td>
        {ASSESSMENT_DOMAINS.map((domain) => <td key={domain} className="num">{fmt(r.domains[domain] ?? NaN)}</td>)}
        <td className="assess-weak">{r.weakest.map((w) => `${w.displayName} ${w.score.toFixed(0)}`).join(' · ') || '—'}</td>
      </tr>} detail={<tr className="assess-region__detail" hidden={!open}><td colSpan={9}><div className="assess-detail__inner" id={panelId} style={{ width }}>{open && <RegionDetail assessment={assessment} region={r} data={data} settings={settings} landUse={landUse} />}</div></td></tr>} />
    })}</tbody></table>
  </div>
}

function FragmentRow({ main, detail }: { main: React.ReactNode; detail: React.ReactNode }) {
  return <>{main}{detail}</>
}
