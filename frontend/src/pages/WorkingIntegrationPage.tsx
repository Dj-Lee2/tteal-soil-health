import { Download, FlaskConical, RotateCcw, Scale } from 'lucide-react'
import { PageHeader } from '../ui'
import { useMemo, useState } from 'react'
import { ErrorState, PageSkeleton, SectionHeader, StatusBadge } from '../components/States'
import { useWorkingFramework } from '../context/WorkingFrameworkContext'
import { GRADE_TONE, GradeBar, INTEGRATION_OPTIONS, WEIGHTING_OPTIONS } from '../observed/shi-view'
import { MethodReferenceLink } from '../observed/MethodReference'
import { StageFlowFooter } from '../observed/stage-flow'
import { CiUnitControl, ciUnitCaption, ciUnitSentence, useCiUnit } from '../observed/ci-unit'
import { basisDecomposition, boundaryMarginCount, regionMeanCis, stratifiedBootstrapMeanCi } from '../observed/shi-frameworks'
import { gradeSpread, isObjectiveWeighting, rePcaWeighting, sanitizeCuts, scoreMatrix, type IntegrationKey, type WeightingKey } from '../observed/shi-recompute'
import { downloadCsv, fileSafeName, todayStamp } from '../observed/download'
import { fieldResultCsv, indicatorResultCsv } from '../observed/result-export'
import { useProjectDataset } from '../workspace/ProjectDatasetContext'
import { NIAS_WEIGHTS } from '../observed/nias-preset'
import { ActiveFrameworkNotice } from '../observed/ActiveFrameworkNotice'
import { BUILTIN_FRAMEWORKS, presetChoicesDiffer, presetHeadline } from '../observed/preset-registry'
import { DisclosureChevron } from '../components/DisclosureChevron'

// 부트스트랩 재표집 횟수 — 전체·권역 CI에 공통으로 쓰고 화면 설명에도 같은 값을 명시한다.
const CI_RESAMPLES = 1000
const BOUNDARY_MARGIN = 2

