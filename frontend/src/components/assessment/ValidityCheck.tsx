import { Link, useInRouterContext } from 'react-router'
import { useEffect, useId, useRef, useState } from 'react'
import { SectionHeader } from '../States'
import { Callout } from '../../ui'
import { domainLabel } from '../../observed/shi-provisional'
import { computeShi, gradeLabels, scoreMatrix, type ShiFields, type ShiSettings } from '../../observed/shi-recompute'
import { MANAGEMENT_ROLES, type LocalAuxiliaryEntry, type ManagementRole } from '../../workspace/auxiliary'
import {
  GRADE_COUNT,
  STABILITY_CVS,
  STABILITY_REPS,
  STABILITY_SEED,
  compareFrameworks,
  correlationMatrix,
  domainContributions,
  externalCorrelation,
  fixedVsEqualWeights,
  gradeIndices,
  managementDifference,
  managementLabels,
  measurementStabilityAsync,
  organicYearsAtHarvest,
  pc1Contribution,
  spearman,
  summarizeIndices,
  withinGroupPercentiles,
  type ExternalCheck,
  type ManagementCheck,
  type DomainContribution,
  type FrameworkComparison,
  type IndexSummary,
  type Pc1Contribution,
  type StabilitySummary,
} from '../../observed/validation'

// 6 건강성 평가 안의 타당성 점검: 지금 고른 평가체계를 현행·v1·v2와 같은 자료에서 비교하고, 측정 오차·가중 방식에
// 등급이 얼마나 흔들리는지 본다. 계산은 단추를 눌렀을 때만 하며 Monte Carlo는 몇 회마다 화면에 양보한다.

export interface ValidityCandidate {
  id: string
  name: string
  settings: ShiSettings
}

interface FrameworkRow {
  candidate: ValidityCandidate
  summary: IndexSummary
  vsSelected: FrameworkComparison
  weights: ReturnType<typeof fixedVsEqualWeights>
  stability: StabilitySummary[]
}

interface ExternalComparison {
  name: string
  yield: ExternalCheck | null
  years: ExternalCheck | null
}

interface ManagementComparison {
  role: ManagementRole
  name: string
  check: ManagementCheck
}
const MANAGEMENT_NAME: Record<ManagementRole, string> = {
  organicMaterial: '유기물 자재', inputAmount: '투입량', tillage: '경운', cover: '피복', rotation: '윤작',
}
interface IndicatorExternalCorrelation {
  name: string
  yieldRho: number
  yearsRho: number
  yieldN: number
  yearsN: number
}

interface ValidityReport {
  rows: FrameworkRow[]
  correlations: number[][]
  domains: DomainContribution[] | null
  pc1: Pc1Contribution | null
  external: ExternalComparison[]
  management: ManagementComparison[]
  indicators: IndicatorExternalCorrelation[]
}

type RunState =
  | { status: 'idle' }
  | { status: 'running'; done: number; total: number }
  | { status: 'done'; report: ValidityReport }
  | { status: 'error'; message: string }

const pct = (v: number, digits = 0) => (Number.isFinite(v) ? `${(v * 100).toFixed(digits)}%` : '—')
const num = (v: number, digits = 2) => (Number.isFinite(v) ? v.toFixed(digits) : '—')
const signed = (v: number, digits = 1) => (Number.isFinite(v) ? `${v > 0 ? '+' : ''}${v.toFixed(digits)}` : '—')
const yieldToUi = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

