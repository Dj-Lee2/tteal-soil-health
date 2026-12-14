import { Download, Printer } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { PageHeader } from '../ui'
import { ErrorState, PageSkeleton, SectionHeader } from '../components/States'
import { useWorkingFramework } from '../context/WorkingFrameworkContext'
import { useSoilSystem } from '../context/SoilSystemContext'
import { GRADE_TONE, GradeBar, curveShortLabel } from '../observed/shi-view'
import { summarizeStages } from '../observed/shi-frameworks'
import { MethodReferenceLink } from '../observed/MethodReference'
import { StageFlowFooter } from '../observed/stage-flow'
import { domainLabel } from '../observed/shi-provisional'
import { gradeLabelOf, sanitizeCuts, type ShiSettings } from '../observed/shi-recompute'
import {
  ASSESSMENT_DOMAINS,
  HISTOGRAM_BIN,
  assessDataset,
  indicatorRegionCsv,
  regionAssessmentCsv,
  type DatasetAssessment,
} from '../observed/dataset-assessment'
import { downloadCsv, fileSafeName, todayStamp } from '../observed/download'
import { useProjectDataset } from '../workspace/ProjectDatasetContext'
import { getLocalAuxiliary } from '../workspace/auxiliary'
import { RegionAssessmentTable } from '../components/assessment/RegionAssessmentTable'
import { NIAS_NAME } from '../observed/nias-preset'
import { BUILTIN_FRAMEWORKS, presetChoicesDiffer } from '../observed/preset-registry'
import { useMeasuredWidth } from '../observed/use-measured-width'
import { CI_UNIT_LABEL, CiUnitControl, ciUnitCaption, ciUnitSentence, useCiUnit } from '../observed/ci-unit'
import { absoluteSettings } from '../observed/absolute-preset'
import { ValidityCheck, type ValidityCandidate } from '../components/assessment/ValidityCheck'
import { defaultSettings } from '../context/WorkingFrameworkContext'
import { niasSettings } from '../observed/nias-preset'
import { CASH_NAME, cashSettings, presetName } from '../observed/cash-preset'

// 6 건강성 평가(2026-11-11 연구자 요청): 5 검증·저장에서 저장한 평가체계를 그 체계를 만든 자료 전체에 적용해,
// 전체·권역·영역·지표별로 건강성이 어떻게 나오는지 본다. 계산은 4·5단계와 같은 computeShi를 그대로 쓴다.

const CI_RESAMPLES = 1000
const WORKING = 'working'

// 타당성 점검 비교 대상: 지금 고른 체계를 첫째(기준)로, 현행 사이트 기본·농과원 v1·CASH v2를 잇는다(v1·v2는 제공 자료 밭 전용).
function validityCandidates(data: NonNullable<ReturnType<typeof useWorkingFramework>['data']>, selected: ValidityCandidate, providedUpland: boolean): { candidates: ValidityCandidate[]; note: string | null } {
  const candidates: ValidityCandidate[] = [selected]
  // 선택한 평가체계와 설정이 똑같은 비교 대상은 같은 줄이 두 번 나오므로 넣지 않는다.
  // 내장 체계를 기본 세부 선택 그대로 골랐으면 그 내장 체계가, 그 밖에는 설정이 글자까지 같은 대상이 중복이다.
  const selectedKey = JSON.stringify(selected.settings)
  const selectedBuiltin = selected.settings.preset && !presetChoicesDiffer(selected.settings) ? selected.settings.preset : null
  const add = (candidate: ValidityCandidate) => {
    if (candidate.id !== selectedBuiltin && JSON.stringify(candidate.settings) !== selectedKey) candidates.push(candidate)
  }
  add({ id: 'current-default', name: '현행 사이트 기본(균등·선형)', settings: defaultSettings(data) })
  if (!providedUpland) return { candidates, note: '농과원 v1·절대기준·CASH v2와의 비교는 제공 자료 밭에서만 합니다. 이 자료에서는 현행 사이트 기본과만 비교합니다.' }
  const skipped: string[] = []
  const builtins = [
    ['nias-v1', NIAS_NAME, niasSettings],
    ['nias-absolute', BUILTIN_FRAMEWORKS['nias-absolute'].name, absoluteSettings],
    ['cash-v2', CASH_NAME, cashSettings],
  ] as const
  for (const [id, name, build] of builtins) {
    try {
      add({ id, name, settings: build(data) })
    } catch {
      skipped.push(name)
    }
  }
  return { candidates, note: skipped.length ? `${skipped.join('·')}은(는) 이 자료에 필요한 지표가 없어 비교에서 뺐습니다.` : null }
}

