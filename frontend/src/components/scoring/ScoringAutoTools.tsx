import { SectionHeader } from '../States'
import { DisclosureChevron } from '../DisclosureChevron'
import type { CurveSelection, OptimumArmSelection, SideStability, StabilityResult } from '../../observed/curve-fitting'
import { directionLabel } from '../../observed/shi-provisional'

export interface ScoringFitRow {
  key: string
  name: string
  direction: string
  sel: CurveSelection
  arms: OptimumArmSelection | null
  /** 1·2위 함수 점수 차(0–100점, 표본 평균). 최적범위형은 armGaps. */
  gap?: number | null
  armGaps?: { below: number | null; above: number | null } | null
  /** 문헌 기준 상향·하향 지표 — 적합 결과는 보여 주되 점수에는 쓰지 않는다(문헌 만점 기준 우선). */
  literature?: boolean
}

const gapText = (value: number | null | undefined) => (value === null || value === undefined ? '—' : `${value.toFixed(1)}점`)

interface ScoringAutoToolsProps {
  curveRows: ScoringFitRow[] | null
  stability: Record<string, StabilityResult> | null
  stabProgress: { done: number; total: number } | null
  fitting: boolean
  stabilityIterations: number
  /** 전역 또는 지표 카드 중 하나라도 'AICc 자동'을 쓰고 있는지 */
  active: boolean
  runCurveSelection: () => void
  runSelectionStability: () => void
}

const stabilityPct = (side: SideStability | null | undefined): string =>
  side ? `${Math.round(side.frequency * 100)}%` : '—'

/**
 * '점수 함수' 고르기 바로 아래 붙는 AICc 함수 자동선발 영역(2026-10-02 중복 정리: 따로 접혀 있던
 * '함수 자동선발 (AICc)' 패널을 여기로 합침). 'AICc 자동'을 고르면 결과표가 바로 보이고, 다른 함수를
 * 쓰는 중에는 적용 전에 비교표만 미리 볼 수 있다. 계산·취소는 페이지(useScoringFits)가 맡는다.
 */
