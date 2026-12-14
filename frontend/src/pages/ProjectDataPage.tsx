import { ArrowRight, CheckCircle2, Database, FileWarning } from 'lucide-react'
import { PageHeader } from '../ui'
import { StageFlowFooter } from '../observed/stage-flow'
import { SectionHeader } from '../components/States'
import { localDatasetExclusions, localDatasetIndicators } from '../workspace/catalog'
import { RECOMMENDED_COMPLETE_ROWS } from '../workspace/csv-import'
import { useProjectDataset } from '../workspace/ProjectDatasetContext'
import type { IndicatorDomain } from '../workspace/types'

const DOMAIN_LABEL: Record<IndicatorDomain, string> = { physical: '물리성', chemical: '화학성', biological: '생물성' }
const DOMAIN_ORDER: IndicatorDomain[] = ['physical', 'chemical', 'biological']
import { ObservedDataPage } from './ObservedDataPage'

function LocalProjectDataPage() {
  const { resolved } = useProjectDataset()
  const dataset = resolved.dataset
  if (dataset.kind !== 'local') return null
  const retainedRate = dataset.completeRows / dataset.totalRows
  const indicators = localDatasetIndicators(dataset)
  const exclusions = localDatasetExclusions(dataset)
  const excludedKeys = new Set(exclusions.map((entry) => entry.key))
  const nameOf = new Map(indicators.map((indicator) => [indicator.key, indicator.displayName]))
  const analysisCount = indicators.length - exclusions.length
  const missingDomains = DOMAIN_ORDER.filter((domain) => !indicators.some((indicator) => indicator.domain === domain && !excludedKeys.has(indicator.key)))
  return (
    <div className="observed-page">
      <PageHeader title="0 자료 확인" />

      <section className="content-panel" aria-labelledby="local-cohort-title">
        <SectionHeader id="local-cohort-title" title="완전사례 선별" description={`올린 지표 ${indicators.length}개가 모두 측정된 행(완전사례)만 분석에 씁니다. 결측값은 대치하지 않습니다.`} />
        <div className="cohort-flow" aria-label="완전사례 선별 흐름">
          <article><small>파일</small><strong>{dataset.totalRows.toLocaleString('ko-KR')}행</strong><span>{dataset.fileName}</span></article>
          <ArrowRight size={18} aria-hidden="true" />
          <article><small>제외</small><strong>{dataset.excludedRows.toLocaleString('ko-KR')}행</strong><span>결측이 있는 행</span></article>
          <ArrowRight size={18} aria-hidden="true" />
          <article><small>완전사례</small><strong>{dataset.completeRows.toLocaleString('ko-KR')}행</strong><span>{(retainedRate * 100).toFixed(1)}% 유지</span></article>
        </div>
        {dataset.completeRows < RECOMMENDED_COMPLETE_ROWS ? (
          <p className="mds-note mds-note--warn" role="note">완전사례 {dataset.completeRows}행으로 권장 {RECOMMENDED_COMPLETE_ROWS}행보다 적습니다. 관측 분포 기준 점수(5·25·75·95백분위)와 대표지표 선발이 몇 개 포장 값에 크게 좌우됩니다.</p>
        ) : null}
        <p className="workspace-footnote"><CheckCircle2 size={16} aria-hidden="true" /> 완전 동일 중복행 {dataset.exactDuplicateRows.toLocaleString('ko-KR')}개 · 권역 {dataset.regionCount.toLocaleString('ko-KR')}개입니다.</p>
      </section>

      <section className="content-panel" aria-labelledby="local-contract-title">
        <SectionHeader id="local-contract-title" title="입력 자료 기준" />
        <dl className="local-data-contract">
          <div><dt>지표</dt><dd>올린 지표 {indicators.length}개 · 분석 지표 {analysisCount}개</dd></div>
          <div><dt>독립 분석단위</dt><dd>한 행 = 한 개의 독립 포장시료 · 업로드 시 확인</dd></div>
          <div><dt>권역</dt><dd>{dataset.regionCount}개 · 권역 열이 없으면 전체를 한 권역으로 처리</dd></div>
        </dl>
      </section>

      <section className="content-panel" aria-labelledby="local-indicators-title">
        <SectionHeader id="local-indicators-title" title={`분석 지표 ${analysisCount}개`} description="알아본 지표와 추가한 지표입니다." />
        <ul className="local-indicator-groups">
          {DOMAIN_ORDER.map((domain) => {
            const members = indicators.filter((indicator) => indicator.domain === domain)
            if (members.length === 0) return null
            return (
              <li key={domain}>
                <strong>{DOMAIN_LABEL[domain]} {members.filter((indicator) => !excludedKeys.has(indicator.key)).length}</strong>
                <span>{members.map((indicator) => `${indicator.displayName}${indicator.source === 'custom' ? '(추가)' : ''}${excludedKeys.has(indicator.key) ? '(중복 제외)' : ''}`).join(' · ')}</span>
              </li>
            )
          })}
        </ul>
        {exclusions.length > 0 ? (
          <p className="mds-note">중복 제외: {exclusions.map((entry) => ('pairKey' in entry
            ? `${nameOf.get(entry.key)}(${nameOf.get(entry.pairKey)}와 r = ${entry.r.toFixed(3)})`
            : `${nameOf.get(entry.key)}(${entry.groupKeys.map((key) => nameOf.get(key)).join('·')}로 R² = ${entry.r2.toFixed(3)})`)).join(' · ')}. 분포 확인 화면에는 남고 대표지표 선발·SHI에는 넣지 않습니다.</p>
        ) : null}
        {missingDomains.length > 0 ? (
          <p className="mds-note">{missingDomains.map((domain) => DOMAIN_LABEL[domain]).join('·')} 지표가 없어 SHI는 {DOMAIN_ORDER.filter((domain) => !missingDomains.includes(domain)).map((domain) => DOMAIN_LABEL[domain]).join('·')}만 반영합니다. 지표 구성이 다른 SHI끼리는 점수를 직접 비교하지 않습니다.</p>
        ) : null}
      </section>

      <section className="content-panel" aria-labelledby="local-privacy-title">
        <SectionHeader id="local-privacy-title" title="분석 기준" />
        <div className="local-boundary-grid">
          <article><CheckCircle2 size={20} aria-hidden="true" /><div><h3>입력 자료</h3><p>완전사례와 권역 구성으로 분석에 쓰인 자료 범위를 확인합니다.</p></div></article>
          <article><Database size={20} aria-hidden="true" /><div><h3>지표 행렬</h3><p>올린 지표 {analysisCount}개의 숫자로 점수화·선발 입력을 구성합니다.</p></div></article>
          <article><FileWarning size={20} aria-hidden="true" /><div><h3>관측 분포 시작값</h3><p>측정방법 동등성 확인 뒤 문헌 기준을 검토합니다.</p></div></article>
        </div>
        {dataset.ignoredColumns.length > 0 ? <p className="mds-note">분석 제외 열: {dataset.ignoredColumns.join(' · ')}</p> : null}
      </section>

      <StageFlowFooter current={0} />
    </div>
  )
}

export function ProjectDataPage() {
  const { resolved } = useProjectDataset()
  return resolved.dataset.kind === 'provided' ? <ObservedDataPage /> : <LocalProjectDataPage />
}
