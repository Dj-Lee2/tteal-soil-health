import { Bookmark, Download } from 'lucide-react'
import { PageHeader } from '../ui'
import { useMemo, useState } from 'react'
import { ErrorState, PageSkeleton, SectionHeader, StatusBadge } from '../components/States'
import { useWorkingFramework } from '../context/WorkingFrameworkContext'
import { FrameworkCompare } from '../observed/FrameworkCompare'
import { FrameworkAdoption } from '../observed/FrameworkAdoption'
import { MethodReferenceLink } from '../observed/MethodReference'
import { ciUnitCaption, useCiUnit } from '../observed/ci-unit'
import { regionalEpsilonSquared, stratifiedBootstrapMeanCi, regionExtremes, sensitivityIndex, tdsReference } from '../observed/shi-frameworks'
import { compareWithDefaultTds, TDS_REFERENCE_DESCRIPTION } from '../observed/tds-validation'
import { gradeSpread } from '../observed/shi-recompute'
import { TermList } from '../components/TermList'
import { downloadText, fileSafeName, todayStamp } from '../observed/download'
import { presetHeadline } from '../observed/preset-registry'
import { StageFlowFooter } from '../observed/stage-flow'

const CI_RESAMPLES = 1000

export function WorkingValidationPage() {
  const {
    resources, reload, data, settings, result,
    frameworks, legacyFrameworksDetected, incompatibleFrameworksDetected, incompatibleFrameworks, deleteIncompatibleFramework,
    saveFramework, deleteFramework, renameFramework, loadFramework, undoFrameworkLoad,
    adoption, adoptFramework, clearAdoption,
  } = useWorkingFramework()

  const tds = useMemo(() => (data ? tdsReference(data) : null), [data])
  // ⑤ 전체 SHI 카드도 ④와 같은 부트스트랩 95% CI를 표시한다.
  const ciUnit = useCiUnit(data ? data.regions.length : null)
  const overallCi = useMemo(() => (result && data && ciUnit.ready ? stratifiedBootstrapMeanCi(result.indices, data.regions, CI_RESAMPLES, 1, ciUnit.clusters) : null), [result, data, ciUnit.ready, ciUnit.clusters])
  // 저장하면 '저장했습니다'를 알린다(11-11 impeccable critique: 저장 확인이 없었다).
  const [savedNote, setSavedNote] = useState<string | null>(null)
  const [pendingDelete, setPendingDelete] = useState<number | null>(null)
  const handleSave = () => {
    const saved = saveFramework()
    if (saved?.status === 'saved') setSavedNote(`‘${saved.name}’(으)로 저장했습니다. 아래 비교표에 추가했습니다.`)
    else if (saved?.status === 'duplicate') setSavedNote(`같은 설정이 ‘${saved.name}’(으)로 이미 저장되어 있습니다.`)
    else setSavedNote('저장하지 못했습니다. 평가체계 저장 안내를 확인해 주세요.')
  }

  if (resources.status === 'loading' || (data && !settings)) {
    return <PageSkeleton label="검증·저장을 불러오는 중입니다." />
  }
  if (resources.status === 'error') {
    return <ErrorState pageTitle="5 검증·저장" title="검증·저장을 불러올 수 없습니다" error={resources.error} onRetry={reload} />
  }
  if (!data || !settings) return null

  const si = result ? sensitivityIndex(result) : null
  const epsilon = result ? regionalEpsilonSquared(result.indices, data.regions) : null
  const r2 = result && tds ? compareWithDefaultTds(data, settings, result, tds) : null
  const spread = result ? gradeSpread(result.grades) : null

  return (
    <div className="observed-page shi-page">
      <PageHeader title="5 검증·저장" description="작업 중 평가체계의 민감도(SI)·권역 판별력(ε²)·기본 TDS와의 선형 연관(R²)을 확인하고, 저장한 체계들과 비교합니다." />
      {settings.preset && <p className="mds-note">{presetHeadline(settings, '단순평균')}</p>}

      {legacyFrameworksDetected && (
        <div className="mds-applied" role="status">
          <span className="mds-applied__text">
            <strong>이전 계산 규칙으로 저장된 평가체계를 감지했습니다.</strong> v1 체계는 가중치 출처가 없어 v2 계산·비교 목록과 분리했습니다.
          </span>
        </div>
      )}

      {incompatibleFrameworksDetected && (
        <section className="content-panel" aria-labelledby="incompatible-fw-title">
          <SectionHeader id="incompatible-fw-title" title="분리된 평가체계" />
          <p>기준 자료의 판이 바뀌었거나 다른 자료로 저장한 체계는 현재 계산·비교에서 제외했습니다. 원본 JSON을 내보낼 수 있습니다.</p>
          <ul className="incompatible-fw-list">
            {incompatibleFrameworks?.map((fw) => (
              <li key={fw.index}>
                <span><strong>{fw.name}</strong> · 저장 시각 {fw.savedAt}</span>
                <button type="button" className="fw-export__btn" onClick={() => downloadText(`shi-framework-${fileSafeName(fw.name)}-${todayStamp()}.json`, 'application/json', fw.json)} aria-label={`${fw.name} JSON 내보내기`}><Download size={16} aria-hidden="true" /> JSON 내보내기</button>
                {pendingDelete === fw.index ? <>
                  <button type="button" className="fw-export__btn" onClick={() => { deleteIncompatibleFramework(fw.index); setPendingDelete(null) }} aria-label={`${fw.name} 삭제 확인`}>정말 삭제</button>
                  <button type="button" className="fw-export__btn" onClick={() => setPendingDelete(null)}>취소</button>
                </> : <button type="button" className="fw-export__btn" onClick={() => setPendingDelete(fw.index)} aria-label={`${fw.name} 삭제`}>삭제</button>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="content-panel" aria-labelledby="validation-metrics-title">
        <div className="shi-config__head">
          <SectionHeader id="validation-metrics-title" title="현재 평가체계 검증" />
          <button type="button" className="button button--primary" onClick={handleSave}>
            <Bookmark size={16} aria-hidden="true" /> 점검 후 평가체계 저장
          </button>
        </div>
        <p className="validation-saved" aria-live="polite">{savedNote}</p>
        {result ? (
          <>
          <div className="validation-metrics">
            <div className="validation-metric">
              <span className="validation-metric__label">민감도 SI</span>
              <strong className="validation-metric__value">{si !== null && Number.isFinite(si) ? si.toFixed(2) : '—'}</strong>
              <span className="validation-metric__hint" title={`${result.regional.length}개 권역 중 양 극단 두 권역만 사용하므로 권역별 표본 수가 적으면 불안정합니다.`}>권역 최고/최저 비 · 클수록 권역 간 변별력이 큼 ({regionExtremes(result)})</span>
              {settings.integration !== 'additive' ? <span className="validation-metric__hint">비(ratio)라 지수 척도에 의존 — 통합 방법이 다른 체계와는 ε²로 비교</span> : null}
            </div>
            <div className="validation-metric">
              <span className="validation-metric__label">권역 판별력 ε²</span>
              <strong className="validation-metric__value">{epsilon !== null && Number.isFinite(epsilon) ? epsilon.toFixed(3) : '—'}</strong>
              <span className="validation-metric__hint" title="Kruskal–Wallis H의 효과크기 ε² = H/(n−1)(Tomczak & Tomczak 2014). 순위만 쓰므로 통합 방법·척도와 무관합니다.">
                지수 순위 차이 중 권역으로 설명되는 몫 · 0–1, 클수록 권역 구별이 뚜렷함
              </span>
            </div>
            <div className="validation-metric">
              <span className="validation-metric__label">R² vs TDS</span>
              <strong className={`validation-metric__value${r2 && !/\d/.test(r2.display) ? ' validation-metric__value--text' : ''}`}>
                {r2?.display ?? '—'}
              </strong>
              <span className="validation-metric__hint" title={TDS_REFERENCE_DESCRIPTION}>{r2?.explanation}</span>
              <span className="validation-metric__hint" title="TDS는 같은 측정 지표로 만든 지수라 MDS-SHI와의 R²는 지표를 줄여도 정보가 남는지를 볼 뿐, 수량·전문가 판정 같은 외부 준거에 대한 타당도가 아닙니다(Bünemann 등 2018; Rinot 등 2019).">
                <StatusBadge tone="amber">내부 비교</StatusBadge> 외부 검증 아님
              </span>
            </div>
            <div className="validation-metric">
              <span className="validation-metric__label">등급 분포</span>
              <strong className="validation-metric__value">{spread ? spread.evenness.toFixed(2) : '—'}</strong>
              <span className="validation-metric__hint" title="정규화 Shannon 균등도 — 0이면 한 등급에 모두 집중, 1이면 다섯 등급에 균등 분포">
                {spread ? `균등도 · 가장 많은 등급 ${spread.dominantLabel} ${Math.round(spread.dominantShare * 100)}% · 포장이 든 등급 ${spread.occupied}/5` : ''}
              </span>
              {spread?.concentrated ? <span className="validation-metric__hint"><StatusBadge tone="amber">등급 쏠림</StatusBadge></span> : null}
            </div>
            <div className="validation-metric">
              <span className="validation-metric__label">전체 SHI</span>
              <strong className="validation-metric__value">{result.overall.mean.toFixed(1)}</strong>
              {overallCi && (
                <span className="validation-metric__ci">95% CI {overallCi.lo.toFixed(1)}–{overallCi.hi.toFixed(1)}</span>
              )}
              <span className="validation-metric__hint" title={`${ciUnitCaption(ciUnit)} 부트스트랩 B=${CI_RESAMPLES.toLocaleString()} · 측정오차·기준 불확실성은 포함하지 않음`}>{result.overall.n.toLocaleString()}포장 평균 · 중앙값 {result.overall.median.toFixed(1)}</span>
            </div>
          </div>
          <TermList terms={['SI', 'ε²', 'R²', 'TDS']} />
          </>
        ) : (
          <p className="shi-empty">3 점수화에서 지표를 최소 1개 선택하면 검증 지표가 계산됩니다.</p>
        )}
      </section>

      <FrameworkCompare
        data={data}
        current={settings}
        frameworks={frameworks}
        onLoad={loadFramework}
        onUndoLoad={undoFrameworkLoad}
        onDelete={deleteFramework}
        onRename={renameFramework}
      />

      <FrameworkAdoption frameworks={frameworks} adoption={adoption} onAdopt={adoptFramework} onClear={clearAdoption} />

      <MethodReferenceLink stage="validation" />

      <StageFlowFooter current={5} nextVariant="secondary" />
    </div>
  )
}
