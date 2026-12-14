import { Link, useInRouterContext } from 'react-router'
import { useSoilSystem } from '../context/SoilSystemContext'
import { useWorkingFramework } from '../context/WorkingFrameworkContext'
import { BUILTIN_FRAMEWORKS, FRAMEWORK_STATUS_LABEL, presetChoicesDiffer } from './preset-registry'

/**
 * 내장 평가체계(농과원 v1 등)를 쓰는 동안 2~4단계·노드 흐름 머리에 붙는 표시.
 * 내장 체계는 지표·점수·가중·통합을 한 번에 정하므로 단계 화면에서는 바꾸지 않고, 고르는 곳(개요)으로 보낸다.
 */
export function ActiveFrameworkNotice() {
  const { base } = useSoilSystem()
  const { settings } = useWorkingFramework()
  const inRouter = useInRouterContext()
  if (!settings?.preset) return null
  const framework = BUILTIN_FRAMEWORKS[settings.preset]
  return (
    <div className="mds-applied" role="status" aria-label="적용 평가체계">
      <span className="mds-applied__text">
        <strong>{framework.name} · {FRAMEWORK_STATUS_LABEL[framework.status]}</strong>
        <span>지표·점수 함수·가중·통합이 고정된 내장 평가체계입니다{presetChoicesDiffer(settings) ? framework.choices?.differsNote ?? '' : ''}.</span>
      </span>
      {inRouter ? <Link className="button button--secondary" to={`${base}/overview#framework`}>평가체계 바꾸기</Link> : null}
    </div>
  )
}
