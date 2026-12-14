import { ArrowLeft, ArrowRight } from 'lucide-react'
import { Link } from 'react-router'
import { useSoilSystem } from '../context/SoilSystemContext'

// 평가체계 만들기 0→5 단계 이동 — 본문 아래 이전/다음 단추. 사이드바 단계 목록과 같은 순서·이름을 쓴다.
// (예전 본문 위 '단계 이동' 접이 메뉴는 사이드바와 겹쳐 없앴다.)

export const STAGE_STEPS = [
  { num: '0', label: '자료 확인', path: 'data' },
  { num: '1', label: '분포·전처리', path: 'distribution' },
  { num: '2', label: '대표지표 선발', path: 'indicators' },
  { num: '3', label: '점수화', path: 'scoring' },
  { num: '4', label: '가중·통합', path: 'integration' },
  { num: '5', label: '검증·저장', path: 'validation' },
  { num: '6', label: '건강성 평가', path: 'assessment' },
] as const

export function stageFlowFor(base: string) {
  return STAGE_STEPS.map((step) => ({ ...step, to: `${base}/${step.path}` }))
}

/** @deprecated 본문 위 단계 메뉴는 없앴다. 호출부를 깨지 않도록 아무것도 그리지 않는다. */
export function StageFlow(_props: { current: number }) {
  return null
}

/** current: 0 자료 확인 ~ 6 건강성 평가 */
/** nextVariant: 화면에 이미 주 동작(검은 단추)이 있으면 다음 단추를 보조로 — 한 화면 주 동작 하나(DESIGN §3). */
export function StageFlowFooter({ current, nextNote, nextVariant = 'primary' }: { current: number; nextNote?: string; nextVariant?: 'primary' | 'secondary' }) {
  const { base } = useSoilSystem()
  const stages = stageFlowFor(base)
  const prev = stages[current - 1]
  const next = stages[current + 1]
  return (
    <div className="stageflow-footer">
      {prev ? (
        <Link className="button button--quiet" to={prev.to}>
          <ArrowLeft size={16} aria-hidden="true" /> {prev.num} {prev.label}
        </Link>
      ) : <span aria-hidden="true" />}
      {next ? (
        <Link className={`button button--${nextVariant}`} to={next.to}>
          다음: {next.num} {next.label}{nextNote ? ` (${nextNote})` : ''} <ArrowRight size={16} aria-hidden="true" />
        </Link>
      ) : (
        <Link className={`button button--${nextVariant}`} to={`${base}/diagnosis`}>
          결과: 내 포장 진단 <ArrowRight size={16} aria-hidden="true" />
        </Link>
      )}
    </div>
  )
}
