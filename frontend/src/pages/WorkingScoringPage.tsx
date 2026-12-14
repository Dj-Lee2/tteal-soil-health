import { Link, useInRouterContext } from 'react-router'
import { FlaskConical } from 'lucide-react'
import { PageHeader } from '../ui'
import { useEffect, useState } from 'react'
import { ErrorState, PageSkeleton, SectionHeader, StatusBadge } from '../components/States'
import { ScoringCurve } from '../components/scoring/ScoringCurve'
import { ActiveFrameworkNotice } from '../observed/ActiveFrameworkNotice'
import { ScoringAutoTools } from '../components/scoring/ScoringAutoTools'
import { SCORING_STABILITY_B, useScoringFits } from '../components/scoring/useScoringFits'
import { useWorkingFramework } from '../context/WorkingFrameworkContext'
import { CURVE_OPTIONS, curveShortLabel } from '../observed/shi-view'
import { MethodReferenceLink } from '../observed/MethodReference'
import { StageFlowFooter } from '../observed/stage-flow'
import { ShiSelectionStatus } from '../observed/ShiSelectionStatus'
import { DisclosureChevron } from '../components/DisclosureChevron'
import { TermList } from '../components/TermList'
import { useSelectionReselect } from '../observed/use-reselect'
import { TEXTURES, bulkDensitySpec, type SoilTexture } from '../observed/soil-texture'
import { directionLabel, domainLabel } from '../observed/shi-provisional'
import {
  basisLabel,
  curveFormula,
  effectiveDirection,
  curveName,
  effectiveCurve,
  sanitizeCuts,
  scoringSpec,
  specForBasis,
  type BasisChoice,
  type CurveFamily,
  type IndicatorSpec,
  type ShiSettings,
  usesLiteratureThreshold,
} from '../observed/shi-recompute'

const DOMAIN_ORDER = ['physical', 'chemical', 'biological']

/** 입력칸에 보이는 값만 단계(1·0.1·0.01)에 맞춰 반올림한다 — 저장값은 사용자가 고칠 때만 바뀐다. */
function roundTo(value: number, step: number): number {
  const digits = step >= 1 ? 0 : step >= 0.1 ? 1 : 2
  return Number(value.toFixed(digits))
}

function roundStep(range: number): number {
  if (range >= 200) return 1
  if (range >= 20) return 0.1
  return 0.01
}

function ThresholdInput({ label, value, step, lower, upper, onValid }: {
  label: string; value: number; step: number; lower: number; upper: number; onValid: (value: number) => void
}) {
  const [draft, setDraft] = useState(() => String(roundTo(value, step)))
  const [error, setError] = useState('')
  useEffect(() => { setDraft(String(roundTo(value, step))) }, [value, step])
  const errorId = `threshold-${label.replace(/\s+/g, '-')}`
  return <span className="shi-threshold-input">
    <input type="number" step={step} min="0" value={draft} aria-label={label}
      aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined}
      onChange={(event) => {
        const text = event.target.value
        setDraft(text)
        const number = Number(text)
        const reason = !text.trim() || !Number.isFinite(number) ? '값을 입력해 주세요.'
          : number < 0 ? '음수는 입력할 수 없습니다.'
          : number === 0 ? '0보다 큰 값을 입력해 주세요.'
          : number <= lower ? `${label.includes('최적 상한') ? '최적 하한' : '하한'}(${lower})보다 커야 합니다.`
          : number >= upper ? `${label.includes('최적 하한') ? '최적 상한' : '상한'}(${upper})보다 작아야 합니다.` : ''
        setError(reason)
        if (!reason) onValid(number)
      }} />
    {error && <small id={errorId} role="alert">{error}</small>}
  </span>
}