async function runValidity(data: ShiFields, candidates: ValidityCandidate[], signal: AbortSignal, onProgress: (done: number, total: number) => void, auxiliary: LocalAuxiliaryEntry | null, referenceYear: number): Promise<ValidityReport> {
  const stabilityTotal = candidates.length * STABILITY_CVS.length * STABILITY_REPS
  const total = candidates.length + stabilityTotal
  let done = 0
  const step = (n = 1) => {
    done += n
    onProgress(done, total)
  }
  const results = candidates.map((c) => computeShi(data, c.settings))
  const grades = results.map((r, i) => gradeIndices(r.indices, candidates[i].settings))
  const base = { indices: results[0].indices, grades: grades[0] }
  const partial: Omit<FrameworkRow, 'stability'>[] = []
  for (let i = 0; i < candidates.length; i += 1) {
    if (signal.aborted) throw new DOMException('중단했습니다.', 'AbortError')
    partial.push({
      candidate: candidates[i],
      summary: summarizeIndices(results[i].indices, grades[i]),
      vsSelected: compareFrameworks(base, { indices: results[i].indices, grades: grades[i] }),
      weights: fixedVsEqualWeights(data, candidates[i].settings),
    })
    step()
    await yieldToUi()
  }
  const rows: FrameworkRow[] = []
  for (const row of partial) {
    const stability: StabilitySummary[] = []
    for (const cv of STABILITY_CVS) {
      const before = done
      stability.push(await measurementStabilityAsync(data, row.candidate.settings, cv, { signal, onProgress: (d) => onProgress(before + d, total) }))
      done = before + STABILITY_REPS
    }
    rows.push({ ...row, stability })
  }
  const selected = candidates[0].settings
  const aligned = auxiliary?.rowCount === data.rawValues.length ? auxiliary : null
  const yieldValues = aligned?.yield && aligned.crop
    ? withinGroupPercentiles(aligned.yield.values.map((v) => v ?? NaN), aligned.crop.values) : null
  const yearsValues = aligned?.certificationYear
    ? organicYearsAtHarvest(aligned.certificationYear.values.map((v) => v ?? NaN),
      aligned.harvestYear?.values.map((v) => v ?? NaN) ?? null, referenceYear) : null
  const external: ExternalComparison[] = []
  const management: ManagementComparison[] = []
  if (aligned) {
    for (let i = 0; i < candidates.length; i += 1) {
      if (signal.aborted) throw new DOMException('중단했습니다.', 'AbortError')
      external.push({ name: candidates[i].name,
        yield: yieldValues ? externalCorrelation(results[i].indices, yieldValues) : null,
        years: yearsValues ? externalCorrelation(results[i].indices, yearsValues) : null })
      for (const role of MANAGEMENT_ROLES) {
        const column = aligned.management[role]
        if (!column) continue
        management.push({ role, name: candidates[i].name, check: managementDifference(results[i].indices, managementLabels(column)) })
      }
      await yieldToUi()
    }
  }
  // n<30인 준거는 지표별 표에서도 숨긴다.
  const usableYield = external[0]?.yield?.status === 'ok' ? yieldValues : null
  const usableYears = external[0]?.years?.status === 'ok' ? yearsValues : null
  const indicators: IndicatorExternalCorrelation[] = []
  if (usableYield || usableYears) {
    const matrix = scoreMatrix(data, selected)
    for (let i = 0; i < data.indicators.length; i += 1) {
      if (!selected.included[i]) continue
      const scores = matrix.map((row) => row[i])
      const yieldN = usableYield ? usableYield.filter((v, f) => Number.isFinite(v) && Number.isFinite(scores[f])).length : 0
      const yearsN = usableYears ? usableYears.filter((v, f) => Number.isFinite(v) && Number.isFinite(scores[f])).length : 0
      indicators.push({ name: data.indicators[i].displayName,
        yieldRho: usableYield && yieldN >= 30 ? spearman(scores, usableYield) : NaN,
        yearsRho: usableYears && yearsN >= 30 ? spearman(scores, usableYears) : NaN,
        yieldN, yearsN })
    }
  }
  return {
    rows,
    correlations: correlationMatrix(results.map((r) => r.indices)),
    domains: domainContributions(data, selected, results[0]),
    pc1: pc1Contribution(data, selected, results[0]),
    external, management, indicators,
  }
}

