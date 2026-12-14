import { ArrowRight, FileText } from 'lucide-react'
import type { ReactNode } from 'react'
import { EvaluationStageGateCard, MethodCard } from '../components/EvaluationCards'
import { EmptyState, ErrorState, InlineNotice, PageSkeleton, SectionHeader, StatusBadge } from '../components/States'
import { useObservedEvaluation } from '../context/ObservedEvaluationContext'
import {
  directionLabel,
  directionTone,
  dispositionLabel,
  dispositionTone,
  formatReferenceRange,
  methodFamilyLabel,
  referenceBasisLabel,
  referenceDomainLabel,
} from './evaluation-presentation'
import type {
  IndicatorScoringCandidate,
  MethodFamily,
  ObservedEvaluationFramework,
  ScoringDomain,
} from './evaluation-types'

// 구 평가 설계 실험실(/model-design/*, /shi/*)의 방법 레지스트리·근거 문서를
// 각 설계 단계 페이지의 '방법 설명·근거' 패널 콘텐츠로 흡수한 것.

export function EvaluationGate({
  children,
}: {
  children: (framework: ObservedEvaluationFramework) => ReactNode
}) {
  const { resources, reload } = useObservedEvaluation()
  if (resources.status === 'loading') {
    return <PageSkeleton label="평가 설계 방법을 불러오는 중입니다." />
  }
  if (resources.status === 'error') {
    return (
      <ErrorState
        title="평가 설계 방법을 확인할 수 없습니다"
        error={resources.error}
        onRetry={() => void reload()}
      />
    )
  }
  if (resources.status === 'unavailable') {
    return (
      <EmptyState
        title="평가 설계 방법 문서가 구성되지 않았습니다"
        description="평가 설계 방법을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요."
      />
    )
  }
  return <>{children(resources.framework)}</>
}

