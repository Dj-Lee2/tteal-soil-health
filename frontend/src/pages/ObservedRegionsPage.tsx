import { SectionHeader } from '../components/States'
import { useObservedSnapshot } from '../context/ObservedResearchContext'
import { domainLabel } from '../observed/presentation'
import { formatCount } from '../utils/format'

export function ObservedRegionsPage({ embedded = false }: { embedded?: boolean } = {}) {
  const snapshot = useObservedSnapshot()
  const { regionalComparison, indicatorEvidence, cohort } = snapshot
  const evidenceById = new Map(indicatorEvidence.map((item) => [item.indicatorId, item]))
  const effects = [...regionalComparison.effects].sort((left, right) => right.epsilonSquared - left.epsilonSquared)
  const maxEffect = Math.max(...effects.map((item) => item.epsilonSquared), 0.001)

  // 순열 검정이 낼 수 있는 최소 p는 1/(B+1)이다. 여기에 붙은 q는 '이보다 작다'까지만 말할 수 있다.
  const permutationFloor = 1 / (regionalComparison.permutations + 1)
  const atFloor = regionalComparison.effects.filter((e) => e.bhQ <= permutationFloor * 1.5).length

  return (
    <div className="observed-page">
      {embedded ? (
        null
      ) : (
        <div className="page-heading page-heading--split">
          <div>
            <h1 className="sr-only">권역 자료</h1>
            <p>권역 간 지표 값의 차이를 효과크기(ε²)로 봅니다. 효과크기가 클수록 권역 간 차이가 뚜렷합니다.</p>
          </div>
        </div>
      )}

      <dl className="observed-metric-grid observed-metric-grid--four" aria-label="권역 비교 요약">
        <div><dt>권역</dt><dd>{formatCount(cohort.regions)}</dd></div>
        <div><dt>검정 지표</dt><dd>{formatCount(regionalComparison.testedIndicatorCount)}</dd></div>
        <div><dt>BH q≤0.05</dt><dd>{regionalComparison.significantIndicatorCount}/{regionalComparison.testedIndicatorCount}</dd></div>
        <div><dt>순열 반복</dt><dd>{formatCount(regionalComparison.permutations)}</dd></div>
      </dl>

      <section className="content-panel regional-effects" aria-label="권역 효과크기">
        <SectionHeader
          title="지표별 권역 효과크기"
          description={atFloor > 0
            ? `순열 ${formatCount(regionalComparison.permutations)}회로 낼 수 있는 가장 작은 q는 약 ${permutationFloor.toPrecision(1)}입니다. ${atFloor}개 지표가 그 한계에 닿아 서로 구분되지 않으므로, 강약은 효과크기(ε²)로 봅니다.`
            : undefined}
        />
        <div className="regional-effect-list">
          {effects.map((effect, index) => {
            const evidence = evidenceById.get(effect.indicatorId)
            return (
              <article key={effect.indicatorId}>
                <span className="regional-effect-list__rank" aria-hidden="true">{index + 1}</span>
                <div className="regional-effect-list__label">
                  <strong>{effect.displayName}</strong>
                  <small>{evidence ? domainLabel(evidence.domain) : '영역 미확인'}</small>
                </div>
                <div className="regional-effect-list__bar" aria-hidden="true">
                  <span style={{ width: `${(effect.epsilonSquared / maxEffect) * 100}%` }} />
                </div>
                <div className="regional-effect-list__value">
                  <strong>{effect.epsilonSquared.toFixed(3)}</strong>
                  <small>{effect.bhQ <= permutationFloor * 1.5
                    ? `q≤${permutationFloor.toPrecision(1)}`
                    : `q=${effect.bhQ.toPrecision(2)}`}</small>
                </div>
              </article>
            )
          })}
        </div>
      </section>

    </div>
  )
}
