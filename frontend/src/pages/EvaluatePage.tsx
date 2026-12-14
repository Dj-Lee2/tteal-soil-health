import { useEffect, useMemo, useState, type ChangeEvent } from 'react'
import { Link } from 'react-router'
import { Download, Printer } from 'lucide-react'
import { PageHeader, Button, Section, StatCard, SegmentedControl } from '../ui'
import { SOIL_SYSTEMS, type SoilSystem } from '../context/SoilSystemContext'
import { getPublicShiFields } from '../api/client'
import { normalizeShiFields, gradeLabels, type ShiFields } from '../observed/shi-recompute'
import { StatusBadge } from '../components/States'
import { evaluationFrameworks, FRAMEWORK_STATUS_LABEL, confirmedFrameworks, type PresetId } from '../observed/preset-registry'
import { evaluateConfirmed, evaluationCsv, requiredColumns, type EvaluationReport } from '../observed/confirmed-evaluation'
import { inspectEvaluationCsv, type EvaluationImport } from '../workspace/csv-import'
import { inspectEvaluationXlsx } from '../workspace/xlsx-import'
import { decodeCsvBytes } from '../workspace/text-decode'
import { matchManagementOptions } from '../observed/management-options'
import './EvaluatePage.css'

const PAGE_SIZE = 50
const format = (value: number) => Number.isFinite(value) ? value.toFixed(1) : '—'
const formatMeasurement = (value: number) => Number.isFinite(value) ? String(Number(value.toPrecision(4))) : '—'

function GradeBar({ counts, labels }: { counts: number[]; labels: readonly string[] }) {
  const total = counts.reduce((sum, count) => sum + count, 0)
  return <div className="eval-grade" role="img" aria-label={labels.map((label, i) => `${label} ${counts[i]}개`).join(', ')}>
    <div className="eval-grade__track">{counts.map((count, i) => <span key={labels[i]} className={`eval-grade__segment eval-grade__segment--${i + 1}`} style={{ width: `${total ? count / total * 100 : 0}%` }} />)}</div>
    <div className="eval-grade__legend" aria-hidden="true">{labels.map((label, i) => <span key={label}>{label} {counts[i]}</span>)}</div>
  </div>
}

function GroupTable({ title, groups, labels }: { title: string; groups: NonNullable<EvaluationReport['byRegion']>; labels: readonly string[] }) {
  return <Section title={title}><div className="fw-matrix-scroll" role="region" aria-label={`${title} 표`} tabIndex={0}>
    <table className="fw-matrix"><thead><tr><th scope="col">{title === '권역별 요약' ? '권역' : '작물'}</th><th scope="col">포장 수</th><th scope="col">SHI 평균</th><th scope="col">등급 분포</th></tr></thead>
      <tbody>{groups.map(({ name, summary }) => <tr key={name}><th scope="row">{name}</th><td>{summary.n}</td><td>{format(summary.mean)}</td><td><GradeBar counts={summary.grades} labels={labels} /></td></tr>)}</tbody>
    </table>
  </div></Section>
}