const fmt = (value: number | null | undefined, digits = 1) => (value !== null && value !== undefined && Number.isFinite(value) ? value.toFixed(digits) : '—')

function gradeTone(score: number, cuts: number[]): string {
  return GRADE_TONE[gradeLabelOf(score, cuts)] ?? ''
}

function frameworkSummary(data: NonNullable<ReturnType<typeof useWorkingFramework>['data']>, settings: ShiSettings): string {
  const stages = summarizeStages(data, settings)
  const included = settings.included.filter(Boolean).length
  const weighting = settings.integration === 'additive' ? `가중 ${stages.weighting}` : '가중 해당 없음'
  const cuts = sanitizeCuts(settings.gradeCuts).join('·')
  const presetLabel = settings.preset ? `${BUILTIN_FRAMEWORKS[settings.preset].name} · ${presetChoicesDiffer(settings) ? `${(BUILTIN_FRAMEWORKS[settings.preset].choices?.differsNote ?? '').replace(/^ · /, '')} · ` : ''}` : ''
  return `${presetLabel}지표 ${included}개 · 점수 함수 ${curveShortLabel(settings.curve ?? 'linear')} · ${weighting} · 통합 ${stages.integration} · 등급 경계 ${cuts}`
}

function Histogram({ assessment }: { assessment: DatasetAssessment }) {
  const { histogram, result } = assessment
  // 사용자 좌표 = CSS px(차트 눈금 14px 고정, DESIGN §3 예외 규격)
  const { ref, width } = useMeasuredWidth<HTMLDivElement>(600)
  const max = Math.max(...histogram, 1)
  const W = Math.max(240, width)
  const H = 180
  const padB = 22
  const plotH = H - padB - 8
  const barW = W / histogram.length
  const cuts = result.gradeCuts
  return (
    <div className="assess-hist-wrap" ref={ref}>
    <svg className="assess-hist" viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img"
      aria-label={`포장별 SHI 분포(${HISTOGRAM_BIN}점 간격): 중앙값 ${result.overall.median.toFixed(1)}, 사분위 ${result.overall.p25.toFixed(1)}–${result.overall.p75.toFixed(1)}`}>
      {histogram.map((count, i) => {
        const h = (count / max) * plotH
        const mid = i * HISTOGRAM_BIN + HISTOGRAM_BIN / 2
        return (
          <rect key={i} className={`assess-hist__bar ${gradeTone(mid, cuts)}`}
            x={i * barW + 1} width={barW - 2} y={8 + plotH - h} height={h}>
            <title>{`${i * HISTOGRAM_BIN}–${(i + 1) * HISTOGRAM_BIN}점 ${count}포장`}</title>
          </rect>
        )
      })}
      {cuts.map((c) => (
        <line key={c} className="assess-hist__cut" x1={(c / 100) * W} x2={(c / 100) * W} y1={4} y2={8 + plotH} />
      ))}
      <line className="assess-hist__axis" x1={0} x2={W} y1={8 + plotH} y2={8 + plotH} />
      {[0, ...cuts, 100].map((v) => (
        <text key={v} className="assess-hist__tick" x={(v / 100) * W} y={H - 4}
          textAnchor={v === 0 ? 'start' : v === 100 ? 'end' : 'middle'}>{v}</text>
      ))}
    </svg>
    </div>
  )
}