export function WorkingScoringPage() {
  const inRouter = useInRouterContext()
  const {
    resources, reload, data, settings, setSettings, result, columns,
    appliedMds, consumeMdsHandoff, clearMdsSelectionProvenance, restoreAllIndicators, restoreSelectionSnapshot,
  } = useWorkingFramework()
  const [openEvidence, setOpenEvidence] = useState<Record<number, boolean>>({})
  // 휴대폰에서는 카드 21장이 모두 펼쳐지면 13화면이라, 곡선·기준은 접어 두고 누르면 편다(10-13 UX 점검 M3). PC는 CSS로 늘 펼침.
  const [openCards, setOpenCards] = useState<Record<number, boolean>>({})
  // 지표 선택을 바꾸면 2단계에서 적용한 대표지표 기록(방법·PCA 가중 출처)이 지워진다 — 바로 되돌릴 수 있게 직전 상태를 한 번 들고 있는다.
  const [undo, setUndo] = useState<{ label: string; settings: ShiSettings; appliedMds: typeof appliedMds } | null>(null)
  const remember = (label: string) => {
    if (settings) setUndo({ label, settings, appliedMds })
  }
  const { curveRows, stability, stabProgress, fitting, setCurve, setCurveOverride, runCurveSelection, runSelectionStability } =
    useScoringFits(data, columns, settings, setSettings)
  const reselect = useSelectionReselect()

  // ② → ③ 핸드오프는 이 페이지 진입 시 소비한다(프로바이더는 셸에 상주).
  useEffect(() => {
    consumeMdsHandoff()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data])

  if (resources.status === 'loading' || (data && !settings)) {
    return <PageSkeleton label="지표 점수화를 불러오는 중입니다." />
  }
  if (resources.status === 'error') {
    return <ErrorState pageTitle="3 점수화" title="지표 점수화를 불러올 수 없습니다" error={resources.error} onRetry={reload} />
  }
  if (!data || !settings || !columns) return null

  const includedCount = settings.included.filter(Boolean).length
  const overrideCount = settings.curveOverrides?.filter((c, i) => c !== null && settings.included[i]).length ?? 0
  const aiccActive = (settings.curve ?? 'linear') === 'aicc' || (settings.curveOverrides?.some((c) => c === 'aicc') ?? false)
  const liveCuts = sanitizeCuts(settings.gradeCuts)

  const toggleIndicator = (index: number) => {
    if (appliedMds) remember(`${data?.indicators[index]?.displayName ?? '지표'} 선택을 바꿔 ${appliedMds.method} 선발 기록이 지워졌습니다.`)
    setSettings((s) => {
      if (!s) return s
      const included = [...s.included]
      included[index] = !included[index]
      return { ...s, included }
    })
    clearMdsSelectionProvenance()
  }
  const setAll = (value: boolean) => {
    if (settings && (appliedMds || settings.included.some((on) => on !== value))) {
      remember(value ? '지표를 모두 골랐습니다.' : `지표 선택을 모두 해제했습니다${appliedMds ? ` · ${appliedMds.method} 선발 기록도 지워졌습니다` : ''}.`)
    }
    setSettings((s) => (s ? { ...s, included: s.included.map(() => value) } : s))
    clearMdsSelectionProvenance()
  }
  const setSpec = (index: number, patch: Partial<IndicatorSpec>) =>
    setSettings((s) => {
      if (!s) return s
      const specs = s.specs.map((spec, i) => (i === index ? { ...spec, ...patch } : spec))
      return { ...s, specs }
    })
  const setBasis = (index: number, choice: BasisChoice) =>
    setSettings((s) => {
      if (!s) return s
      const basis = s.basis.map((b, i) => (i === index ? choice : b))
      const specs = s.specs.map((spec, i) => (i === index ? specForBasis(data.indicators[i], choice) : spec))
      return { ...s, basis, specs }
    })
  const toggleEvidence = (index: number) =>
    setOpenEvidence((m) => ({ ...m, [index]: !m[index] }))
  const mdsProvenanceLabel = appliedMds?.provenance.methodKey === 'pca'
    ? `${appliedMds.provenance.pca.corr === 'spearman' ? 'Spearman' : 'Pearson'}${appliedMds.provenance.pca.rotation === 'varimax' ? ' · Varimax' : ''} · ${appliedMds.provenance.inputMode === 'preprocessed' ? '1단계 전처리값' : '원값'}`
    : appliedMds ? (appliedMds.provenance.inputMode === 'preprocessed' ? '1단계 전처리값' : '원값') : null

  return (
    <div className="observed-page shi-page">
      <PageHeader title="3 점수화" description="지표를 고르고, 측정값을 0–100 점수로 바꾸는 함수와 기준을 정합니다." />
      {inRouter && <p><Link to="../compare" style={{ display: 'inline-flex', minHeight: 44, alignItems: 'center' }}>연구진 확정 지표 10개 · 함수 비교</Link></p>}
      {data.referenceVersion?.startsWith('local-') && !data.indicators.some((indicator) => indicator.literatureSpec) ? <p className="mds-note">내 자료의 문헌 기준은 업로드 때 측정법을 확인한 경우에만 사용합니다.</p> : null}

      <ActiveFrameworkNotice />
      {!settings.preset && <ShiSelectionStatus where="scoring" />}

      {!settings.preset && appliedMds && (
        <div className="mds-applied" role="status">
          <span className="mds-applied__text">
            <strong>{appliedMds.method}</strong>
            <span>대표지표 {appliedMds.matched}개 적용{mdsProvenanceLabel ? ` · ${mdsProvenanceLabel}` : ''}</span>
            {appliedMds.dropped.length ? <span>{appliedMds.dropped.join('·')}은 SHI 지표에 없어 제외했습니다.</span> : null}
            <span>다음: 점수화 조정 후 4 가중·통합, 5 검증·저장으로 진행합니다.</span>
          </span>
          <button type="button" className="button button--secondary" onClick={restoreAllIndicators}>전체 지표로 되돌리기</button>
        </div>
      )}
      {!settings.preset && appliedMds && reselect.stale ? (
        <div className="mds-applied mds-applied--stale" role="alert" aria-label="선발 전처리 바뀜">
          <span className="mds-applied__text">
            <strong>선발 뒤 1단계 전처리가 바뀌었습니다</strong>
            <span>지금 지표는 {appliedMds.provenance.inputMode === 'preprocessed' ? '그때의 전처리값' : '원값'}으로 고른 것입니다.</span>
            {reselect.error ? <span>{reselect.error}</span> : null}
          </span>
          <button type="button" className="button button--primary" disabled={reselect.busy}
            onClick={() => { remember(`${appliedMds.method} 선발을 지금 전처리로 다시 했습니다.`); void reselect.reselect() }}>
            {reselect.busy ? '다시 선발하는 중…' : '지금 전처리로 다시 선발'}
          </button>
        </div>
      ) : null}

      {!settings.preset && <section className="content-panel shi-config shi-scoring-config" aria-labelledby="scoring-config-title">
        <h2 id="scoring-config-title" className="sr-only">점수 함수 설정</h2>
        <div className="shi-config__grid">
          <div className="shi-config__group">
            <span className="shi-config__label"><FlaskConical size={16} aria-hidden="true" /> 점수 함수{fitting ? ' · 계산 중…' : ''}</span>
            <div className="seg" role="group" aria-label="점수 함수">
              {CURVE_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  disabled={fitting}
                  className={`seg__btn ${(settings.curve ?? 'linear') === opt.key ? 'seg__btn--active' : ''}`}
                  aria-pressed={(settings.curve ?? 'linear') === opt.key}
                  onClick={() => setCurve(opt.key)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <TermList terms={['CND', 'AICc']} />
            {overrideCount > 0 && (
              <span className="shi-config__hint">지표 카드에서 개별 지정한 {overrideCount}개 지표는 카드의 함수를 따릅니다.</span>
            )}
          </div>
        </div>
        <ScoringAutoTools
          curveRows={curveRows} stability={stability} stabProgress={stabProgress}
          fitting={fitting} stabilityIterations={SCORING_STABILITY_B}
          active={aiccActive}
          runCurveSelection={runCurveSelection} runSelectionStability={runSelectionStability}
        />
      </section>}

      <section className="content-panel" aria-labelledby="shi-indicator-title">
        <div className="shi-config__head">
          <SectionHeader id="shi-indicator-title" title={`지표 선택 · 점수 (${includedCount}/${data.indicators.length})`} />
          {!settings.preset && <div className="shi-select-actions">
            <button type="button" className="button button--quiet" onClick={() => setAll(true)}>전체</button>
            <button type="button" className="button button--quiet" onClick={() => setAll(false)}>해제</button>
          </div>}
        </div>
        {undo ? (
          <div className="undo-bar" role="status">
            <span>{undo.label}</span>
            <button type="button" className="button button--secondary" onClick={() => { restoreSelectionSnapshot({ settings: undo.settings, appliedMds: undo.appliedMds }); setUndo(null) }}>되돌리기</button>
            <button type="button" className="button button--quiet" aria-label="안내 닫기" onClick={() => setUndo(null)}>닫기</button>
          </div>
        ) : null}
        {DOMAIN_ORDER.map((domain) => {
          const items = data.indicators
            .map((ind, index) => ({ ind, index }))
            .filter(({ ind }) => ind.domain === domain)
          if (items.length === 0) return null
          return (
            <div className="shi-domain" key={domain}>
              <h3>{domainLabel(domain)}</h3>
              <div className="shi-card-grid">
                {items.map(({ ind, index }) => {
                  const score = result?.indicators[index]?.meanScore ?? 0
                  const on = settings.included[index]
                  const spec = settings.specs[index]
                  const step = roundStep(ind.cohortMax - ind.cohortMin)
                  const rangeHint = `관측 ${ind.cohortMin}–${ind.cohortMax}`
                  const basis = settings.basis[index]
                  const hasLiterature = ind.literatureSpec !== null
                  const evOpen = openEvidence[index] ?? false
                  const effCurve = effectiveCurve(settings, index)
                  const aiccFit = effCurve === 'aicc' ? settings.aiccFits?.[index] ?? null : null
                  return (
                    <div key={ind.key} className={`shi-card ${on ? '' : 'shi-card--off'} ${openCards[index] ? '' : 'shi-card--folded'}`}>
                      <div className="shi-card__head">
                        <label className="shi-indicator__pick">
                          <input type="checkbox" checked={on} disabled={Boolean(settings.preset)} onChange={() => toggleIndicator(index)} />
                          <span className="shi-indicator__name">{ind.displayName}</span>
                        </label>
                        <div className="shi-card__headside">
                          <span className="shi-card__score" title={includedCount === 0 ? '선택한 지표가 없어 계산하지 않았습니다.' : '완전사례 평균 점수(0–100)'}>{includedCount === 0 ? '평균 —' : `평균 ${(score * 100).toFixed(0)}점`}</span>
                          {!settings.preset && <select
                            className="shi-card__curvesel"
                            value={settings.curveOverrides?.[index] ?? 'global'}
                            disabled={fitting}
                            aria-label={`${ind.displayName} 점수 함수`}
                            onChange={(e) => setCurveOverride(index, e.target.value as CurveFamily | 'global')}
                          >
                            <option value="global">공통({curveShortLabel(settings.curve ?? 'linear')})</option>
                            {CURVE_OPTIONS.map((opt) => (
                              <option key={opt.key} value={opt.key}>{opt.label}</option>
                            ))}
                          </select>}
                        </div>
                      </div>
                      {!settings.preset && <div className="shi-card__badges">
                        <StatusBadge tone="navy">{directionLabel(ind.direction)}</StatusBadge>
                        {hasLiterature ? (
                          <div className="seg seg--sm" role="group" aria-label={`${ind.displayName} 점수 기준`}>
                            <button type="button" className={`seg__btn ${basis === 'literature' ? 'seg__btn--active' : ''}`}
                              aria-pressed={basis === 'literature'} onClick={() => setBasis(index, 'literature')}>문헌 기준</button>
                            <button type="button" className={`seg__btn ${basis === 'cohort' ? 'seg__btn--active' : ''}`}
                              aria-pressed={basis === 'cohort'} onClick={() => setBasis(index, 'cohort')}>관측 분포 기준</button>
                          </div>
                        ) : (
                          <div className="seg seg--sm seg--static" role="group" aria-label={`${ind.displayName} 점수 기준 (문헌 기준값 없음)`}>
                            <span className="seg__btn seg__btn--active">{basisLabel('cohort')}</span>
                          </div>
                        )}
                      </div>}
                      <button type="button" className="disc__button shi-card__fold" aria-expanded={openCards[index] ?? false}
                        onClick={() => setOpenCards((m) => ({ ...m, [index]: !m[index] }))}>
                        <span className="disc__label">점수 곡선·기준값</span>
                        <span className="disc__value">{openCards[index] ? '접기' : '펼치기'}</span>
                        <DisclosureChevron />
                      </button>
                      {!settings.preset && basis === 'literature' && ind.literatureNote && (
                        <span className="shi-card__litnote">문헌 {ind.literatureNote}</span>
                      )}
                      {!settings.preset && ind.textureGroups && ind.key === 'bulk_density' ? <p className="shi-card__litnote">{basis === 'literature' ? '점수 곡선은 사양토 기준입니다. 점수는 포장마다 토성별 기준으로 계산합니다.' : '점수 곡선은 조립질 묶음 기준입니다. 점수는 포장마다 토성 묶음별 분포로 계산합니다.'}</p> : null}
                      <ScoringCurve direction={effectiveDirection(ind, settings)} spec={settings.preset && ind.key === 'bulk_density' ? spec : scoringSpec(ind, basis, spec, ind.textureGroups ? { texture: 'sandy_loam', clay: 10 } : undefined)} indicator={ind} curve={effCurve} aiccFit={aiccFit} values={columns[index]} gradeCuts={liveCuts} />
                      <details className="shi-card__fn disc">
                        <summary>
                          <span className="disc__label">{curveName(effectiveDirection(ind, settings), effCurve, aiccFit, !settings.preset && usesLiteratureThreshold(ind, basis))}</span>
                          <span className="disc__value">수식</span>
                          <DisclosureChevron />
                        </summary>
                        <code className="shi-card__formula">{curveFormula(effectiveDirection(ind, settings), settings.preset && ind.key === 'bulk_density' ? spec : scoringSpec(ind, basis, spec, ind.textureGroups ? { texture: 'sandy_loam', clay: 10 } : undefined), effCurve, aiccFit)}</code>
                      </details>
                      {!settings.preset && ind.textureGroups && ind.key === 'bulk_density' ? (
                        <div className="shi-texture-table" role="group" aria-label="용적밀도 토성별 기준">
                          {basis === 'literature' ? (
                            <table><caption>USDA NRCS 토성별 기준{ind.literatureNote?.includes('논 적용 주의') ? ' · 밭작물 기준(논 적용 주의)' : ''} · Mg/m³</caption><thead><tr><th scope="col">토성</th><th scope="col">만점 이하</th><th scope="col">0점 이상</th></tr></thead>
                              <tbody>{TEXTURES.map(([key, korean]) => {
                                const bounds = bulkDensitySpec(key as SoilTexture)
                                return <tr key={key}><th scope="row">{korean}{key === 'clay' ? ' (점토 ≤45%)' : ''}</th><td>{bounds.lower.toFixed(2)}</td><td>{bounds.upper.toFixed(2)}</td></tr>
                              })}<tr><th scope="row">식토 (점토 &gt;45%)</th><td>1.10</td><td>1.47</td></tr></tbody></table>
                          ) : (
                            <table><caption>CASH 토성 묶음별 관측 분포 · Mg/m³</caption><thead><tr><th scope="col">묶음</th><th scope="col">표본</th><th scope="col">p5–p95</th></tr></thead>
                              <tbody>{(['coarse', 'medium', 'fine'] as const).map((group) => {
                                const ref = ind.textureGroups![group]
                                return <tr key={group}><th scope="row">{{ coarse: '조립질', medium: '중립질', fine: '세립질' }[group]}</th><td>{ref.n}{ref.fallback ? ' (전체 대체)' : ''}</td><td>{ref.spec.lower.toFixed(2)}–{ref.spec.upper.toFixed(2)}</td></tr>
                              })}</tbody></table>
                          )}
                        </div>
                      ) : settings.preset ? <p className="shi-card__litnote">{curveFormula(effectiveDirection(ind, settings), spec, effCurve)}</p> : <div className="shi-thresholds shi-card__thresholds" title={rangeHint}>
                        {ind.direction === 'optimum' ? (
                          <>
                            <span className="shi-card__thlabel">최적 구간</span>
                            <ThresholdInput label={`${ind.displayName} 최적 하한`} step={step} value={spec.optLow}
                              lower={spec.lower} upper={spec.optHigh} onValid={(value) => setSpec(index, { optLow: value })} />
                            <span className="shi-thresholds__dash" aria-hidden="true">–</span>
                            <ThresholdInput label={`${ind.displayName} 최적 상한`} step={step} value={spec.optHigh}
                              lower={spec.optLow} upper={spec.upper} onValid={(value) => setSpec(index, { optHigh: value })} />
                          </>
                        ) : (
                          <>
                            <span className="shi-card__thlabel">{ind.direction === 'less' ? '상한' : '만점 기준'}</span>
                            <ThresholdInput label={`${ind.displayName} ${ind.direction === 'less' ? '상한' : '만점 기준'}`}
                              step={step} value={spec.upper} lower={spec.lower} upper={Infinity}
                              onValid={(value) => setSpec(index, { upper: value })} />
                          </>
                        )}
                      </div>}
                      {ind.evidence.length > 0 && (
                        <div className="shi-card__evidence">
                          <button type="button" className="disc__button" aria-expanded={evOpen}
                            aria-controls={evOpen ? `evidence-${ind.key}` : undefined} onClick={() => toggleEvidence(index)}>
                            <span className="disc__label">근거 문헌</span>
                            <span className="disc__value">{ind.evidence.length}건</span>
                            <DisclosureChevron />
                          </button>
                          {evOpen && (
                            <ul className="shi-card__evlist" id={`evidence-${ind.key}`}>
                              {ind.evidence.map((ev, ei) => (
                                <li key={ei}>
                                  <span className="shi-card__evcite">
                                    {[ev.authors, ev.year ? `(${ev.year})` : null].filter(Boolean).join(' ')}{ev.title ? ` ${ev.title}` : ''}{ev.venue ? `. ${ev.venue}` : ''}
                                  </span>
                                  {(ev.doi || ev.url) && (
                                    <a className="shi-card__evlink" href={ev.doi ? `https://doi.org/${ev.doi}` : ev.url ?? undefined}
                                      target="_blank" rel="noreferrer">{ev.doi ? `DOI ${ev.doi}` : '링크'}</a>
                                  )}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })}
      </section>

      <MethodReferenceLink stage="scoring" />

      <StageFlowFooter current={3} />
    </div>
  )
}
