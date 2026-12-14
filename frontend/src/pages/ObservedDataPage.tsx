import { ArrowRight, Ban, CircleCheck, Info, TriangleAlert } from 'lucide-react'
import { PageHeader } from '../ui'
import { InlineNotice, SectionHeader, StatusBadge } from '../components/States'
import { useObservedSnapshot } from '../context/ObservedResearchContext'
import { StageFlowFooter } from '../observed/stage-flow'
import { formatCount, formatPercent } from '../utils/format'
import { metadataFieldLabel, metadataStatusLabel, plainResearchNote } from '../observed/presentation'

export function ObservedDataPage() {
  const snapshot = useObservedSnapshot()
  const { cohort, qc, studyContract } = snapshot
  const completeRate = cohort.completeCaseSamples / cohort.totalSamples
  const isUpland = snapshot.schemaVersion === 'observed-upland-site-snapshot-v0.1'

  return (
    <div className="observed-page">
      <PageHeader title="0 자료 확인" />

      <section className="content-panel observed-cohort" aria-labelledby="observed-cohort-title">
        <SectionHeader
          id="observed-cohort-title"
          title="완전사례 선별"
          description={`후보 지표 ${formatCount(cohort.candidateIndicators)}개가 모두 측정된 포장(완전사례)만 분석에 씁니다. 결측값은 대치하지 않습니다.`}
        />
        <div className="cohort-flow" aria-label="완전사례 선별 흐름">
          <article><small>원자료</small><strong>{formatCount(cohort.totalSamples)}포장</strong><span>한 행 = 한 포장</span></article>
          <ArrowRight size={18} aria-hidden="true" />
          <article><small>제외</small><strong>{formatCount(cohort.excludedCompleteCaseSamples)}포장</strong><span>결측이 있는 포장</span></article>
          <ArrowRight size={18} aria-hidden="true" />
          <article><small>완전사례</small><strong>{formatCount(cohort.completeCaseSamples)}포장</strong><span>{formatPercent(completeRate, 1)} 유지</span></article>
        </div>
        <InlineNotice tone="success">
          <CircleCheck size={18} aria-hidden="true" />
          <span>분석 지표 {formatCount(cohort.candidateIndicators)}개, 완전 동일 중복행 {formatCount(cohort.exactDuplicateRows)}개입니다.</span>
        </InlineNotice>
      </section>

      <section className="content-panel" aria-label="QC 검토 항목">
        <SectionHeader
          title="검토할 점"
          description={`결측 ${formatCount(qc.missingMeasurementCells)}칸(${formatCount(qc.missingMeasurementRows)}행) 포함.`}
        />
        <ul className="observed-qc-list">
          {qc.issues.map((issue) => (
            <li key={issue.code}>
              <span className="observed-qc-list__icon" aria-hidden="true"><TriangleAlert size={18} /></span>
              <div><h3>{issue.label}</h3><p>{plainResearchNote(issue.detail)}</p></div>
              <StatusBadge tone="amber">{formatCount(issue.count)}건</StatusBadge>
            </li>
          ))}
        </ul>
      </section>

      <section className="content-panel" aria-label="연구설계 제외 열">
        <SectionHeader
          title="처음부터 쓰지 않는 열"
        />
        <div className="observed-exclusion-grid">
          {studyContract.excludedByDesign.map((item) => (
            <article key={item.columnName}>
              <span aria-hidden="true"><Ban size={18} /></span>
              <div><h3>{item.columnName}</h3><p>{plainResearchNote(item.reason)}</p><small>결측으로 처리하지 않음</small></div>
            </article>
          ))}
        </div>
      </section>

      <section className="content-panel" aria-label="해석 전 확인 정보">
        <SectionHeader
          title="해석할 때 알아 둘 한계"
        />
        <div className="metadata-limit-grid">
          {studyContract.metadataLimits.filter((limit) => limit.field !== 'ap_acronym_full_name').map((limit) => (
            <article key={limit.field}>
              <div><Info size={18} aria-hidden="true" /><h3>{metadataFieldLabel(limit.field)}</h3></div>
              <p>{isUpland && limit.field === 'sampling_depth' ? '채취 깊이는 표토 0–15 cm입니다(연구진 확인).' : plainResearchNote(limit.detail)}</p>
              <StatusBadge tone={limit.status === 'not_available' && !(isUpland && limit.field === 'sampling_depth') ? 'red' : 'amber'}>
                {isUpland && limit.field === 'sampling_depth' ? '확인됨' : metadataStatusLabel(limit.status)}
              </StatusBadge>
            </article>
          ))}
        </div>
      </section>

      <StageFlowFooter current={0} />
    </div>
  )
}
