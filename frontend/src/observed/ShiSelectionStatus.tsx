import { Link, useInRouterContext } from 'react-router'
import { useSoilSystem } from '../context/SoilSystemContext'
import { useWorkingFramework } from '../context/WorkingFrameworkContext'
import { ActiveFrameworkNotice } from './ActiveFrameworkNotice'

/**
 * 지금 SHI(3단계부터)에 실제로 쓰이는 지표 — 이 화면의 선발 결과는 'SHI에 적용'을 눌러야 쓰인다(10-13 UX 점검 U1).
 * 적용 전에는 선발 결과만 보고 다음으로 가도 3단계는 전체(또는 직접 고른) 지표로 계산한다.
 */
export function ShiSelectionStatus({ where }: { where: 'selection' | 'scoring' }) {
  const { base } = useSoilSystem()
  const { data, settings, appliedMds } = useWorkingFramework()
  const inRouter = useInRouterContext()
  if (!data || !settings) return null
  if (settings.preset) return <ActiveFrameworkNotice />
  const total = data.indicators.length
  const used = settings.included.filter(Boolean).length
  if (appliedMds) {
    if (where === 'scoring') return null // 3단계는 적용 기록 판을 따로 보여 준다.
    return (
      <div className="mds-applied" role="status" aria-label="SHI에 쓰는 지표">
        <span className="mds-applied__text">
          <strong>지금 SHI에 쓰는 지표: {appliedMds.method} 선발 {used}개</strong>
          <span>다른 방법으로 다시 선발한 경우 'SHI에 적용'을 눌러야 반영됩니다.</span>
        </span>
      </div>
    )
  }
  const source = used === total ? `전체 ${total}개` : `직접 고른 ${used}/${total}개`
  // 선발을 아직 적용하지 않은 것은 오류가 아니라 기본 상태다 — 경고색(노랑) 대신 중립 판(11-11 impeccable critique).
  return (
    <div className="mds-applied" role="status" aria-label="SHI에 쓰는 지표">
      <span className="mds-applied__text">
        <strong>지금 SHI에 쓰는 지표: {source} · 대표지표 선발 미적용</strong>
        {where === 'selection' ? (
          <span>아래 선발 결과는 'SHI에 적용'을 눌러야 3 점수화부터 반영됩니다. 적용하지 않고 진행하면 {source} 지표로 계산합니다.</span>
        ) : (
          <span>2 대표지표 선발에서 고른 지표를 쓰려면 그 화면에서 'SHI에 적용'을 눌러 주세요.</span>
        )}
      </span>
      {where === 'scoring' && inRouter ? (
        <Link className="button button--secondary" to={`${base}/indicators`}>2 대표지표 선발로</Link>
      ) : null}
    </div>
  )
}