export function CandidatesReference() {
  return (
    <EvaluationGate>
      {(framework) => {
        const { referenceSource, indicatorCandidates } = framework
        const steps = [...indicatorCandidates.steps].sort((left, right) => left.stepOrder - right.stepOrder)
        return (
          <>
            <InlineNotice>
              <FileText size={18} aria-hidden="true" />
              <span>
                <strong>참고자료는 확정 평가법이 아니라 후보 설계안입니다.</strong> {referenceSource.title}을 기준으로 화면에 적용한 검토용 절차입니다.
              </span>
            </InlineNotice>

            <section className="content-panel" aria-label="지표 계보">
              <SectionHeader level={3}
                title={`제공 자료의 원 후보에서 분석 후보까지 (${indicatorCandidates.referenceCandidateCount}→${indicatorCandidates.analysisCandidateCount})`}
                description="제공 자료 기준 계보입니다. 내 데이터는 올린 지표와 데이터 확인 화면의 중복 점검 결과를 따릅니다."
              />
              <ol className="lineage-flow">
                {steps.map((step) => (
                  <li key={step.stepOrder}>
                    <div className="lineage-flow__counts">
                      <span>{step.inputCount}</span>
                      <ArrowRight size={16} aria-hidden="true" />
                      <span>{step.outputCount}</span>
                    </div>
                    <div>
                      <h4>{step.label}</h4>
                      <p>{step.detail}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </section>

            <section className="content-panel" aria-label="지표 후보 처리">
              <SectionHeader level={3}
                title="지표별 포함·제외 근거"
              />
              {(() => {
                // 같은 판정·사유인 지표는 한 줄로 묶는다(22개 카드에 같은 문장이 반복되던 것을 정리).
                const groups = new Map<string, typeof indicatorCandidates.indicators>()
                for (const indicator of indicatorCandidates.indicators) {
                  const key = `${indicator.disposition}\u0000${indicator.rationale}`
                  groups.set(key, [...(groups.get(key) ?? []), indicator])
                }
                return (
                  <ul className="candidate-groups">
                    {[...groups.values()].map((members) => (
                      <li key={`${members[0].disposition}-${members[0].referenceLabel}`}>
                        <div className="candidate-groups__head">
                          <StatusBadge tone={dispositionTone(members[0].disposition)}>{dispositionLabel(members[0].disposition)}</StatusBadge>
                          <span>{members.length}개</span>
                        </div>
                        <p className="candidate-groups__names">
                          {members.map((indicator) => indicator.referenceLabel).join(' · ')}
                        </p>
                        <p className="candidate-groups__reason">{members[0].rationale}</p>
                      </li>
                    ))}
                  </ul>
                )
              })()}
            </section>
          </>
        )
      }}
    </EvaluationGate>
  )
}

export function SelectionReference() {
  return (
    <EvaluationGate>
      {(framework) => {
        const methods = framework.methods.filter((method) => method.family === 'mds_selection')
        return (
          <section className="content-panel" aria-label="대표지표 선발 방법">
            <SectionHeader level={3}
              title="선발 방법 후보와 상태"
            />
            <div className="method-grid">
              {methods.map((method) => (
                <MethodCard key={method.methodId} method={method} />
              ))}
            </div>
          </section>
        )
      }}
    </EvaluationGate>
  )
}

const directionShapes = [
  { title: '상향형 (클수록 좋음)', detail: '값이 클수록 선형으로 0점에서 만점까지 오르고, 정한 범위를 벗어나면 0점 또는 만점으로 자릅니다.' },
  { title: '하향형 (작을수록 좋음)', detail: '값이 작을수록 만점이고, 정한 범위를 벗어나면 0점 또는 만점으로 자릅니다.' },
  { title: '최적범위형 (적정 구간이 좋음)', detail: '적정 구간에서 만점이고, 양쪽으로 갈수록 사다리꼴로 줄어듭니다.' },
]

const domainOrder: ScoringDomain[] = ['chemical', 'physical', 'biological']

function ScoringCandidateCard({ candidate }: { candidate: IndicatorScoringCandidate }) {
  return (
    <article className="scoring-candidate">
      <div className="scoring-candidate__head">
        <h5>{candidate.displayName}</h5>
        <StatusBadge tone={directionTone(candidate.directionCandidate)}>
          {directionLabel(candidate.directionCandidate)}
        </StatusBadge>
      </div>
      <dl className="scoring-candidate__facts">
        <div>
          <dt>기준값 후보</dt>
          {candidate.referenceLow === null && candidate.referenceHigh === null
            ? <dd className="scoring-candidate__pending">미확정</dd>
            : <dd className="mono">{formatReferenceRange(candidate)}</dd>}
        </div>
        <div>
          <dt>근거</dt>
          <dd>{referenceBasisLabel(candidate.referenceBasis)}</dd>
        </div>
      </dl>
      <p className="scoring-candidate__source">{candidate.sourceCitation}</p>
      {candidate.note ? <p className="scoring-candidate__note">{candidate.note}</p> : null}
    </article>
  )
}

export function ScoringReference() {
  return (
    <EvaluationGate>
      {(framework) => {
        const methods = framework.methods.filter((method) => method.family === 'scoring')
        const candidates = framework.indicatorScoringCandidates
        return (
          <>
            <section className="content-panel" aria-label="지표별 점수화 기준">
              <SectionHeader level={3}
                title="지표별 방향·기준값과 근거"
              />
              {domainOrder.map((domain) => {
                const domainCandidates = candidates.filter((item) => item.domain === domain)
                if (domainCandidates.length === 0) return null
                return (
                  <div className="scoring-domain" key={domain}>
                    <h4 className="scoring-domain__title">{referenceDomainLabel(domain)}</h4>
                    <div className="scoring-candidate-grid">
                      {domainCandidates.map((candidate) => (
                        <ScoringCandidateCard key={candidate.indicatorId} candidate={candidate} />
                      ))}
                    </div>
                  </div>
                )
              })}
            </section>

            <section className="content-panel" aria-label="용적밀도 토성별 기준 설명">
              <SectionHeader level={3} title="용적밀도 · 토성별 기준" />
              <p>밭 표토(0–15cm)는 USDA NRCS의 토성별 이상적 상한 이하를 만점, 뿌리 생장 제한값 이상을 선형 0점으로 둡니다(Mg/m³). 비선형·CND·AICc 문헌 기준은 만점 이하 평탄·그 위 가우시안 감쇠이며 AICc 적합값은 점수에 쓰지 않습니다.</p>
              <p>관측 분포 기준은 CASH 3판의 조립질(사토·양질사토·사양토), 중립질(양토·미사질양토·미사토·사질식양토), 세립질(나머지)로 묶어 각 묶음의 p5–p95·중앙값·평균/표본 SD를 사용합니다. 묶음 n&lt;30이면 전체 분포로 대체합니다. 토성 미상 또는 식토의 점토 45% 구분 불가도 전체 관측 분포로 대체합니다. 논은 CASH 토성 묶음별 관측 분포 기준이 기본이며, USDA NRCS 밭작물 기준은 논 적용에 주의하여 선택할 수 있습니다.</p>
            </section>

            <section className="content-panel" aria-label="기본 점수 형태">
              <SectionHeader level={3}
                title="기본 점수 형태"
              />
              <ol className="direction-shapes">
                {directionShapes.map((shape) => (
                  <li key={shape.title}>
                    <h4>{shape.title}</h4>
                    <p>{shape.detail}</p>
                  </li>
                ))}
              </ol>
            </section>

            <section className="content-panel" aria-label="점수화 방법 후보">
              <SectionHeader level={3}
                title="점수 함수 후보와 상태"
              />
              <div className="method-grid">
                {methods.map((method) => (
                  <MethodCard key={method.methodId} method={method} />
                ))}
              </div>
            </section>
          </>
        )
      }}
    </EvaluationGate>
  )
}

const integrationFamilies: MethodFamily[] = ['weighting', 'integration', 'comparison_diagnostic']

export function IntegrationReference() {
  return (
    <EvaluationGate>
      {(framework) => (
        <>
          {integrationFamilies.map((family) => {
            const methods = framework.methods.filter((method) => method.family === family)
            return (
              <section className="content-panel" aria-label={methodFamilyLabel(family)} key={family}>
                <SectionHeader level={3} title={methodFamilyLabel(family)} />
                <div className="method-grid">
                  {methods.map((method) => (
                    <MethodCard key={method.methodId} method={method} />
                  ))}
                </div>
              </section>
            )
          })}
        </>
      )}
    </EvaluationGate>
  )
}

export function AssessmentReference() {
  return (
    <section className="content-panel" aria-label="건강성 평가 계산 정의">
      <SectionHeader level={3} title="건강성 평가 계산 정의" />
      <ul className="method-card__caveats">
        <li>단순가법의 영역 점수 D_d = Σ_(k∈d) w_k·s_k / Σ_(k∈d) w_k. 영역 내 가중치를 재정규화하므로 SHI = Σ_d W_d·D_d (W_d = Σ_(k∈d) w_k)로 분해됩니다. Nemerow·면적법의 영역 점수는 가법 분해가 아닌 균등 평균 참고값입니다.</li>
        <li>전체 SHI 평균의 95% 신뢰구간(CI)은 권역 안에서만 복원추출하는 권역 층화 부트스트랩 1,000회로 계산합니다. 제공 자료는 같은 시군 포장을 한 묶음으로 통째로 뽑는 시군 묶음 재표집이 기본이고(2단계 선발 안정성과 같은 단위), 화면에서 포장 단위 재표집으로 바꿔 볼 수 있습니다. 묶음 크기가 달라 평균은 뽑힌 포장 전체의 합 ÷ 포장 수로 냅니다. 시군 정보가 없는 내 자료는 포장 단위로 계산합니다. 권역별 CI도 같은 단위로 그 권역 안에서 재표집합니다. 시군 수가 적은 권역(5~7곳)은 구간이 거칠 수 있습니다.</li>
        <li>내 포장 진단의 기준분포 백분위는 중간 순위 (낮은 수 + 같은 수/2) / N × 100입니다. 코호트 안의 상대 위치이며 외부 타당도나 절대 건강기준이 아닙니다.</li>
      </ul>
    </section>
  )
}

export function ValidationReference() {
  return (
    <EvaluationGate>
      {(framework) => {
        const methods = framework.methods.filter((method) => method.family === 'validation')
        const gates = [...framework.stageGates].sort((left, right) => left.order - right.order)
        return (
          <>
            <p className="mds-note">그룹 중첩 교차검증(grouped nested CV)·군집 부트스트랩 검증과 외부 준거를 이용한 독립 타당도 검증은 준비 중입니다. 현재 5단계는 민감도 SI·전체지표 대비 R²·SHI 평균의 95% 신뢰구간을 제시합니다.</p>

            <section className="content-panel" aria-label="검증 방법 후보">
              <SectionHeader level={3} title="검증 방법 후보" />
              <div className="method-grid">
                {methods.map((method) => (
                  <MethodCard key={method.methodId} method={method} />
                ))}
              </div>
            </section>

            <section className="content-panel" aria-label="평가 단계 게이트">
              <SectionHeader level={3}
                title="5단계 검토 기준"
                description="확정 평가법으로 내기 위한 단계별 조건입니다. 모두 통과하기 전까지 이 도구의 점수·가중·통합 결과는 탐색용 비교값입니다."
              />
              <div className="evaluation-gate-grid">
                {gates.map((gate) => (
                  <EvaluationStageGateCard key={gate.stageId} gate={gate} />
                ))}
              </div>
            </section>
          </>
        )
      }}
    </EvaluationGate>
  )
}