function GradeCrossTable({ rowName, colName, rowLabels, colLabels, table }: { rowName: string; colName: string; rowLabels: readonly string[]; colLabels: readonly string[]; table: number[][] }) {
  const n = table.flat().reduce((s, v) => s + v, 0)
  return (
    <div className="fw-matrix-scroll" role="region" aria-label={`등급 교차표: ${rowName} × ${colName}`} tabIndex={0}>
      <table className="fw-matrix validity-table validity-cross">
        <caption className="sr-only">행은 {rowName} 등급, 열은 {colName} 등급, 칸은 포장 수입니다. 대각선이 같은 등급입니다.</caption>
        <thead>
          <tr>
            <th scope="col">{rowName} ↓ / {colName} →</th>
            {colLabels.map((label) => <th key={label} scope="col" className="num">{label}</th>)}
            <th scope="col" className="num">합</th>
          </tr>
        </thead>
        <tbody>
          {table.map((row, i) => (
            <tr key={rowLabels[i]}>
              <th scope="row">{rowLabels[i]}</th>
              {row.map((count, j) => (
                <td key={colLabels[j]} className={`num${i === j ? ' validity-cross__diag' : ''}`}>{count.toLocaleString()}</td>
              ))}
              <td className="num">{row.reduce((s, v) => s + v, 0).toLocaleString()}</td>
            </tr>
          ))}
          <tr>
            <th scope="row">합</th>
            {colLabels.map((label, j) => <td key={label} className="num">{table.reduce((s, r) => s + r[j], 0).toLocaleString()}</td>)}
            <td className="num">{n.toLocaleString()}</td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}

export function ValidityCheck({ data, candidates, comparisonNote, auxiliary }: { data: ShiFields; candidates: ValidityCandidate[]; comparisonNote: string | null; auxiliary?: LocalAuxiliaryEntry | null }) {
  const inRouter = useInRouterContext()
  const [state, setState] = useState<RunState>({ status: 'idle' })
  const referenceYear = new Date().getFullYear()
  const [crossWith, setCrossWith] = useState(1)
  const controller = useRef<AbortController | null>(null)
  const crossId = useId()

  // 비교 대상이 바뀌면 부모가 key를 바꿔 새로 마운트한다 — 사라질 때 진행 중 계산을 멈춘다.
  useEffect(() => () => controller.current?.abort(), [])

  const run = () => {
    controller.current?.abort()
    const ac = new AbortController()
    controller.current = ac
    setState({ status: 'running', done: 0, total: 1 })
    runValidity(data, candidates, ac.signal, (done, total) => {
      if (!ac.signal.aborted) setState({ status: 'running', done, total })
    }, auxiliary ?? null, referenceYear).then(
      (report) => { if (!ac.signal.aborted) setState({ status: 'done', report }) },
      (error: unknown) => {
        if (ac.signal.aborted) return
        setState({ status: 'error', message: error instanceof Error ? error.message : String(error) })
      },
    )
  }
  const cancel = () => {
    controller.current?.abort()
    setState({ status: 'idle' })
  }

  const selected = candidates[0]
  const others = candidates.slice(1)
  const report = state.status === 'done' ? state.report : null
  const crossRow = report?.rows[Math.min(crossWith, report.rows.length - 1)]
  const showYield = report?.external[0]?.yield?.status === 'ok'
  const showYears = report?.external[0]?.years?.status === 'ok'
  const showManagement = report?.management.some((row) => row.check.status === 'ok') ?? false
  const skippedExternal = report ? [
    ...(report.external[0]?.yield?.status === 'skipped' ? [`생산량: ${report.external[0].yield.n < 30 ? `n=${report.external[0].yield.n}로 표본이 적어 생략` : report.external[0].yield.reason}`] : []),
    ...(report.external[0]?.years?.status === 'skipped' ? [`유기 경과연수: ${report.external[0].years.n < 30 ? `n=${report.external[0].years.n}로 표본이 적어 생략` : report.external[0].years.reason}`] : []),
    ...report.management.filter((row) => row.name === selected.name && row.check.status === 'skipped').map((row) => `${MANAGEMENT_NAME[row.role]}: ${row.check.status === 'skipped' ? row.check.reason : ''}`),
  ] : []

  return (
    <section className="content-panel validity" aria-labelledby="validity-title">
      <SectionHeader id="validity-title" title="타당성 점검"
        description={`지금 고른 평가체계(${selected.name})를 같은 자료에서 다른 체계와 비교하고, 측정 오차·가중 방식에 결과가 얼마나 흔들리는지 봅니다.`} />
      {inRouter && <p><Link to="../compare" style={{ display: 'inline-flex', minHeight: 44, alignItems: 'center' }}>연구진 확정 지표 10개 · 함수 비교</Link></p>}
      <p className="shi-grades__caption">이 점검은 체계 사이의 내부 일치도와 민감도입니다. 독립 외부 준거와의 관계가 아니므로 예측 타당성이나 어느 체계가 옳은지를 판정하지 않습니다.</p>
      {comparisonNote ? <p className="assess-pick__note">{comparisonNote}</p> : null}
      <div className="validity-run">
        {state.status === 'running' ? (
          <>
            <progress className="validity-run__bar" max={state.total} value={state.done} aria-label="타당성 점검 진행" />
            <span role="status" className="validity-run__status">계산 중 {Math.round((state.done / Math.max(1, state.total)) * 100)}%</span>
            <button type="button" className="button button--secondary" onClick={cancel}>중단</button>
          </>
        ) : (
          <button type="button" className="button button--primary" onClick={run}>
            {report ? '다시 점검' : '타당성 점검 실행'}
          </button>
        )}
        <span className="validity-run__hint">비교 {candidates.length}개 체계 · 측정 안정성 CV {STABILITY_CVS.map((v) => `${v * 100}%`).join('·')} 각 {STABILITY_REPS}회(시드 {STABILITY_SEED})</span>
      </div>
      {state.status === 'error' ? <Callout tone="destructive" title="점검을 마치지 못했습니다">{state.message}</Callout> : null}

      {report ? (
        <div className="validity-body">
          <h3 className="validity-h">체계별 분포와 순위·등급 일치(기준: {selected.name})</h3>
          <div className="fw-matrix-scroll" role="region" aria-label="체계별 분포와 일치도 표" tabIndex={0}>
            <table className="fw-matrix validity-table">
              <thead>
                <tr>
                  <th scope="col">평가체계</th>
                  <th scope="col" className="num">평균</th>
                  <th scope="col" className="num">중앙값</th>
                  <th scope="col" className="num">사분위</th>
                  <th scope="col">등급 분포(낮음→높음)</th>
                  <th scope="col" className="num">Spearman ρ</th>
                  <th scope="col" className="num">같은 등급</th>
                  <th scope="col" className="num">±1 등급</th>
                  <th scope="col" className="num">κ</th>
                  <th scope="col" className="num">평균 차이</th>
                  <th scope="col" className="num">중앙값 차이</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map((row, i) => (
                  <tr key={row.candidate.id}>
                    <th scope="row">{row.candidate.name}{i === 0 ? ' (기준)' : ''}</th>
                    <td className="num">{num(row.summary.mean, 1)}</td>
                    <td className="num">{num(row.summary.median, 1)}</td>
                    <td className="num">{num(row.summary.p25, 1)}–{num(row.summary.p75, 1)}</td>
                    <td className="validity-dist">
                      {row.summary.grades.map((count, g) => `${gradeLabels(row.candidate.settings)[g]} ${pct(count / Math.max(1, row.summary.n))}`).join(' · ')}
                    </td>
                    <td className="num">{i === 0 ? '—' : num(row.vsSelected.rho, 3)}</td>
                    <td className="num">{i === 0 ? '—' : pct(row.vsSelected.agreement.exact, 1)}</td>
                    <td className="num">{i === 0 ? '—' : pct(row.vsSelected.agreement.withinOne, 1)}</td>
                    <td className="num">{i === 0 ? '—' : num(row.vsSelected.agreement.kappa, 3)}</td>
                    <td className="num">{i === 0 ? '—' : signed(row.vsSelected.meanDiff)}</td>
                    <td className="num">{i === 0 ? '—' : signed(row.vsSelected.medianDiff)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="shi-grades__caption">ρ는 포장 순위의 Spearman 상관(동순위 평균 순위), κ는 Cohen κ(가중 없음)입니다. 차이는 비교 체계 − 기준이며 등급 이름은 체계마다 다를 수 있어 낮은 등급부터 같은 자리끼리 비교합니다.</p>

          {others.length > 0 && crossRow ? (
            <>
              <h3 className="validity-h">등급 교차표({GRADE_COUNT}×{GRADE_COUNT})</h3>
              <label className="validity-select" htmlFor={crossId}>
                <span>비교 체계</span>
                <select id={crossId} className="assess-pick__select" value={crossWith} onChange={(e) => setCrossWith(Number(e.target.value))}>
                  {report.rows.slice(1).map((row, k) => <option key={row.candidate.id} value={k + 1}>{row.candidate.name}</option>)}
                </select>
              </label>
              <GradeCrossTable rowName={selected.name} colName={crossRow.candidate.name}
                rowLabels={gradeLabels(selected.settings)} colLabels={gradeLabels(crossRow.candidate.settings)} table={crossRow.vsSelected.agreement.table} />
            </>
          ) : null}

          {report.rows.length > 1 ? (
            <>
              <h3 className="validity-h">체계 사이 순위 상관(Spearman ρ)</h3>
              <div className="fw-matrix-scroll" role="region" aria-label="체계 사이 순위 상관 행렬" tabIndex={0}>
                <table className="fw-matrix validity-table">
                  <thead>
                    <tr>
                      <th scope="col">평가체계</th>
                      {report.rows.map((row) => <th key={row.candidate.id} scope="col" className="num">{row.candidate.name}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {report.rows.map((row, i) => (
                      <tr key={row.candidate.id}>
                        <th scope="row">{row.candidate.name}</th>
                        {report.correlations[i].map((rho, j) => <td key={report.rows[j].candidate.id} className="num">{num(rho, 3)}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}

          <h3 className="validity-h">측정 안정성(원값 곱셈 정규 오차, Monte Carlo {STABILITY_REPS}회)</h3>
          <div className="fw-matrix-scroll" role="region" aria-label="측정 안정성 표" tabIndex={0}>
            <table className="fw-matrix validity-table">
              <thead>
                <tr>
                  <th scope="col" rowSpan={2}>평가체계</th>
                  {STABILITY_CVS.map((cv) => <th key={cv} scope="colgroup" colSpan={3} className="num">CV {cv * 100}%</th>)}
                </tr>
                <tr>
                  {STABILITY_CVS.flatMap((cv) => [
                    <th key={`${cv}-r`} scope="col" className="num">등급 변경률</th>,
                    <th key={`${cv}-i`} scope="col" className="num">95% 범위</th>,
                    <th key={`${cv}-d`} scope="col" className="num">평균 |ΔSHI|</th>,
                  ])}
                </tr>
              </thead>
              <tbody>
                {report.rows.map((row) => (
                  <tr key={row.candidate.id}>
                    <th scope="row">{row.candidate.name}</th>
                    {row.stability.flatMap((s) => [
                      <td key={`${s.cv}-r`} className="num">{pct(s.changeRate.mean, 1)}</td>,
                      <td key={`${s.cv}-i`} className="num">{pct(s.changeRate.p2_5, 1)}–{pct(s.changeRate.p97_5, 1)}</td>,
                      <td key={`${s.cv}-d`} className="num">{num(s.meanAbsDiff, 2)}</td>,
                    ])}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="shi-grades__caption">모든 지표 원값에 x·(1 + CV·z), z ~ N(0,1)을 독립으로 곱해 같은 체계로 다시 계산했습니다(원자료는 바꾸지 않음). 등급 변경률은 기준 계산과 등급이 달라진 포장 비율의 반복 평균, 95% 범위는 반복 사이 2.5–97.5백분위, |ΔSHI|는 포장별 절대 차이의 평균입니다. 실제 측정 오차의 크기·구조는 지표마다 다르므로 가정한 CV에서의 민감도로만 읽습니다.</p>

          <h3 className="validity-h">가중 방식 민감도(균등 vs 고정)</h3>
          <div className="fw-matrix-scroll" role="region" aria-label="가중 방식 민감도 표" tabIndex={0}>
            <table className="fw-matrix validity-table">
              <thead>
                <tr>
                  <th scope="col">평가체계</th>
                  <th scope="col" className="num">Spearman ρ</th>
                  <th scope="col" className="num">같은 등급</th>
                  <th scope="col" className="num">±1 등급</th>
                  <th scope="col" className="num">평균 차이(고정 − 균등)</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map((row) => (
                  <tr key={row.candidate.id}>
                    <th scope="row">{row.candidate.name}</th>
                    {row.weights && row.candidate.settings.integration === 'additive' ? (
                      <>
                        <td className="num">{num(row.weights.rho, 3)}</td>
                        <td className="num">{pct(row.weights.agreement.exact, 1)}</td>
                        <td className="num">{pct(row.weights.agreement.withinOne, 1)}</td>
                        <td className="num">{signed(row.weights.meanDiff)}</td>
                      </>
                    ) : (
                      <td colSpan={4}>{row.candidate.settings.integration !== 'additive'
                        ? '통합이 단순가법이 아니라 가중이 지수에 쓰이지 않습니다.'
                        : '고른 지표 중 고정 가중(농과원 재-PCA)이 없는 지표가 있어 계산하지 않습니다.'}</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="shi-grades__caption">같은 점수·통합·등급 경계에서 가중만 바꿉니다. 고정 가중은 농과원 재-PCA 가중을 고른 지표 안에서 합 1로 맞춘 값입니다.</p>

          <h3 className="validity-h">영역·PC1 기여({selected.name})</h3>
          {report.domains ? (
            <div className="fw-matrix-scroll" role="region" aria-label="영역 기여 표" tabIndex={0}>
              <table className="fw-matrix validity-table">
                <thead>
                  <tr>
                    <th scope="col">영역</th>
                    <th scope="col" className="num">영역 가중</th>
                    <th scope="col" className="num">평균 몫</th>
                    <th scope="col" className="num">분산 몫</th>
                  </tr>
                </thead>
                <tbody>
                  {report.domains.map((d) => (
                    <tr key={d.domain}>
                      <th scope="row">{domainLabel(d.domain)}</th>
                      <td className="num">{pct(d.weight, 1)}</td>
                      <td className="num">{pct(d.meanShare, 1)}</td>
                      <td className="num">{pct(d.varianceShare, 1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="assess-pick__note">통합이 단순가법이 아니라 SHI를 영역으로 나눌 수 없어 영역 기여를 계산하지 않습니다.</p>}
          {report.domains ? <p className="shi-grades__caption">평균 몫 = 영역 부분합 평균 / SHI 평균, 분산 몫 = cov(영역 부분합, SHI) / var(SHI). 둘 다 합이 100%이며 분산 몫은 음수일 수 있습니다.</p> : null}
          {report.pc1 ? (
            <p className="validity-pc1">고른 지표 점수의 PC1 설명분산 {pct(report.pc1.varianceRatio, 1)} · SHI와 PC1 점수의 Spearman ρ {num(report.pc1.rho, 3)}
              <span className="validity-pc1__loadings"> · 적재량 {report.pc1.loadings.map((l) => `${l.displayName} ${num(l.loading, 2)}`).join(', ')}</span>
            </p>
          ) : <p className="assess-pick__note">고른 지표가 2개 미만이거나 변동이 없는 지표가 있어 PC1 기여를 계산하지 않습니다.</p>}

          {(showYield || showYears || showManagement || skippedExternal.length > 0) ? <>
            {(showYield || showYears) ? <>
              <h3 className="validity-h">외부 준거(자동 인식된 내 파일 열)</h3>
              <div className="fw-matrix-scroll" role="region" aria-label="외부 준거 상관 표" tabIndex={0}>
                <table className="fw-matrix validity-table">
                  <thead><tr><th scope="col">평가체계</th><th scope="col">준거</th><th scope="col" className="num">유효 표본 n</th><th scope="col" className="num">Spearman ρ</th><th scope="col" className="num">순열 p(양측)</th></tr></thead>
                  <tbody>{report.external.flatMap((row) => ([
                    { label: '생산량(작물 안 순위 백분위)', check: showYield ? row.yield : null },
                    { label: `유기 경과연수(${auxiliary?.harvestYear ? '수확·조사연도' : referenceYear} − 인증연도)`, check: showYears ? row.years : null },
                  ]).filter((entry) => entry.check?.status === 'ok').map(({ label, check }) => <tr key={`${row.name}-${label}`}>
                    <th scope="row">{row.name}</th><td>{label}</td><td className="num">{check?.n}</td>
                    <td className="num">{check?.status === 'ok' ? num(check.rho, 3) : '—'}</td>
                    <td className="num">{check?.status === 'ok' ? num(check.p, 4) : '—'}</td>
                  </tr>))}</tbody>
                </table>
              </div>
              {report.indicators.length > 0 ? <>
                <h4 className="validity-h">지표별 점수와 외부 준거의 순위 상관(선택 체계)</h4>
                <div className="fw-matrix-scroll" role="region" aria-label="지표별 외부 준거 상관 표" tabIndex={0}>
                  <table className="fw-matrix validity-table">
                    <thead><tr><th scope="col">지표</th>{showYield ? <th scope="col" className="num">생산량 n / ρ</th> : null}{showYears ? <th scope="col" className="num">유기 경과연수 n / ρ</th> : null}</tr></thead>
                    <tbody>{report.indicators.map((entry) => <tr key={entry.name}><th scope="row">{entry.name}</th>
                      {showYield ? <td className="num">{entry.yieldN} / {num(entry.yieldRho, 3)}</td> : null}
                      {showYears ? <td className="num">{entry.yearsN} / {num(entry.yearsRho, 3)}</td> : null}
                    </tr>)}</tbody>
                  </table>
                </div>
              </> : null}
              <p className="shi-grades__caption">생산량은 인식된 kg/ha를 10으로 나누어 kg/10a로 환산하고 작물별 15포장 이상에서만 순위 백분위를 계산했습니다. 수확·조사연도가 있으면 인증연도와의 차이를 사용하고, 없으면 올해({referenceYear})를 기준으로 합니다. 순열 2,000회·고정 시드 2000.</p>
            </> : null}
            {showManagement ? <>
              <h3 className="validity-h">관리 이력과 SHI 평균 차이</h3>
              <div className="fw-matrix-scroll" role="region" aria-label="관리 이력 비교 표" tabIndex={0}>
                <table className="fw-matrix validity-table">
                  <thead><tr><th scope="col">평가체계</th><th scope="col">관리 항목</th><th scope="col" className="num">n</th><th scope="col">범주별 SHI 평균(n)</th><th scope="col" className="num">최대−최소</th><th scope="col" className="num">순열 p</th></tr></thead>
                  <tbody>{report.management.filter((row) => row.check.status === 'ok').map((row) => <tr key={`${row.name}-${row.role}`}>
                    <th scope="row">{row.name}</th><td>{MANAGEMENT_NAME[row.role]}</td><td className="num">{row.check.n}</td>
                    <td>{row.check.status === 'ok' ? row.check.groups.map((g) => `${g.name} ${num(g.mean, 1)} (${g.n})`).join(' · ') : '—'}</td>
                    <td className="num">{row.check.status === 'ok' ? num(row.check.difference, 2) : '—'}</td>
                    <td className="num">{row.check.status === 'ok' ? num(row.check.p, 4) : '—'}</td>
                  </tr>)}</tbody>
                </table>
              </div>
              <p className="shi-grades__caption">있음/없음 또는 범주별 평균 차이(최대−최소)를 보고, 관리 분류를 섞은 순열 2,000회·고정 시드 2000의 p를 계산했습니다. 인과가 아닌 연관입니다.</p>
            </> : null}
            {skippedExternal.map((reason) => <p key={reason} className="assess-pick__note">{reason}</p>)}
            {(showYield || showYears) ? <p className="shi-grades__caption">표본 수와 범주 구성이 충분한 항목만 표시합니다. 순위 상관·평균 차이는 인과 효과나 예측 타당성 확증이 아닙니다. 보조 값은 이 탭 메모리에서만 쓰고 저장·내보내기·서버 전송하지 않습니다.</p> : null}
          </> : null}

        </div>
      ) : null}
    </section>
  )
}
