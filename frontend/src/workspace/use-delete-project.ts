import { useCallback, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { useSiteDialog } from '../components/SiteDialog'
import type { AnalysisProjectRecord } from './types'
import { useWorkspace } from './WorkspaceContext'

/**
 * 프로젝트 삭제(확인 → 지우기 → 지금 그 프로젝트 안에 있으면 프로젝트 목록으로). 프로젝트 목록과 사이드바 ⋯ 메뉴가
 * 같은 흐름을 쓴다. 자료(올린 파일·제공 자료)는 지우지 않는다.
 */
export function useDeleteProject() {
  const { removeProject } = useWorkspace()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [error, setError] = useState<string | null>(null)
  const { confirm, dialog } = useSiteDialog()
  const deleteProject = useCallback(async (project: Pick<AnalysisProjectRecord, 'id' | 'name'>) => {
    const ok = await confirm(`“${project.name}” 프로젝트를 삭제할까요?`,
      '저장한 평가체계와 이 프로젝트의 설정도 함께 지워집니다. 자료(올린 파일·제공 자료)는 남습니다.')
    if (!ok) return false
    setError(null)
    try {
      const removed = await removeProject(project.id)
      if (removed && pathname.startsWith(`/projects/${project.id}`)) navigate('/home', { replace: true })
      return removed
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '프로젝트를 삭제하지 못했습니다.')
      return false
    }
  }, [confirm, navigate, pathname, removeProject])
  return { deleteProject, error, dialog }
}