function EvaluationResults({ report, onReset }: { report: EvaluationReport; onReset: () => void }) {
  const [sort, setSort] = useState<'number' | 'asc' | 'desc'>('number')
  const [grade, setGrade] = useState('all')
  const [page, setPage] = useState(0)
  const labels = gradeLabels(report.settings)
  const rows = useMemo(() => report.plots.filter((plot) => grade === 'all' || plot.grade === grade).sort((a, b) => sort === 'number' ? a.number - b.number : sort === 'asc' ? a.shi - b.shi || a.number - b.number : b.shi - a.shi || a.number - b.number), [report, sort, grade])
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
  const visible = rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
  const exportCsv = () => {
    const blob = new Blob([evaluationCsv(report)], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a'); a.href = url; a.download = '평가체계-결과.csv'; a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return <div className="eval-results">
    <PageHeader title="평가 결과" description={`${report.framework.name} · ${report.framework.status === 'candidate' ? '확정 전 후보' : '확정'}`} actions={<><Button onClick={onReset}>자료 바꾸기</Button><Button onClick={exportCsv}><Download size={16} aria-hidden="true" /> CSV</Button><Button onClick={() => window.print()}><Printer size={16} aria-hidden="true" /> 인쇄·PDF</Button></>} />
    <div className="eval-stats"><StatCard label="평가한 포장" value={`${report.summary.n}개${report.excluded.length ? ` · 제외 ${report.excluded.length}개` : ''}`} /><StatCard label="SHI 평균" value={format(report.summary.mean)} /><StatCard label="SHI 중앙값" value={format(report.summary.median)} /></div>
    {!report.provided && (report.unitWarnings.length > 0 || report.outsideWarnings.length > 0 || report.excluded.length > 0) && <Section title="확인할 값">
      {report.unitWarnings.map((warning) => <p key={warning.name}>{warning.name}: 열 이름의 단위 {warning.found}는 기준 단위 {warning.expected}와 다릅니다. 값은 변환하지 않았습니다.</p>)}
      {report.outsideWarnings.map((warning) => <p key={warning.name}>{warning.name}: 제공 자료 관측 범위 밖 {warning.plots.length}칸 ({warning.plots.map((plot) => plot.name ?? `${plot.number}행`).join(' · ')})</p>)}
      {report.excluded.length > 0 && <a href="#eval-excluded">제외 {report.excluded.length}개 · 평가하지 못한 포장</a>}
    </Section>}
    <Section title="등급 분포"><GradeBar counts={report.summary.grades} labels={labels} /></Section>
    <Section title="가장 흔한 취약 지표"><ol className="eval-weak">{report.frequentWeak.map(({ name, count }) => <li key={name}>{name} · {count}포장</li>)}</ol></Section>
    {report.external && <Section title="외부 준거 연관"><div className="eval-external">{([['생산량', report.external.yield], ['유기 경과연수', report.external.years]] as const).map(([name, check]) => check && <p key={name}>{name}: {check.status === 'ok' ? `Spearman ρ ${check.rho.toFixed(3)} · n=${check.n} · 순열 p=${check.p.toFixed(4)}` : `n=${check.n} · ${check.reason}`}</p>)}</div></Section>}
    {report.byRegion && <GroupTable title="권역별 요약" groups={report.byRegion} labels={labels} />}
    {report.byCrop && <GroupTable title="작물별 요약" groups={report.byCrop} labels={labels} />}
    <Section title="포장별 평가" actions={<div className="eval-filters"><label>정렬 <select value={sort} onChange={(e) => { setSort(e.target.value as typeof sort); setPage(0) }}><option value="number">행 번호</option><option value="asc">SHI 낮은 순</option><option value="desc">SHI 높은 순</option></select></label><label>등급 <select value={grade} onChange={(e) => { setGrade(e.target.value); setPage(0) }}><option value="all">전체</option>{labels.map((label) => <option key={label} value={label}>{label}</option>)}</select></label></div>}>
      <div className="fw-matrix-scroll eval-table-scroll" role="region" aria-label="포장별 평가 표" tabIndex={0}><table className="fw-matrix eval-table"><thead><tr><th scope="col">포장</th><th scope="col">SHI</th><th scope="col">등급</th>{report.indicators.map((ind) => <th key={ind.key} scope="col">{ind.displayName}</th>)}<th scope="col">취약 지표</th><th scope="col">관리 방향</th></tr></thead>
        <tbody>{visible.map((plot) => <tr key={plot.number}><th scope="row"><details className="eval-detail"><summary>{plot.name ?? `${plot.number}행`}{plot.outside.length > 0 && <> <StatusBadge tone="amber">확인</StatusBadge></>}</summary><div className="eval-detail__body"><strong>{plot.name ?? `${plot.number}행`} · SHI {format(plot.shi)} · {plot.grade}</strong>{plot.outside.length > 0 && <p>확인할 값: {plot.outside.join(' · ')}</p>}<ul className="diagnosis-step-list">{plot.details.map((d) => <li key={d.indicator.key}><strong>{d.indicator.displayName}</strong> · {formatMeasurement(d.value)} · {format(d.score)}점 · {d.band}{d.direction === 'in_range' ? ' · 적정범위' : d.score < 100 ? ` · ${d.direction === 'high' ? '높은 값' : '낮은 값'}` : ''}</li>)}</ul><p>관리 방향: {plot.weak.flatMap((name) => { const d = plot.details.find((item) => item.indicator.displayName === name)!; return matchManagementOptions(d.indicator.key, d.direction === 'high' ? 'high' : 'low').slice(0, 1).map((o) => `${o.label} — ${o.actions[0] ?? ''}`) }).join(' · ') || '연결된 관리 후보 없음'}</p></div></details></th><td>{format(plot.shi)}</td><td>{plot.grade}</td>{plot.scores.map((score, i) => <td key={report.indicators[i].key}>{report.settings.preset === 'nias-v1' ? score.toFixed(0) : format(score)}</td>)}<td>{plot.weak.join(' · ') || '—'}</td><td>{plot.management}</td></tr>)}</tbody>
      </table></div>
      <table className="eval-print-table"><thead><tr><th scope="col">포장</th><th scope="col">SHI</th><th scope="col">등급</th><th scope="col">지표 점수</th><th scope="col">취약 지표</th><th scope="col">관리 방향</th></tr></thead><tbody>{report.plots.map((plot) => <tr key={plot.number}><th scope="row">{plot.name ?? `${plot.number}행`}{plot.outside.length > 0 && ` · 확인: ${plot.outside.join(' · ')}`}</th><td>{format(plot.shi)}</td><td>{plot.grade}</td><td>{plot.scores.map((score, i) => `${report.indicators[i].displayName} ${report.settings.preset === 'nias-v1' ? score.toFixed(0) : format(score)}`).join(' · ')}</td><td>{plot.weak.join(' · ') || '—'}</td><td>{plot.management}</td></tr>)}</tbody></table>
      <div className="eval-pages"><span>{rows.length}포장 · {page + 1}/{pages}쪽</span><Button disabled={page === 0} onClick={() => setPage((n) => n - 1)}>이전</Button><Button disabled={page + 1 >= pages} onClick={() => setPage((n) => n + 1)}>다음</Button></div>
    </Section>
    {report.excluded.length > 0 && <Section title={`평가하지 못한 포장 ${report.excluded.length}개`}><ul id="eval-excluded" className="eval-excluded">{report.excluded.map((row) => <li key={row.number}>{row.name ?? `${row.number}행`}: {row.missing.join(' · ')}</li>)}</ul></Section>}
    <p className="eval-boundary">측정법과 단위가 평가체계 기준과 같은 자료에 적용합니다. 관리 방향은 검토 후보이며 효과 판정이 아닙니다.</p>
  </div>
}

export function EvaluatePage() {
  const [landUse, setLandUse] = useState<SoilSystem>('upland')
  const [source, setSource] = useState<'provided' | 'upload'>('provided')
  const [input, setInput] = useState<EvaluationImport | null>(null)
  const [template, setTemplate] = useState<ShiFields | null>(null)
  const [selected, setSelected] = useState<PresetId | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const options = evaluationFrameworks(landUse)
  useEffect(() => {
    let live = true
    setTemplate(null); setInput(null); setSelected(null); setError('')
    if (!options.length) return
    setLoading(true)
    void getPublicShiFields(undefined, SOIL_SYSTEMS[landUse].shiArtifactPath).then((payload) => { if (live) {
      const data = normalizeShiFields(payload)
      setTemplate(data)
      if (source === 'provided') setInput({ landUse, keys: data.indicators.map((i) => i.key), rows: data.rawValues.map((values, index) => ({ number: index + 1, name: null, region: data.regions[index], crop: null, values, invalid: [], yield: null, certificationYear: null, harvestYear: null, texture: data.textures?.[index] ?? null })), regionColumn: '권역', cropColumn: null, yieldColumn: null, yearColumn: null })
    }}).catch(() => { if (live) setError('제공 기준 자료를 불러올 수 없습니다.') }).finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [landUse, source])
  const active = options.some((option) => option.id === selected) ? selected : options[0]?.id as PresetId | undefined
  const framework = options.find((option) => option.id === active)
  const missing = framework && input && template ? requiredColumns(input, framework, template) : []
  const evaluation = useMemo(() => {
    if (!framework || !input || !template || missing?.length) return { report: null, failure: '' }
    try { return { report: evaluateConfirmed(input, framework, template, source === 'provided'), failure: '' } }
    catch (reason) { return { report: null, failure: reason instanceof Error ? reason.message : '자료를 평가하지 못했습니다.' } }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [framework, input, template, source])
  const report = evaluation.report
  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    setInput(null); setError('')
    try {
      const extension = file.name.split('.').pop()?.toLowerCase()
      if (!['csv', 'tsv', 'txt', 'xlsx'].includes(extension ?? '')) throw new Error('CSV 또는 .xlsx 파일을 선택해 주세요.')
      if (file.size > (extension === 'xlsx' ? 5 : 2) * 1024 * 1024) throw new Error(extension === 'xlsx' ? '엑셀 파일은 5MB 이하만 처리할 수 있습니다.' : 'CSV 파일은 2MB 이하만 처리할 수 있습니다.')
      const bytes = await file.arrayBuffer()
      setInput(extension === 'xlsx' ? inspectEvaluationXlsx(bytes, landUse) : inspectEvaluationCsv(decodeCsvBytes(bytes).text, landUse))
    } catch (reason) { setError(reason instanceof Error ? reason.message : '파일을 읽지 못했습니다.') }
    event.target.value = ''
  }
  return <div className="observed-page shi-page eval-page">
    <PageHeader title={confirmedFrameworks(landUse).length ? '확정 평가체계로 평가' : '평가체계로 평가'} description="자료 → 평가체계 → 결과" />
    <Section title="1 자료"><SegmentedControl label="자료 출처" value={source} options={[{ key: 'provided', label: '제공 자료' }, { key: 'upload', label: '내 파일' }]} onChange={setSource} />
      <SegmentedControl label="토지이용" value={landUse} options={[{ key: 'upland', label: '밭' }, { key: 'paddy', label: '논' }]} onChange={setLandUse} />
      {source === 'upload' && <><label className="button button--secondary eval-file"><span>CSV·xlsx 파일 선택</span><input type="file" accept=".csv,.tsv,.txt,.xlsx" onChange={(event) => { void onFile(event) }} /></label><p>올린 파일은 이 브라우저 안에서만 계산하며 서버로 전송하지 않습니다.</p></>}
      {source === 'provided' && <p>{SOIL_SYSTEMS[landUse].label} 제공 자료 · {input?.rows.length ?? '—'}포장</p>}
      {source === 'upload' && input && <><p>인식한 지표 {input.keys.length}개 · {input.rows.length}행</p>{input.locationColumns?.length ? <><p>위치 열({input.locationColumns.join(' · ')})은 값이 저장되지 않습니다.</p>{input.locationColumns.includes('경도') && <p>위치 좌표로 보여 분석에서 제외했습니다. 토양 경도라면 열 이름을 '토양 경도' 또는 '경도(kg/cm²)'로 바꿔 주세요.</p>}</> : null}</>}
    </Section>
    <Section title="2 평가체계">{options.length === 0 ? <p>논 평가체계는 아직 없습니다. <Link to="/new">평가체계 만들기</Link></p> : <>
      {options.length === 1 && options[0].status === 'confirmed' ? <p>{options[0].name} · 확정</p> : <div className="eval-options" role="group" aria-label="평가체계 후보">{options.map((option) => <Button key={option.id} variant={active === option.id ? 'primary' : 'secondary'} aria-pressed={active === option.id} onClick={() => setSelected(option.id as PresetId)}><strong>{option.name}</strong><span>{option.scoring.description}</span><small>{FRAMEWORK_STATUS_LABEL[option.status]}</small></Button>)}</div>}
      {missing && missing.length > 0 && <p role="alert">필요한 지표 열 없음: {missing.join(' · ')}</p>}
    </>}</Section>
    {loading && <p role="status">자료를 읽는 중입니다.</p>}
    {(error || evaluation.failure) && <p role="alert">{error || evaluation.failure}</p>}
    {report && <EvaluationResults key={`${landUse}-${source}-${active}`} report={report} onReset={() => { setSource('upload'); setInput(null) }} />}
    {!report && !error && !evaluation.failure && options.length > 0 && <Section title="3 결과"><p>{source === 'upload' ? '파일을 선택하면 결과가 표시됩니다.' : '자료를 읽는 중입니다.'}</p></Section>}
    <p className="eval-diagnosis-link"><Link to="/projects/observed-upland/diagnosis">내 포장 진단</Link></p>
  </div>
}
