import { useEffect, useId, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { lastProjectStageLabel } from './project-entry'
import { useOverlayHistory } from '../components/useOverlayHistory'
import type { AnalysisProjectRecord } from './types'
import { useWorkspace } from './WorkspaceContext'

// 자료 하나로 프로젝트를 시작하는 흐름 — 도구 안내(첫 화면)의 '제공 자료로 시작'과 새 분석이 함께 쓴다.
// 같은 자료로 만든 프로젝트가 있으면 이어서 할지 먼저 묻는다(같은 프로젝트가 쌓이는 것을 막는다).
// landing: 만든(또는 이어서 할) 프로젝트에서 처음 열 화면. 기본은 프로젝트 첫 화면(개요), 'flow'는 노드 흐름
// (도구 안내 미리보기의 '밭 자료로 직접 바꿔 보기', 2026-10-03 연구자 결정 A안).

export type StartLanding = 'entry' | 'flow'

function projectPath(projectId: string, landing: StartLanding): string {
  return landing === 'flow' ? `/projects/${projectId}/flow` : `/projects/${projectId}`
}

export function useStartFromDataset() {
  const { projects, createProject } = useWorkspace()
  const navigate = useNavigate()
  const [pending, setPending] = useState<{ datasetId: string; name: string; existing: AnalysisProjectRecord; landing: StartLanding } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const create = async (datasetId: string, name: string, landing: StartLanding) => {
    setError(null)
    try {
      const project = await createProject(datasetId, `${name} 분석`)
      navigate(projectPath(project.id, landing))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '프로젝트를 만들지 못했습니다.')
    }
  }
  const start = (datasetId: string, name: string, landing: StartLanding = 'entry') => {
    const existing = projects.find((project) => project.datasetId === datasetId)
    if (existing) setPending({ datasetId, name, existing, landing })
    else void create(datasetId, name, landing)
  }
  const dialog = pending ? (
    <ExistingProjectDialog
      datasetName={pending.name}
      project={pending.existing}
      onContinue={() => { setPending(null); navigate(projectPath(pending.existing.id, pending.landing)) }}
      onFresh={() => { const next = pending; setPending(null); void create(next.datasetId, next.name, next.landing) }}
      onCancel={() => setPending(null)}
    />
  ) : null
  return { start, dialog, error }
}

function ExistingProjectDialog({ datasetName, project, onContinue, onFresh, onCancel }: {
  datasetName: string
  project: AnalysisProjectRecord
  onContinue: () => void
  onFresh: () => void
  onCancel: () => void
}) {
  const titleId = useId()
  const continueRef = useRef<HTMLButtonElement>(null)
  const dismiss = useOverlayHistory(onCancel)
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    continueRef.current?.focus()
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); dismiss() }
      if (event.key === 'Tab') {
        const buttons = [...document.querySelectorAll<HTMLElement>('[role=dialog] .dialog__actions button')]
        if (event.shiftKey && document.activeElement === buttons[0]) { event.preventDefault(); buttons[buttons.length - 1]?.focus() }
        else if (!event.shiftKey && document.activeElement === buttons[buttons.length - 1]) { event.preventDefault(); buttons[0]?.focus() }
      } }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey); window.setTimeout(() => { if (opener?.isConnected) opener.focus() }, 0) }
  }, [dismiss])
  return (
    <div className="dialog-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget) dismiss() }}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId}>이 자료로 만든 프로젝트가 있습니다</h2>
        <p><strong>{project.name}</strong> — 마지막으로 본 곳: {lastProjectStageLabel(project.id)}</p>
        <p className="dialog__hint">{datasetName}로 새로 만들면 설정이 처음부터 시작됩니다.</p>
        <div className="dialog__actions">
          <button ref={continueRef} type="button" className="button button--primary" onClick={() => dismiss(onContinue)}>이어서 하기</button>
          <button type="button" className="button button--secondary" onClick={() => dismiss(onFresh)}>새 프로젝트로 처음부터</button>
          <button type="button" className="button button--quiet" onClick={() => dismiss()}>취소</button>
        </div>
      </div>
    </div>
  )
}
