import { useMemo, useRef, useState, type ChangeEvent } from 'react'
import { Link } from 'react-router'
import { PageHeader, Section, Button } from '../ui'
import { PageSkeleton } from '../components/States'
import { useWorkingFramework } from '../context/WorkingFrameworkContext'
import { useProjectDataset } from '../workspace/ProjectDatasetContext'
import { getLocalAuxiliary, MANAGEMENT_ROLES } from '../workspace/auxiliary'
import { compareAll, compareOne, compareCsv, curveScoreAt, defaultCompareConfigs, invalidRule, TEN_KEYS, type CompareBasis, type CompareConfig, type CompareCurve, type WeakRule } from '../observed/function-compare'
import { ScoringCurve } from '../components/scoring/ScoringCurve'
import { niasSettings } from '../observed/nias-preset'
import { externalCorrelation, managementDifference, managementLabels, organicYearsAtHarvest, perturbFields, withinGroupPercentiles } from '../observed/validation'
import { normalizeShiFields, type ShiFields } from '../observed/shi-recompute'
import referencePayload from '../../public/shi-fields-v0.1.json'
import './FunctionComparePage.css'

const reference = normalizeShiFields(referencePayload)
const fmt = (v: number, d = 2) => Number.isFinite(v) ? v.toFixed(d) : '—'
const PCT = (v: number) => `${fmt(v * 100, 1)}%`
const CURVES: [CompareCurve, string][] = [['step', '그림 1 계단'], ['linear', '선형'], ['cnd', 'CND'], ['log-cnd', '로그 CND']]
const BASES: [CompareBasis, string][] = [['literature', '문헌 절대'], ['cohort', '전체 분포'], ['texture', '토성 묶음별 분포']]
const WEAK: [WeakRule, string][] = [['lte40', '40점 이하'], ['lt40', '40점 미만'], ['lte20', '20점 이하']]
const storageKey = (id: string) => `soil-function-compare-v1:${id}`
function validConfigs(value: unknown): value is CompareConfig[] {
  if (!Array.isArray(value) || value.length < 2 || value.length > 4 || new Set(value.map((item) => item?.id)).size !== value.length) return false
  return value.every((item) => item && typeof item.id === 'string' && item.id.length > 0 && item.id.length <= 80 && typeof item.name === 'string' && item.name.length > 0 && item.name.length <= 80 && ['equal', 'fixed'].includes(item.weighting) && WEAK.some(([v]) => v === item.weak) && item.rules && typeof item.rules === 'object' && TEN_KEYS.every((key) => {
    const ind = reference.indicators.find((i) => i.key === key)!
    return item.rules[key] && CURVES.some(([v]) => v === item.rules[key].curve) && BASES.some(([v]) => v === item.rules[key].basis) && !invalidRule(ind, item.rules[key])
  }))
}
function restorePreset(config: CompareConfig): CompareConfig {
  const originals = defaultCompareConfigs(reference)
  const original = originals.find((item) => item.preset === config.preset)
  const base = originals.find((item) => item.preset === (config.basePreset ?? config.preset))
  return { ...config, basePreset: base?.preset, preset: original && JSON.stringify(original.rules) === JSON.stringify(config.rules) && original.weighting === config.weighting && original.weak === config.weak ? original.preset : undefined }
}
function load(id: string): CompareConfig[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(storageKey(id)) ?? 'null')
    if (validConfigs(parsed)) return parsed.map(restorePreset)
  } catch { /* Older or malformed local state is left untouched; defaults are used. */ }
  return defaultCompareConfigs(reference)
}
function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a'); a.href = url; a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
function ConfigEditor({ config, data, update, duplicate, remove }: { config: CompareConfig; data: ShiFields; update: (value: CompareConfig) => void; duplicate: () => void; remove: () => void }) {
  const [expanded, setExpanded] = useState(() => window.matchMedia('(min-width: 641px)').matches)
  const changeRule = (key: string, rule: Partial<CompareConfig['rules'][string]>) => update({ ...config, preset: undefined, rules: { ...config.rules, [key]: { ...config.rules[key], ...rule } } })
  return <details className="compare-editor" open={expanded} onToggle={(e) => setExpanded(e.currentTarget.open)}><summary>{config.name}</summary>
    <div className="compare-editor__top"><label>구성 이름 <input value={config.name} onChange={(e) => update({ ...config, name: e.target.value })} /></label>
      <label>가중 <select value={config.weighting} onChange={(e) => update({ ...config, preset: undefined, weighting: e.target.value as CompareConfig['weighting'] })}><option value="equal">균등</option><option value="fixed">v1 고정(재-PCA)</option></select></label>
      <label>취약 기준 <select value={config.weak} onChange={(e) => update({ ...config, weak: e.target.value as WeakRule })}>{WEAK.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <Button onClick={duplicate}>복제</Button><Button onClick={remove}>제거</Button></div>
    <div className="fw-matrix-scroll" role="region" aria-label={`${config.name} 지표별 함수·기준`} tabIndex={0}><table className="fw-matrix"><thead><tr><th scope="col">지표</th><th scope="col">함수</th><th scope="col">기준</th></tr></thead><tbody>{TEN_KEYS.map((key) => {
      const ind = reference.indicators.find((i) => i.key === key)!
      const rule = config.rules[key]
      return <tr key={key}><th scope="row">{ind.displayName}</th><td><select aria-label={`${ind.displayName} 함수`} value={rule.curve} onChange={(e) => changeRule(key, { curve: e.target.value as CompareCurve, basis: e.target.value === 'step' ? 'cohort' : rule.basis })}>{CURVES.map(([value, label]) => <option key={value} value={value} disabled={Boolean(invalidRule(ind, { ...rule, curve: value, basis: value === 'step' ? 'cohort' : rule.basis }))}>{label}</option>)}</select></td>
        <td><select aria-label={`${ind.displayName} 기준`} value={rule.basis} onChange={(e) => changeRule(key, { basis: e.target.value as CompareBasis })}>{BASES.map(([value, label]) => <option key={value} value={value} disabled={Boolean(invalidRule(ind, { ...rule, basis: value }))}>{label}</option>)}</select></td></tr>
    })}</tbody></table></div>
    <p>계단은 그림 1 경계와만 결합합니다. 문헌 기준이 없는 지표는 문헌 선택이 비활성화됩니다. 로그 CND는 양수 지표에만 적용합니다.</p>
    <small>측정 {data.rawValues.length}포장 · 기준분포 2025-07 제공 밭 814포장 고정</small>
  </details>
}
export function FunctionComparePage() {
  const { resources, data } = useWorkingFramework()
  const { resolved } = useProjectDataset()
  const id = resolved.project.id
  const [configs, setConfigs] = useState<CompareConfig[]>(() => load(id))
  const [notice, setNotice] = useState('')
  const [stability, setStability] = useState<number[][] | null>(null)
  const [progress, setProgress] = useState('')
  const [curveKey, setCurveKey] = useState(TEN_KEYS[0])
  const canceled = useRef(false)
  const allowed = resolved.dataset.kind === 'provided' && resolved.dataset.landUse === 'upland' || resolved.dataset.kind === 'local' && resolved.dataset.landUse === 'upland'
  const complete = data && TEN_KEYS.every((key) => data.indicators.some((i) => i.key === key))
  const results = useMemo(() => {
    if (!allowed || !complete || !data) return null
    try { return compareAll(data, reference, configs) } catch (error) { return error instanceof Error ? error : new Error('비교를 계산하지 못했습니다.') }
  }, [allowed, complete, data, configs])
  const change = (next: CompareConfig[]) => { canceled.current = true; setProgress(''); setConfigs(next); setStability(null); try { localStorage.setItem(storageKey(id), JSON.stringify(next)) } catch { setNotice('브라우저 저장소를 사용할 수 없어 이 세션에만 유지됩니다.') } }
  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]; if (!file) return
    try {
      if (file.size > 100_000) throw new Error('설정 파일은 100KB 이하로 선택하세요.')
      const parsed: unknown = JSON.parse(await file.text())
      if (!validConfigs(parsed)) throw new Error('구성 2~4개와 10개 지표의 유효한 함수·기준이 필요합니다.')
      change(parsed.map(restorePreset)); setNotice('설정을 불러왔습니다.')
    } catch (e) { setNotice(e instanceof Error ? e.message : '설정을 읽지 못했습니다.') }
    event.target.value = ''
  }
  const runStability = async () => {
    if (!data || !results || results instanceof Error) return
    canceled.current = false; setStability(null)
    const out: number[][] = []
    for (let k = 0; k < configs.length; k++) {
      const rates: number[] = []
      for (const cv of [.05, .1]) {
        let count = 0
        for (let rep = 0; rep < 200; rep++) {
          if (canceled.current) { setProgress(''); return }
          const perturbed = perturbFields(data, cv, 2000 * 1_000_003 + Math.round(cv * 1000) * 10_007 + rep)
          const res = compareOne(perturbed, reference, configs[k])
          count += res.grades.filter((grade, f) => grade !== results.rows[k].grades[f]).length / res.grades.length
          if (rep % 8 === 7) { setProgress(`${k + 1}/${configs.length} 구성 · CV ${cv * 100}% · ${rep + 1}/200회`); await new Promise<void>((done) => setTimeout(done, 0)) }
        }
        rates.push(count / 200)
      }
      out.push(rates)
    }
    setStability(out); setProgress('')
  }
  if (resources.status === 'loading' || !data) return <PageSkeleton label="점수화 함수 비교를 불러오는 중입니다." />
  if (!allowed) return <div className="observed-page"><PageHeader title="점수화 함수 비교" /><p>밭 자료에서만 비교합니다.</p></div>
  if (!complete) return <div className="observed-page"><PageHeader title="점수화 함수 비교" /><p>연구진 확정 지표 10개가 모두 있는 내 밭 자료가 필요합니다.</p></div>
  const report = results instanceof Error ? null : results
  const auxEntry = resolved.dataset.kind === 'local' ? getLocalAuxiliary(resolved.dataset.id) : null
  const aux = auxEntry && resolved.dataset.kind === 'local' && auxEntry.contentSha256 === resolved.dataset.contentSha256 ? auxEntry : null
  const hasAux = Boolean(aux && aux.rowCount === data.rawValues.length && (aux.yield || aux.certificationYear || MANAGEMENT_ROLES.some((role) => aux.management[role])))
  const externalRows = report && hasAux && aux ? report.rows.flatMap((r) => {
    const yieldValues = aux.yield && aux.crop ? withinGroupPercentiles(aux.yield.values.map((v) => v ?? NaN), aux.crop.values) : null
    const yearsValues = aux.certificationYear ? organicYearsAtHarvest(aux.certificationYear.values.map((v) => v ?? NaN), aux.harvestYear?.values.map((v) => v ?? NaN) ?? null, new Date().getFullYear()) : null
    return [...(yieldValues ? [{ label: '생산량', check: externalCorrelation(r.indices, yieldValues) }] : []), ...(yearsValues ? [{ label: '인증 경과연수', check: externalCorrelation(r.indices, yearsValues) }] : []), ...MANAGEMENT_ROLES.flatMap((role) => { const col = aux.management[role]; return col ? [{ label: role, check: managementDifference(r.indices, managementLabels(col)) }] : [] })]
      .filter((entry) => entry.check.status === 'ok')
      .map(({ label, check }) => ({ name: r.config.name, label, value: check.status === 'ok' ? `${'rho' in check ? `ρ ${fmt(check.rho, 3)}` : `Δ ${fmt(check.difference, 2)}`} · p ${fmt(check.p, 4)}` : '—' }))
  }) : []
  return <div className="observed-page shi-page compare-page"><PageHeader title="점수화 함수 비교" description="연구진 확정 지표 10개 · 함수·기준·가중 미확정" />
    <Section title="구성" actions={<><Button disabled={configs.length >= 4} onClick={() => change([...configs, { ...defaultCompareConfigs(reference)[3], id: `copy-${Date.now()}`, name: '새 구성' }])}>구성 추가</Button><Button onClick={() => download('점수화-구성.json', JSON.stringify(configs, null, 2), 'application/json')}>설정 내보내기</Button><label className="button button--secondary compare-upload"><span>설정 불러오기</span><input type="file" accept=".json" onChange={(e) => { void importFile(e) }} /></label></>}>
      {notice && <p role="status">{notice}</p>}<p>2~4개 구성 · 2025-07 제공 자료 기준 모수 고정 · 등급 경계 20·40·60·80</p>
      <div className="compare-editors">{configs.map((config, k) => <ConfigEditor key={config.id} config={config} data={data} update={(next) => change(configs.map((c, i) => i === k ? next : c))} duplicate={() => { if (configs.length < 4) change([...configs, { ...config, id: `copy-${Date.now()}`, name: `${config.name} 복제`, rules: structuredClone(config.rules) }]) }} remove={() => { if (configs.length > 2) change(configs.filter((_, i) => i !== k)) }} />)}</div>
    </Section>
    {results instanceof Error && <p role="alert">{results.message}</p>}
    {report && <><Section title="평가 결과" actions={<Button onClick={() => download('점수화-비교.csv', compareCsv(report), 'text/csv;charset=utf-8')}>결과 CSV</Button>}><div className="fw-matrix-scroll" role="region" aria-label="구성별 SHI 요약" tabIndex={0}><table className="fw-matrix"><thead><tr><th scope="col">구성</th><th scope="col">평균</th><th scope="col">중앙값</th><th scope="col">등급 분포(낮음→높음)</th><th scope="col">포장당 취약 수</th><th scope="col">취약 0개</th></tr></thead><tbody>{report.rows.map((r) => <tr key={r.config.id}><th scope="row">{r.config.name}</th><td>{fmt(r.summary.mean)}</td><td>{fmt(r.summary.median)}</td><td><div className="compare-grades" role="img" aria-label={r.summary.grades.join(' / ')}>{r.summary.grades.map((count, i) => <span key={i} className={`eval-grade__segment--${i + 1}`} style={{ width: `${100 * count / r.summary.n}%` }} title={`${count}포장`} />)}</div>{r.summary.grades.join(' / ')}</td><td>{fmt(r.weakPerPlot)}</td><td>{PCT(r.noWeakRate)}</td></tr>)}</tbody></table></div></Section>
      <Section title="지표별 평균 점수 · 취약 비율"><div className="fw-matrix-scroll" role="region" aria-label="지표 × 구성 점수와 취약 비율" tabIndex={0}><table className="fw-matrix"><thead><tr><th scope="col">지표</th>{report.rows.map((r) => <th key={r.config.id} scope="col">{r.config.name}</th>)}</tr></thead><tbody>{TEN_KEYS.map((key, j) => <tr key={key}><th scope="row">{reference.indicators.find((i) => i.key === key)?.displayName}</th>{report.rows.map((r) => <td key={r.config.id}>{fmt(r.meanScores[j], 1)}점 · {PCT(r.weakRates[j])}</td>)}</tr>)}</tbody></table></div></Section>
      <Section title="구성 간 Spearman ρ · 등급 일치"><div className="fw-matrix-scroll" role="region" aria-label="구성 간 상관 및 일치 행렬" tabIndex={0}><table className="fw-matrix"><thead><tr><th scope="col">구성</th>{report.rows.map((r) => <th scope="col" key={r.config.id}>{r.config.name}</th>)}</tr></thead><tbody>{report.rows.map((r, i) => <tr key={r.config.id}><th scope="row">{r.config.name}</th>{report.rows.map((other, j) => <td key={other.config.id}>{fmt(report.correlations[i][j], 3)} · {PCT(report.agreements[i][j])}</td>)}</tr>)}</tbody></table></div></Section>
      <Section title="측정오차 등급 안정성" actions={progress ? <Button onClick={() => { canceled.current = true }}>중단</Button> : <Button onClick={() => { void runStability() }}>CV 5·10% 계산</Button>}>{progress && <p role="status">{progress}</p>}{stability && <table className="fw-matrix"><thead><tr><th scope="col">구성</th><th scope="col">CV 5%</th><th scope="col">CV 10%</th></tr></thead><tbody>{stability.map((row, i) => <tr key={configs[i].id}><th scope="row">{configs[i].name}</th>{row.map((v, j) => <td key={j}>{PCT(v)}</td>)}</tr>)}</tbody></table>}</Section>
      <Section title="지표별 점수 곡선 겹쳐 보기"><label>지표 <select value={curveKey} onChange={(e) => setCurveKey(e.target.value)}>{TEN_KEYS.map((key) => <option key={key} value={key}>{reference.indicators.find((ind) => ind.key === key)?.displayName}</option>)}</select></label>
        <div className="compare-legend">{configs.map((config, k) => <span key={config.id} style={{ borderColor: ['#194f8a', '#b45a20', '#608249', '#783e85'][k] }}>{config.name}</span>)}</div>
        <ScoringCurve indicator={reference.indicators.find((ind) => ind.key === curveKey)!} direction={reference.indicators.find((ind) => ind.key === curveKey)!.direction} spec={niasSettings(reference).specs[reference.indicators.findIndex((ind) => ind.key === curveKey)]} curve="step" values={reference.rawValues.map((row) => row[reference.indicators.findIndex((ind) => ind.key === curveKey)])} gradeCuts={[20, 40, 60, 80]} overlays={configs.map((config) => ({ name: config.name, score: (value) => curveScoreAt(reference, config, curveKey, value) }))} />
        <p>토성별 BD 곡선은 기준 자료 첫 포장의 토성을 예시로 표시합니다. 평가 집계는 각 포장의 토성을 적용합니다.</p>
      </Section>
      {report.rows[0].regional.length > 0 && (resolved.dataset.kind === 'provided' || report.rows[0].regional.some((region) => region.name && region.name !== '전체')) && <Section title="권역별 평균"><div className="fw-matrix-scroll" role="region" aria-label="권역별 평균 표" tabIndex={0}><table className="fw-matrix"><thead><tr><th scope="col">권역</th>{report.rows.map((r) => <th key={r.config.id} scope="col">{r.config.name}</th>)}</tr></thead><tbody>{report.rows[0].regional.map((reg) => <tr key={reg.name}><th scope="row">{reg.name}</th>{report.rows.map((r) => <td key={r.config.id}>{fmt(r.regional.find((item) => item.name === reg.name)?.mean ?? NaN, 1)}</td>)}</tr>)}</tbody></table></div></Section>}
      {hasAux && <Section title="외부 기준 연관">{externalRows.length ? <div className="fw-matrix-scroll" role="region" aria-label="외부 기준 연관 표" tabIndex={0}><table className="fw-matrix"><thead><tr><th scope="col">구성</th><th scope="col">항목</th><th scope="col">ρ / p 또는 평균 차이 / p</th></tr></thead><tbody>{externalRows.map((row) => <tr key={`${row.name}-${row.label}`}><th scope="row">{row.name}</th><td>{row.label}</td><td>{row.value}</td></tr>)}</tbody></table></div> : <p>보조 열은 있으나 분석 가능한 짝이 부족합니다. 생산량·인증연도는 유효한 포장 30개 이상(생산량은 작물별 15개 이상)이 필요합니다.</p>}</Section>}
      <p>함수별 점수·등급 비교는 내부 민감도 점검이며 타당성 확증이나 관리 효과 판정이 아닙니다.</p>
    </>}
    <Link to="../scoring" className="compare-back">3 점수화</Link>
  </div>
}