export function DatasetAssessmentPage() {
  const { resources, reload, data, settings, frameworks, adoption } = useWorkingFramework()
  const { base } = useSoilSystem()
  const { resolved } = useProjectDataset()
  const defaultChoice = settings?.preset ? WORKING : adoption?.frameworkId ?? frameworks[frameworks.length - 1]?.id ?? WORKING
  const [choice, setChoice] = useState<string | null>(null)
  const selectedId = choice !== null && (choice === WORKING || frameworks.some((f) => f.id === choice)) ? choice : defaultChoice
  const selected = selectedId === WORKING ? null : frameworks.find((f) => f.id === selectedId) ?? null
  const activeSettings = selected ? selected.settings : settings
  const included = activeSettings ? activeSettings.included.filter(Boolean).length : 0

  const ciUnit = useCiUnit(data ? data.regions.length : null)
  const assessment = useMemo(
    () => (data && activeSettings && included > 0 && ciUnit.ready ? assessDataset(data, activeSettings, CI_RESAMPLES, ciUnit.clusters) : null),
    [data, activeSettings, included, ciUnit.ready, ciUnit.clusters],
  )
  const providedUpland = resolved.dataset.kind === 'provided' && resolved.dataset.landUse === 'upland'
  const localAuxiliary = resolved.dataset.kind === 'local' ? getLocalAuxiliary(resolved.dataset.id) : null
  const usableAuxiliary = resolved.dataset.kind === 'local' && localAuxiliary?.contentSha256 === resolved.dataset.contentSha256 ? localAuxiliary : null
  const selectedName = selected ? selected.name : (activeSettings && presetName(activeSettings)) ?? '작업 중 평가체계'
  const validity = useMemo(() => {
    if (!data || !activeSettings || included === 0) return null
    const built = validityCandidates(data, { id: `selected-${selectedId}`, name: `선택: ${selectedName}`, settings: activeSettings }, providedUpland)
    return { ...built, key: built.candidates.map((c) => `${c.id}:${JSON.stringify(c.settings)}`).join('|') }
  }, [data, activeSettings, included, selectedId, selectedName, providedUpland])

  if (resources.status === 'loading' || (data && !settings) || (data && !ciUnit.ready)) {
    return <PageSkeleton label="건강성 평가를 불러오는 중입니다." />
  }
  if (resources.status === 'error') {
    return <ErrorState pageTitle="6 건강성 평가" title="건강성 평가를 불러올 수 없습니다" error={resources.error} onRetry={reload} />
  }
  if (!data || !settings || !activeSettings) return null

  const projectFile = fileSafeName(resolved.project.name)
  const frameworkName = selected ? selected.name : (activeSettings.preset && presetName(activeSettings)) || '작업 중 평가체계'
  const fileTag = fileSafeName(frameworkName)
  const singleRegion = assessment ? assessment.regions.length <= 1 : false
  const cuts = assessment?.result.gradeCuts ?? sanitizeCuts(activeSettings.gradeCuts)

  return (
    <div className="observed-page shi-page assess-page">
      <PageHeader title="6 건강성 평가" description="저장한 평가체계를 이 자료 전체에 적용해 권역·영역·지표별 건강성을 봅니다." />

      <section className="content-panel assess-pick" aria-labelledby="assess-pick-title">
        <div className="shi-config__head">
          <SectionHeader id="assess-pick-title" title="적용할 평가체계" />
          <button type="button" className="fw-export__btn assess-print" onClick={() => window.print()}><Printer size={16} aria-hidden="true" /> 인쇄·PDF</button>
        </div>
        <div className="assess-pick__row">
          <label className="assess-pick__field">
            <span className="sr-only">평가체계 고르기</span>
            <select className="assess-pick__select" value={selectedId} onChange={(e) => setChoice(e.target.value)}>
              {frameworks.map((f) => (
                <option key={f.id} value={f.id}>{f.name}{adoption?.frameworkId === f.id ? ' (기준안)' : ''}</option>
              ))}
              <option value={WORKING}>{settings.preset ? presetName(settings) : '작업 중 평가체계(저장 전)'}</option>
            </select>
          </label>
          <p className="assess-pick__summary">{frameworkSummary(data, activeSettings)}</p>
        </div>
        {frameworks.length === 0 ? (
          <div className="assess-pick__empty">
            <p className="assess-pick__note">저장한 평가체계가 없어 지금 작업 중인 설정으로 평가합니다. 저장하면 여기서 고를 수 있습니다.</p>
            <Link className="button button--secondary" to={`${base}/validation`}>5 검증·저장에서 저장하기</Link>
          </div>
        ) : null}
      </section>

      {!assessment ? (
        <section className="content-panel">
          <p className="shi-empty">이 평가체계에 고른 지표가 없습니다. 3 점수화에서 지표를 1개 이상 고르세요.</p>
        </section>
      ) : (
        <>
          <section className="content-panel shi-overview" aria-labelledby="assess-overall-title">
            <SectionHeader id="assess-overall-title" title={`전체 ${assessment.result.overall.n.toLocaleString()}포장`} />
            <div className="shi-overview__grid">
              <div className="shi-big">
                <span className="shi-big__value">{assessment.result.overall.mean.toFixed(1)}</span>
                <span className="shi-big__unit">/ 100 (SHI 평균)</span>
                <span className="shi-big__ci" title={ciUnitSentence(ciUnit)}>95% CI {fmt(assessment.overallCi.lo)}–{fmt(assessment.overallCi.hi)} · {ciUnitCaption(ciUnit)}</span>
                <CiUnitControl state={ciUnit} />
              </div>
              <dl className="shi-overview__stats">
                <div><dt>중앙값</dt><dd>{assessment.result.overall.median.toFixed(1)}</dd></div>
                <div><dt>사분위(25–75)</dt><dd>{assessment.result.overall.p25.toFixed(1)}–{assessment.result.overall.p75.toFixed(1)}</dd></div>
                {ASSESSMENT_DOMAINS.map((domain) => (
                  <div key={domain}>
                    <dt>{domainLabel(domain)} 점수{assessment.decomposable && assessment.domainWeights[domain] != null ? <small> · 가중 {Math.round((assessment.domainWeights[domain] ?? 0) * 100)}%</small> : null}</dt>
                    <dd>{fmt(assessment.overallDomains[domain])}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className="shi-grades">
              <GradeBar result={assessment.result} />
              <ul className="assess-grade-list">
                {assessment.result.grades.map((g) => (
                  <li key={g.label}>
                    <span className={`assess-grade-dot ${GRADE_TONE[g.label] ?? ''}`} aria-hidden="true" />
                    <span className="assess-grade-list__label">{g.label} <small>{g.lower}–{g.upper}</small></span>
                    <strong>{g.count.toLocaleString()}</strong>
                    <span className="assess-grade-list__pct">{assessment.result.overall.n ? Math.round((g.count / assessment.result.overall.n) * 100) : 0}%</span>
                  </li>
                ))}
              </ul>
            </div>
            <Histogram assessment={assessment} />
          </section>

          <section className="content-panel" aria-labelledby="assess-region-title">
            <SectionHeader id="assess-region-title" title={singleRegion ? '권역' : `권역별 건강성 (${assessment.regions.length}개 권역)`}
              action={(
                <div className="fw-export" role="group" aria-label="권역 결과 내려받기">
                  <button type="button" className="fw-export__btn"
                    onClick={() => downloadCsv(`${projectFile}-${fileTag}-권역별-${todayStamp()}.csv`, regionAssessmentCsv(assessment, CI_UNIT_LABEL[ciUnit.unit]))}>
                    <Download size={16} aria-hidden="true" /> 권역별 CSV
                  </button>
                </div>
              )} />
            {singleRegion ? <p className="assess-pick__note">이 자료에는 권역 구분이 없어 전체를 한 권역으로 봅니다.</p> : null}
            <RegionAssessmentTable assessment={assessment} data={data} settings={activeSettings} landUse={resolved.dataset.landUse} />
            <p className="shi-grades__caption">점수는 모두 0–100입니다. {assessment.decomposable
              ? '영역 점수는 그 영역 지표의 가중치를 영역 안에서 다시 합 1로 맞춘 가중 평균이며, SHI 평균 = Σ(영역 가중 × 영역 점수)로 정확히 나뉩니다.'
              : '이 통합 방법(Nemerow·면적법)은 영역으로 나눌 수 없어 영역 점수는 영역 안 지표 점수의 균등 평균(참고값)입니다.'} 95% CI는 권역 평균의 부트스트랩 신뢰구간(B={CI_RESAMPLES.toLocaleString()} · {CI_UNIT_LABEL[ciUnit.unit]} 재표집)입니다.</p>
          </section>

          <section className="content-panel" aria-labelledby="assess-matrix-title">
            <SectionHeader id="assess-matrix-title" title="지표별 평균 점수"
              action={(
                <div className="fw-export" role="group" aria-label="지표 결과 내려받기">
                  <button type="button" className="fw-export__btn"
                    onClick={() => downloadCsv(`${projectFile}-${fileTag}-지표x권역-${todayStamp()}.csv`, indicatorRegionCsv(assessment))}>
                    <Download size={16} aria-hidden="true" /> 지표×권역 CSV
                  </button>
                </div>
              )} />
            <div className="fw-matrix-scroll" role="region" aria-label="지표별 권역 평균 점수 표" tabIndex={0}>
              <table className="fw-matrix assess-matrix">
                <thead>
                  <tr>
                    <th scope="col">지표</th>
                    <th scope="col" className="num">전체</th>
                    {singleRegion ? null : assessment.regions.map((r) => <th key={r.region} scope="col" className="num">{r.region}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {ASSESSMENT_DOMAINS.flatMap((domain) => {
                    const rows = assessment.indicators.flatMap((ind, k) => (ind.domain === domain ? [{ ind, k }] : []))
                    if (!rows.length) return []
                    return [
                      <tr key={`${domain}-head`} className="assess-matrix__domain">
                        <th scope="colgroup" colSpan={2 + (singleRegion ? 0 : assessment.regions.length)}>{domainLabel(domain)}</th>
                      </tr>,
                      ...rows.map(({ ind, k }) => (
                        <tr key={ind.key}>
                          <th scope="row">{ind.displayName}</th>
                          <td className={`num assess-cell ${gradeTone(assessment.overallScores[k], cuts)}`}>{fmt(assessment.overallScores[k], 0)}</td>
                          {singleRegion ? null : assessment.matrix[k].map((v, col) => (
                            <td key={assessment.regions[col].region} className={`num assess-cell ${gradeTone(v, cuts)}`}>{fmt(v, 0)}</td>
                          ))}
                        </tr>
                      )),
                    ]
                  })}
                </tbody>
              </table>
            </div>
            <p className="shi-grades__caption">칸은 그 권역 포장들의 지표 평균 점수(0–100)이고, 바탕색은 SHI와 같은 등급 경계를 따릅니다.</p>
          </section>

          {validity ? (
            <ValidityCheck key={validity.key}
              data={data} candidates={validity.candidates} comparisonNote={validity.note} auxiliary={usableAuxiliary} />
          ) : null}
        </>
      )}

      <MethodReferenceLink stage="assessment" />
      <StageFlowFooter current={6} />
    </div>
  )
}
