import { ArrowRight, BookOpen, Database, FlaskConical, MapPinned, Scale, ShieldCheck, Sigma, SlidersHorizontal, Stethoscope } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Link, useLocation } from 'react-router'
import { NiasPresetPicker } from '../components/scoring/NiasPresetPicker'
import { currentSettingsFrom, hasBuiltinFrameworks } from '../observed/preset-registry'
import { useSoilSystem } from '../context/SoilSystemContext'
import { useWorkingFramework } from '../context/WorkingFrameworkContext'
import { useProjectDataset } from '../workspace/ProjectDatasetContext'

// 프로젝트 개요(문서 사이트의 첫 쪽): 이 프로젝트가 무엇인지 설명하고, 자료 요약 카드 3장 + 절차 카드로
// 각 단계를 바로 연다. 사이드바와 같은 이름·순서를 쓴다. 단계 상태 값은 붙이지 않는다(연구자 결정).

const STEPS = [
  { path: 'data', num: '0', label: '자료 확인', icon: Database, text: '분석에 쓸 지표와 포장을 확인합니다.' },
  { path: 'distribution', num: '1', label: '분포·전처리', icon: SlidersHorizontal, text: '지표별 분포·왜도를 보고 이상치 처리와 변수 변환을 고릅니다.' },
  { path: 'indicators', num: '2', label: '대표지표 선발', icon: Sigma, text: 'PCA-MDS 등으로 정보가 중복되지 않는 대표지표를 선발합니다.' },
  { path: 'scoring', num: '3', label: '점수화', icon: FlaskConical, text: '측정값을 0–100 점수로 바꾸는 함수와 기준값을 정합니다.' },
  { path: 'integration', num: '4', label: '가중·통합', icon: Scale, text: '가중치와 통합 방법, 등급 구간을 정해 토양건강성 지수(SHI)를 계산합니다.' },
  { path: 'validation', num: '5', label: '검증·저장', icon: ShieldCheck, text: '민감도와 기본 체계와의 일치를 보고 평가체계를 저장·비교합니다.' },
  { path: 'assessment', num: '6', label: '건강성 평가', icon: MapPinned, text: '저장한 평가체계를 이 자료 전체에 적용해 권역·영역·지표별 건강성을 봅니다.' },
] as const

export function ProjectOverviewPage() {
  const { base, label } = useSoilSystem()
  const { resolved, sourceLabel } = useProjectDataset()
  const { data, settings, setSettings } = useWorkingFramework()
  const { hash } = useLocation()
  const pageRef = useRef<HTMLDivElement>(null)
  const showFrameworks = Boolean(data && settings && hasBuiltinFrameworks(data, resolved.dataset.landUse))
  // 단계 화면의 '평가체계 바꾸기'로 들어오면 고르는 자리로 옮긴다(휴대폰에서는 자료 카드 아래에 있다).
  useEffect(() => {
    if (hash !== '#framework' || !showFrameworks) return
    const target = pageRef.current?.querySelector<HTMLElement>('#framework')
    if (target && typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'start' })
  }, [hash, showFrameworks])
  const dataset = resolved.dataset
  const indicatorCount = dataset.kind === 'provided' ? dataset.indicatorCount : dataset.indicatorKeys.length
  const regions = dataset.kind === 'provided' ? dataset.regions : dataset.regionCount
  const facts = [
    { label: '자료', value: `${sourceLabel} · ${label}`, hint: dataset.kind === 'provided' ? dataset.name : dataset.fileName },
    { label: '완전사례', value: `${dataset.completeRows.toLocaleString('ko-KR')}포장`, hint: `전체 ${dataset.totalRows.toLocaleString('ko-KR')}행 · 권역 ${regions}` },
    { label: '지표', value: `${indicatorCount}개`, hint: data ? `점수화 대상 ${data.indicators.length}개` : '물리·화학·생물성' },
  ]
  return (
    <div className="docs-page" ref={pageRef}>
      <div className="docs-page__intro ui-page-header">
        <h1 className="sr-only">개요</h1>
      </div>

      <section className="docs-cards" aria-label="자료 요약">
        {facts.map((fact) => (
          <div className="docs-card docs-card--fact" key={fact.label}>
            <span className="docs-card__label">{fact.label}</span>
            <strong className="docs-card__value">{fact.value}</strong>
            <span className="docs-card__hint">{fact.hint}</span>
          </div>
        ))}
      </section>

      {showFrameworks && data && settings ? (
        <NiasPresetPicker
          id="framework"
          panelClassName="docs-panel"
          data={data}
          settings={settings}
          landUse={resolved.dataset.landUse}
          onChange={setSettings}
          onCurrent={() => setSettings(currentSettingsFrom(data, settings))}
        />
      ) : null}

      <section className="docs-panel" aria-labelledby="overview-steps-title">
        <div className="docs-panel__head">
          <h2 id="overview-steps-title">평가체계 만들기</h2>
        </div>
        <ol className="docs-steps" aria-label="평가체계 만들기 단계">
          {STEPS.map(({ path, num, label: stepLabel, icon: Icon, text }) => (
            <li key={path}>
              <Link className="docs-step" to={`${base}/${path}`}>
                <span className="docs-step__num" aria-hidden="true">{num}</span>
                <span className="docs-step__body">
                  <strong><Icon size={16} aria-hidden="true" />{stepLabel}</strong>
                  <span>{text}</span>
                </span>
                <ArrowRight size={16} aria-hidden="true" className="docs-step__arrow" />
              </Link>
            </li>
          ))}
        </ol>
      </section>

      <section className="docs-cards docs-cards--two" aria-label="결과와 참고">
        <Link className="docs-card docs-card--link" to={`${base}/diagnosis`}>
          <span className="docs-card__label"><Stethoscope size={16} aria-hidden="true" />결과</span>
          <strong className="docs-card__value">내 포장 진단</strong>
          <span className="docs-card__hint">만든 평가체계로 내 포장 값을 넣어 SHI와 제약요인을 봅니다.</span>
        </Link>
        <Link className="docs-card docs-card--link" to={`${base}/methods`}>
          <span className="docs-card__label"><BookOpen size={16} aria-hidden="true" />참고</span>
          <strong className="docs-card__value">계산 방법·근거</strong>
          <span className="docs-card__hint">계산 순서, 지표별 점수 기준의 근거 문헌{dataset.kind === 'provided' ? ', 권역 자료' : ''}.</span>
        </Link>
      </section>

      <div className="stageflow-footer">
        <span aria-hidden="true" />
        <Link className="button button--primary" to={`${base}/data`}>시작: 0 자료 확인 <ArrowRight size={16} aria-hidden="true" /></Link>
      </div>
    </div>
  )
}