export function ScoringAutoTools({
  curveRows, stability, stabProgress, fitting, stabilityIterations: STABILITY_B,
  active, runCurveSelection, runSelectionStability,
}: ScoringAutoToolsProps) {
  const busy = fitting || !!stabProgress
  if (!active && !curveRows && !fitting) {
    return (
      <div className="scoring-aicc scoring-aicc--idle">
        <button type="button" className="button button--secondary" onClick={runCurveSelection}>함수 자동선발 실행</button>
        <span className="shi-config__hint">AICc로 선택하면 지표별로 어떤 함수가 선택되는지 적용 전에 비교표로 확인합니다.</span>
      </div>
    )
  }
  return (
    <div className="scoring-aicc" role="group" aria-labelledby="shi-curvefit-title">
      <div className="shi-config__head">
        <SectionHeader
          id="shi-curvefit-title"
          level={3}
          title="함수 자동선발 결과 (AICc)"
          description={active ? undefined : '비교만 합니다. 점수에 쓰려면 위에서 ‘AICc 자동’을 고르세요.'}
        />
        <div className="shi-config__actions">
          <button type="button" className="button button--secondary" onClick={runCurveSelection} disabled={busy}>
            {fitting ? '계산 중…' : curveRows ? '다시 계산' : '함수 자동선발 실행'}
          </button>
          {curveRows && (
            <button type="button" className="button button--secondary" onClick={runSelectionStability} disabled={busy}>
              {stabProgress ? `안정성 계산 ${stabProgress.done}/${stabProgress.total}` : '선발 안정성 계산'}
            </button>
          )}
        </div>
      </div>
      <details className="method-inline disc">
        <summary><span className="disc__label">AICc 기준</span><DisclosureChevron /></summary>
        <p className="mds-note">
          각 지표의 경험적 누적분포에 11개 표준 CDF 함수군(선형·거듭제곱·지수·Michaelis–Menten·Hill·로지스틱·Gompertz·Weibull·Richards·CND·DR-Probit)을 최소제곱으로 적합해 AICc가 가장 작은 함수를 고릅니다. 모든 계수는 실측에서 추정합니다. 방향은 점수화 시 적용됩니다(하향형=1−S). 최적범위형 지표는 만점 평탄부 밖 양측을 경계거리 기준으로 나눠 측별로 따로 선발하므로 아래·위 팔이 서로 다른 함수일 수 있습니다. 한 측 표본이 30개 미만이면 그 측은 가우시안 감쇠로 대체합니다.
          AICc는 관측 분포에 대한 적합도 기준입니다. 분포에 맞춘 점수화는 기준분포 안 상대 위치의 연속형이며, '좋음'의 절대 판정은 문헌 기준 지표가 담당합니다.
        </p>
      </details>
      {curveRows && (
        <>
          {(() => {
            const counts = new Map<string, number>()
            const add = (label: string | undefined) => {
              if (label) counts.set(label, (counts.get(label) ?? 0) + 1)
            }
            for (const r of curveRows) {
              if (r.arms) {
                add(r.arms.below?.best?.label)
                add(r.arms.above?.best?.label)
              } else {
                add(r.sel.best?.label)
              }
            }
            const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([label, c]) => `${label} ${c}`).join(' · ')
            return <p className="mds-note">최다 선택 함수: {top} (최적범위형은 팔별 집계)</p>
          })()}
          {stability && (
            <p className="mds-note">
              안정성 = 재표집에서 같은 함수가 다시 뽑히는 비율(부트스트랩 B={STABILITY_B}회) — 낮으면 선발이 표본에 민감하다는 뜻입니다. 1·2위 점수 차가 작으면(예: 2점 미만) 어느 함수가 뽑혀도 점수는 거의 같습니다. 표본이 400을 넘는 지표는 재표집 크기를 400으로 줄여 계산하며, 최적범위형은 측별(아래·위) 팔을 각각 재선발합니다.
            </p>
          )}
          <div className="fw-matrix-scroll" role="region" aria-label="함수 자동선발 결과" tabIndex={0}>
            <table className="fw-matrix shi-curvefit">
              <thead>
                <tr><th>지표</th><th>방향</th><th>최적 함수</th><th>AICc</th><th>안정성</th><th title="1위·2위 함수로 매긴 점수 차의 표본 평균(0–100점)">1·2위 점수 차</th><th>다음 후보</th></tr>
              </thead>
              <tbody>
                {curveRows.map((r) => {
                  if (r.arms) {
                    const runner = (sel: CurveSelection | null) =>
                      sel?.fits.find((f) => f.ok && f.key !== sel.best?.key)
                    const nextB = runner(r.arms.below)
                    const nextA = runner(r.arms.above)
                    const st = stability?.[r.key]
                    return (
                      <tr key={r.key}>
                        <th scope="row">{r.name}</th>
                        <td>{directionLabel(r.direction)}</td>
                        <td className="shi-curvefit__best">
                          아래 {r.arms.below?.best?.label ?? '가우시안 대체'} · 위 {r.arms.above?.best?.label ?? '가우시안 대체'}
                        </td>
                        <td className="mono">
                          {r.arms.below?.best ? r.arms.below.best.aicc.toFixed(1) : '—'} · {r.arms.above?.best ? r.arms.above.best.aicc.toFixed(1) : '—'}
                        </td>
                        <td className="mono shi-curvefit__stability">
                          {st ? `아래 ${stabilityPct(st.below)} · 위 ${stabilityPct(st.above)}` : stabProgress ? '…' : '—'}
                        </td>
                        <td className="mono">아래 {gapText(r.armGaps?.below)} · 위 {gapText(r.armGaps?.above)}</td>
                        <td className="shi-curvefit__next">
                          {[nextB ? `아래 ${nextB.label} (${nextB.aicc.toFixed(0)})` : null, nextA ? `위 ${nextA.label} (${nextA.aicc.toFixed(0)})` : null].filter(Boolean).join(' · ')}
                        </td>
                      </tr>
                    )
                  }
                  const st = stability?.[r.key]
                  return (
                    <tr key={r.key}>
                      <th scope="row">{r.name}</th>
                      <td>{directionLabel(r.direction)}</td>
                      <td className="shi-curvefit__best">{r.sel.best?.label ?? '—'}{r.literature ? ' · 점수에 안 씀(문헌 기준)' : ''}</td>
                      <td className="mono">{r.sel.best ? r.sel.best.aicc.toFixed(1) : '—'}</td>
                      <td className="mono shi-curvefit__stability">
                        {st ? stabilityPct(st.overall) : stabProgress ? '…' : '—'}
                      </td>
                      <td className="mono">{gapText(r.gap)}</td>
                      <td className="shi-curvefit__next">
                        {r.sel.fits.filter((f) => f.ok && f.key !== r.sel.best?.key).slice(0, 2).map((f) => `${f.label} (${f.aicc.toFixed(0)})`).join(' · ')}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
