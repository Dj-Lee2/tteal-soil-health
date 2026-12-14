import { Workflow } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { NavLink, useLocation } from 'react-router'
import { isActivePath, projectFlowPath, projectStages } from './sidebar-nav'
import { preferredProjectEntryPath } from '../workspace/project-entry'

// 프로젝트 단계 줄(2026-10-03 연구자 결정, 시안 C): 머리띠 아래 번호 원 + 잇는 선으로 0→5 순서를 한 줄에 보인다.
// 왼쪽 사이드바는 프로젝트 안에서도 홈 사이드바 그대로다. '노드 흐름'은 줄 오른쪽 보기 전환(단계별 / 노드 흐름).
// 좁은 폭에서 넘치면 가로로 밀리고, 지금 단계를 가운데로 옮기며, 넘친 쪽 끝을 흐리게 한다.

export function ProjectStageBar({ base, hasRegions }: { base: string; hasRegions: boolean }) {
  const { pathname } = useLocation()
  const { steps, extra } = projectStages(base, hasRegions)
  const flowTo = projectFlowPath(base)
  const inFlow = isActivePath(pathname, flowTo)
  const projectId = base.split('/')[2]
  const remembered = preferredProjectEntryPath(projectId, base, { hasRegions })
  const stageTo = remembered === flowTo ? `${base}/overview` : remembered
  const scrollRef = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ start: false, end: false })

  useEffect(() => {
    const box = scrollRef.current
    if (!box) return undefined
    const active = box.querySelector<HTMLElement>('[aria-current="page"]')
    if (active) box.scrollLeft = Math.max(0, active.offsetLeft - (box.clientWidth - active.offsetWidth) / 2)
    const update = () => setEdges({ start: box.scrollLeft > 2, end: box.scrollLeft + box.clientWidth < box.scrollWidth - 2 })
    update()
    box.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    return () => {
      box.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [pathname])

  return (
    <nav className="stage-bar" aria-label="프로젝트 단계">
      <div
        ref={scrollRef}
        className="stage-bar__scroll"
        data-fade-start={edges.start ? 'true' : undefined}
        data-fade-end={edges.end ? 'true' : undefined}
      >
        <ol className="stage-bar__steps">
          {steps.map((step) => (
            <li key={step.to}>
              <NavLink to={step.to} end className="stage-bar__step">
                {step.num !== undefined ? <span className="stage-bar__num" aria-hidden="true">{step.num}</span> : null}
                <span>{step.label}</span>
              </NavLink>
            </li>
          ))}
        </ol>
        {extra.length > 0 ? (
          <ul className="stage-bar__extra">
            {extra.map((step) => (
              <li key={step.to}>
                <NavLink to={step.to} end className="stage-bar__step">{step.label}</NavLink>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <div className="stage-bar__view" role="group" aria-label="보기">
        <NavLink to={stageTo} className="stage-bar__view-btn" data-on={!inFlow ? 'true' : undefined}>단계별</NavLink>
        <NavLink to={flowTo} className="stage-bar__view-btn stage-bar__view-btn--flow" data-on={inFlow ? 'true' : undefined}>
          <Workflow size={14} aria-hidden="true" /><span className="stage-bar__view-text">노드 흐름</span>
        </NavLink>
      </div>
    </nav>
  )
}