export function WorkingIntegrationPage() {
  const { resources, reload, data, settings, setSettings, result, resetToDefault } = useWorkingFramework()
  const { resolved } = useProjectDataset()
  const [cutNotice, setCutNotice] = useState('')
  const finishCuts = () => {
    if (!settings) return
    const effective = sanitizeCuts(settings.gradeCuts)
    if (effective.some((cut, i) => cut !== settings.gradeCuts[i])) {
      setSettings((s) => s ? { ...s, gradeCuts: sanitizeCuts(s.gradeCuts) } : s)
      setCutNotice('등급 경계는 1–99이며 앞 경계보다 커야 합니다. 적용값으로 고쳤습니다.')
    }
  }

  // 불확실성(2단계): 전체 SHI·권역 평균의 부트스트랩 95% CI와 등급 경계 ±2점 이내 필지 수.
  // result(=indices)에만 의존하므로 렌더마다 재계산하지 않도록 메모한다.
  // 전체 CI는 권역(층) 안에서 재표집한다(11-13).
  // 제공 자료는 시군 묶음 단위로도 재표집할 수 있다(기본). 묶음 번호를 읽기 전에는 CI를 비워 둔다.
  const ciUnit = useCiUnit(data ? data.regions.length : null)
  const overallCi = useMemo(() => (result && data && ciUnit.ready ? stratifiedBootstrapMeanCi(result.indices, data.regions, CI_RESAMPLES, 1, ciUnit.clusters) : null), [result, data, ciUnit.ready, ciUnit.clusters])
  const regionCis = useMemo(
    () => (result && data && ciUnit.ready ? regionMeanCis(result, data.regions, CI_RESAMPLES, ciUnit.clusters) : null),
    [result, data, ciUnit.ready, ciUnit.clusters],
  )
  const boundaryNear = useMemo(
    () => (result ? boundaryMarginCount(result.indices, result.gradeCuts, BOUNDARY_MARGIN) : null),
    [result],
  )
  const spread = useMemo(() => (result ? gradeSpread(result.grades) : null), [result])
  // Nemerow는 최저 점수를 강하게 반영한다 — 고른 지표 중 0점이 하나라도 있는 포장 비율을 함께 보인다(11-13 점검).
  const nemerowZeroShare = useMemo(() => {
    if (!data || !settings || settings.integration !== 'nemerow') return null
    const picked = settings.included.flatMap((on, i) => (on ? [i] : []))
    if (picked.length === 0) return null
    const matrix = scoreMatrix(data, settings)
    return matrix.filter((row) => picked.some((i) => row[i] <= 0)).length / Math.max(1, matrix.length)
  }, [data, settings])
  const includedCountForNemerow = settings ? settings.included.filter(Boolean).length : 0
  const nemerowFactor = includedCountForNemerow > 1 ? (includedCountForNemerow - 1) / includedCountForNemerow : 1

  if (resources.status === 'loading' || (data && !settings)) {
    return <PageSkeleton label="가중·통합을 불러오는 중입니다." />
  }
  if (resources.status === 'error') {
    return <ErrorState pageTitle="4 가중·통합" title="가중·통합을 불러올 수 없습니다" error={resources.error} onRetry={reload} />
  }
  if (!data || !settings) return null

  const weightingActive = settings.integration === 'additive'
  const hasPcaWeightSources = Boolean(settings.weightOverrides?.commonality && settings.weightOverrides?.variance_ratio)
  const pcaWeightingUnavailable = !hasPcaWeightSources
  const rePca = settings.weighting === 'repca' ? rePcaWeighting(data, settings.included) : null
  const maxRegion = result ? Math.max(...result.regional.map((r) => r.mean), 1) : 1
  const includedBasis = settings.basis.filter((_, index) => settings.included[index])
  const literatureCount = includedBasis.filter((basis) => basis === 'literature').length
  const cohortCount = includedBasis.filter((basis) => basis === 'cohort').length
  const basisDescription = settings.preset ? presetHeadline(settings) ?? '' : literatureCount > 0 && cohortCount > 0
    ? `선택한 지표 중 ${literatureCount}개는 문헌 기준(절대 기준), ${cohortCount}개는 관측 분포 기준(상대 기준)을 사용합니다.`
    : cohortCount > 0
      ? `선택한 ${cohortCount}개 지표 모두 이 자료의 관측 분포 기준(상대 기준)으로 계산한 점수입니다.`
      : `선택한 ${literatureCount}개 지표 모두 문헌 기준(절대 기준)을 사용합니다.`
  const setWeighting = (weighting: WeightingKey) => setSettings((s) => (s ? { ...s, weighting } : s))
  const setIntegration = (integration: IntegrationKey) => setSettings((s) => (s ? { ...s, integration } : s))
  const setCut = (i: number, value: number) =>
    setSettings((s) => {
      if (!s) return s
      const gradeCuts = [...s.gradeCuts]
      gradeCuts[i] = value
      return { ...s, gradeCuts }
    })

  return (
    <div className="observed-page shi-page">
      <PageHeader title="4 가중·통합" description="지표 점수를 하나의 지수로 묶는 가중치·통합 방법과 등급 구간을 정합니다." />
      <ActiveFrameworkNotice />

      {settings.preset ? <section className="content-panel" aria-label={settings.preset === 'cash-v2' ? 'v2 가중치' : '농과원 고정 가중치'}><h2>{BUILTIN_FRAMEWORKS[settings.preset].name}</h2><p>{settings.preset === 'cash-v2' ? (settings.weighting === 'equal' ? '지표 단순평균(CASH)' : '재-PCA 고정 가중(선택)') : '고정 가중치(재-PCA, 2025-07 기준)'} · 단순가법 · 등급 경계 20·40·60·80.</p>{presetChoicesDiffer(settings) && <StatusBadge tone="amber">기본과 다른 세부 선택</StatusBadge>}<ul className="shi-weight-list" aria-label="지표별 적용 가중치">{result?.indicators.filter((indicator) => indicator.included).map((indicator, index) => <li key={indicator.key}><span>{indicator.displayName}</span><strong>{((result.weights[index] ?? (NIAS_WEIGHTS[indicator.key] ?? 0)) * 100).toFixed(2)}%</strong></li>)}</ul></section> : <section className="content-panel shi-config" aria-labelledby="shi-config-title">
        <div className="shi-config__head">
          <SectionHeader id="shi-config-title" title="가중·통합 설정" />
          <div className="shi-config__actions">
            <button type="button" className="button button--quiet" onClick={resetToDefault}>
              <RotateCcw size={16} aria-hidden="true" /> 기본값
            </button>
          </div>
        </div>
        <div className="shi-config__grid">
          <div className="shi-config__group">
            <span className="shi-config__label"><FlaskConical size={16} aria-hidden="true" /> 통합 방법</span>
            <div className="seg" role="group" aria-label="통합 방법">
              {INTEGRATION_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  className={`seg__btn ${settings.integration === opt.key ? 'seg__btn--active' : ''}`}
                  aria-pressed={settings.integration === opt.key}
                  onClick={() => setIntegration(opt.key)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {settings.integration === 'area' ? (
              <span className="shi-config__hint">가능한 모든 지표 배열의 평균 레이더 면적 ((ΣS)² − ΣS²) / (n(n−1))을 씁니다 — 지표 순서와 무관합니다.</span>
            ) : null}
            {settings.integration === 'nemerow' && nemerowZeroShare !== null ? (
              <span className="shi-config__hint">√((평균² + 최저²)/2) × (n−1)/n. 포장의 {Math.round(nemerowZeroShare * 100)}%는 0점 지표가 있어 최저 항이 0입니다 — 그 포장은 평균 점수의 약 {(Math.SQRT1_2 * nemerowFactor).toFixed(2)}배가 됩니다.</span>
            ) : null}
            {settings.integration !== 'additive' && includedCountForNemerow === 1 && (
              <span className="shi-config__hint">지표가 하나이면 Nemerow·면적법은 단일 지표 예외식을 적용합니다. 위의 다지표 식과 결과가 다릅니다.</span>
            )}
            {settings.integration !== 'additive' && result ? (
              <span className="shi-config__hint">등급 경계({sanitizeCuts(settings.gradeCuts).join('·')})는 단순가법 기준입니다. 이 방법의 지수 사분위는 {result.overall.p25.toFixed(1)}–{result.overall.p75.toFixed(1)}입니다 — 등급 구간을 함께 검토하세요.</span>
            ) : null}
          </div>
          <div className="shi-config__group">
            <span className="shi-config__label"><Scale size={16} aria-hidden="true" /> 가중치</span>
            <div className="seg" role="group" aria-label="가중치">
              {WEIGHTING_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  className={`seg__btn ${weightingActive && settings.weighting === opt.key ? 'seg__btn--active' : ''}`}
                  aria-pressed={weightingActive && settings.weighting === opt.key}
                  disabled={!weightingActive || (pcaWeightingUnavailable && (opt.key === 'commonality' || opt.key === 'variance_ratio'))}
                  onClick={() => setWeighting(opt.key)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {!weightingActive && <span className="shi-config__hint">가중치는 단순가법에만 적용됩니다.</span>}
            {weightingActive && pcaWeightingUnavailable && <span className="shi-config__hint">공통성·분산비율은 PCA-MDS 선발 체계에서만 사용합니다. PCA 가중은 어떤 선발 방법에도 쓸 수 있습니다.</span>}
            {weightingActive && (settings.weighting === 'commonality' || settings.weighting === 'variance_ratio') && (
              <span className="shi-config__hint">탐색적 민감도 분석 · 표본 PCA 구조를 반영한 가중치입니다.</span>
            )}
            {weightingActive && (settings.weighting === 'entropy' || settings.weighting === 'critic') && (
              <span className="shi-config__hint">
                {settings.weighting === 'entropy' ? '엔트로피' : 'CRITIC'} · 지금 고른 지표의 점수 분포로 계산한 탐색적 가중치입니다.
              </span>
            )}
            {weightingActive && settings.weighting === 'repca' && rePca && (
              <span className="shi-config__hint">
                PCA 가중 · 지금 고른 {settings.included.filter(Boolean).length}개 지표(선발 방법과 무관)로 주성분분석을 다시 해 {rePca.components.length}개 주성분(고유값 &gt; 1, 누적 설명력 {(rePca.cumulative * 100).toFixed(1)}%)을 남기고, 지표마다 가장 크게 적재된 주성분의 설명분산 비율을 가중으로 줍니다(합 1).
                {rePca.components.some((component) => component.members.length === 0) ? ` 가장 크게 적재된 지표가 없는 주성분은 가중에 쓰이지 않습니다.` : ''}
              </span>
            )}
          </div>
          <div className="shi-config__group shi-config__group--cuts">
            <span className="shi-config__label">등급 구간</span>
            <div className="shi-cuts">
              {settings.gradeCuts.map((cut, i) => (
                <label key={i} className="shi-cut">
                  <span>{['낮음', '보통', '높음', '매우 높음'][i]}</span>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={cut}
                    onChange={(e) => { setCutNotice(''); setCut(i, Number(e.target.value)) }}
                    onBlur={finishCuts}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) e.currentTarget.blur() }}
                    aria-label={`${['낮음', '보통', '높음', '매우 높음'][i]} 시작 점수`}
                  />
                </label>
              ))}
            </div>
            <span className="shi-config__hint" role="status">{cutNotice}</span>
          </div>
        </div>
        {weightingActive && settings.weighting === 'repca' && rePca && rePca.components.length > 0 ? (
          <table className="fw-matrix shi-repca" aria-label="PCA 가중 주성분별 가중치">
            <thead>
              <tr><th scope="col">주성분</th><th scope="col">설명분산</th><th scope="col">지표</th><th scope="col">지표당 가중</th></tr>
            </thead>
            <tbody>
              {rePca.components.map((component, c) => (
                <tr key={c}>
                  <th scope="row">PC{c + 1}</th>
                  <td>{(component.varianceRatio * 100).toFixed(1)}%</td>
                  <td>{component.members.length
                    ? component.members.map((i, k) => <span key={i}>{k > 0 ? ' · ' : ''}<span className="shi-repca__name">{data.indicators[i].displayName}</span></span>)
                    : '배정된 지표 없음'}</td>
                  <td>{component.members.length ? component.weightPerIndicator.toFixed(3) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        {result && weightingActive && isObjectiveWeighting(settings.weighting) && settings.weighting !== 'repca' ? (
          <ul className="shi-weight-list" aria-label="지표별 가중치">
            {result.indicators.filter((indicator) => indicator.included).map((indicator, i) => (
              <li key={indicator.key}>
                <span>{indicator.displayName}</span>
                <strong>{(result.weights[i] * 100).toFixed(1)}%</strong>
              </li>
            ))}
          </ul>
        ) : null}
      </section>}

      {result ? (
        <>
          {/* 휴대폰: 설정을 바꾸면 결과가 한 화면 넘게 아래라, 결과 판에 닿기 전까지 화면 아래에 요약 한 줄을 붙여 둔다(10-13 UX 점검 M1). */}
          <div className="shi-sticky-summary">
            <span><strong>SHI {result.overall.mean.toFixed(1)}</strong>{spread ? ` · 가장 많은 등급 ${spread.dominantLabel} ${Math.round(spread.dominantShare * 100)}%` : ''}</span>
            <button type="button" className="button button--secondary"
              onClick={() => document.getElementById('shi-overview-title')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })}>결과 보기</button>
          </div>
          <section className="content-panel shi-overview" aria-labelledby="shi-overview-title">
            <SectionHeader id="shi-overview-title" title="전체 SHI"
              description={basisDescription}
              action={(
                <div className="fw-export" role="group" aria-label="결과 내려받기">
                  <button type="button" className="fw-export__btn"
                    onClick={() => downloadCsv(`${fileSafeName(resolved.project.name)}-포장별-SHI-${todayStamp()}.csv`, fieldResultCsv(data, settings, result))}>
                    <Download size={16} aria-hidden="true" /> 포장별 CSV
                  </button>
                  <button type="button" className="fw-export__btn"
                    onClick={() => downloadCsv(`${fileSafeName(resolved.project.name)}-지표별-${todayStamp()}.csv`, indicatorResultCsv(settings, result, data))}>
                    <Download size={16} aria-hidden="true" /> 지표별 CSV
                  </button>
                </div>
              )} />
            <div className="shi-overview__grid">
              <div className="shi-big">
                <span className="shi-big__value">{result.overall.mean.toFixed(1)}</span>
                <span className="shi-big__unit">/ 100 (평균)</span>
                {overallCi && (
                  <span className="shi-big__ci" title={ciUnitSentence(ciUnit)}>95% CI {overallCi.lo.toFixed(1)}–{overallCi.hi.toFixed(1)} · {ciUnitCaption(ciUnit)}</span>
                )}
                <CiUnitControl state={ciUnit} />
              </div>
              <dl className="shi-overview__stats">
                <div><dt>중앙값</dt><dd>{result.overall.median.toFixed(1)}</dd></div>
                <div><dt>사분위(25–75)</dt><dd>{result.overall.p25.toFixed(1)}–{result.overall.p75.toFixed(1)}</dd></div>
                <div><dt>범위</dt><dd>{result.overall.min.toFixed(1)}–{result.overall.max.toFixed(1)}</dd></div>
              </dl>
            </div>
            <div className="shi-grades">
              <GradeBar result={result} />
              <ul className="shi-grades__legend">
                {result.grades.map((grade) => (
                  <li key={grade.label}>
                    <span className={`shi-grade-dot ${GRADE_TONE[grade.label] ?? ''}`} aria-hidden="true" />
                    {grade.label} <strong>{grade.count}</strong>
                    <span className="shi-grades__range">({grade.lower}–{grade.upper})</span>
                  </li>
                ))}
              </ul>
              {spread?.concentrated ? (
                <p className="mds-warning" role="status">
                  <StatusBadge tone="amber">등급 쏠림</StatusBadge>
                  {spread.dominantLabel} {Math.round(spread.dominantShare * 100)}% · 포장이 든 등급 {spread.occupied}/5 · 균등도 {spread.evenness.toFixed(2)}
                </p>
              ) : null}
              {boundaryNear !== null && (
                <p className="shi-grades__caption shi-grades__margin">
                  등급 경계 ±{BOUNDARY_MARGIN}점 이내 <strong>{boundaryNear.toLocaleString()}포장</strong> — 작은 점수 변화로도 등급이 바뀔 수 있는 포장입니다.
                </p>
              )}
            </div>
            {(() => {
              const split = basisDecomposition(result, settings)
              if (!split.literature && !split.cohort) return null
              return (
                <div className="shi-basis-split">
                  <dl className="shi-overview__stats">
                    {split.literature && (
                      <div><dt>문헌 기준(절대) {split.literature.count}종 평균</dt><dd>{split.literature.mean.toFixed(1)}</dd></div>
                    )}
                    {split.cohort && (
                      <div><dt>관측 분포 기준(상대) {split.cohort.count}종 평균</dt><dd>{split.cohort.mean.toFixed(1)}</dd></div>
                    )}
                  </dl>
                </div>
              )
            })()}
            <details className="shi-readme disc">
              <summary><span className="disc__label">결과 읽는 법</span><DisclosureChevron /></summary>
              <ul>
                <li>95% 신뢰구간(CI)은 부트스트랩 재표집(B={CI_RESAMPLES.toLocaleString()})의 통계적 불확실성만 반영합니다. {ciUnitSentence(ciUnit)} 측정오차·기준 선택의 불확실성은 따로 검토할 항목입니다.</li>
                <li>문헌 기준(절대) 점수는 문헌 기준값에 대한 충족도, 관측 분포 기준(상대) 점수는 기준분포 안에서의 상대 위치입니다. 기준별 평균은 지표 균등 평균으로 나눈 참고값이고, 위 SHI는 고른 가중·통합 방법을 따릅니다.</li>
                <li>여러 지표를 평균하면 높은 값과 낮은 값이 상쇄되어 지수가 중앙으로 수렴합니다. 양 극단 등급의 빈도가 낮은 것은 주로 이 때문이며, 통합 방법에 따라 분포 형태가 달라집니다.</li>
                <li>등급 경계 ±{BOUNDARY_MARGIN}점은 표시를 위한 기준입니다.</li>
              </ul>
            </details>
          </section>

          <section className="content-panel" aria-labelledby="shi-region-title">
            <SectionHeader id="shi-region-title" title="권역별 SHI 평균" />
            <ul className="shi-region-list">
              {result.regional.map((region) => {
                const ci = regionCis?.get(region.region) ?? null
                return (
                  <li key={region.region}>
                    <span className="shi-region__name">{region.region}</span>
                    <span className="shi-region__track"><span className="shi-region__fill" style={{ width: `${(region.mean / maxRegion) * 100}%` }} /></span>
                    <span className="shi-region__value">
                      <span className="shi-region__mean">{region.mean.toFixed(1)}<span className="shi-region__n"> · n={region.n}</span></span>
                      {ci && <span className="shi-region__ci">(95% CI {ci.lo.toFixed(1)}–{ci.hi.toFixed(1)})</span>}
                    </span>
                  </li>
                )
              })}
            </ul>
            <p className="shi-grades__caption">괄호는 권역 평균의 95% 신뢰구간(CI)입니다. 권역 표본(n)이 작을수록 구간이 넓어집니다.</p>
          </section>
        </>
      ) : (
        <section className="content-panel">
          <p className="shi-empty">3 점수화에서 지표를 최소 1개 선택하면 지수가 계산됩니다.</p>
        </section>
      )}

      <MethodReferenceLink stage="integration" />

      <StageFlowFooter current={4} />
    </div>
  )
}
