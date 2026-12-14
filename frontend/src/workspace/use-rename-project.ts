import { useCallback, useState } from 'react'
import type { AnalysisProjectRecord } from './types'
import { PROJECT_NAME_MAX, useWorkspace } from './WorkspaceContext'
import { useSiteDialog } from '../components/SiteDialog'

/**
 * 프로젝트 이름 바꾸기 — 프로젝트 목록 행과 사이드바 ⋯ 메뉴가 같은 흐름을 쓴다(삭제와 같은 방식).
 * 이름만 바뀌고 설정·저장 평가체계·주소는 그대로다(모두 프로젝트 ID에 묶여 있음).
 */
export function useRenameProject() {
  const { renameProject } = useWorkspace()
  const [error, setError] = useState<string | null>(null)
  const { prompt, dialog } = useSiteDialog()
  const rename = useCallback(async (project: Pick<AnalysisProjectRecord, 'id' | 'name'>) => {
    const next = await prompt(`프로젝트 이름 바꾸기 (${PROJECT_NAME_MAX}자까지)`, project.name, PROJECT_NAME_MAX)
    if (next === null) return false
    if (!next.trim()) {
      setError('프로젝트 이름이 비어 있어 바꾸지 않았습니다.')
      return false
    }
    setError(null)
    try {
      return await renameProject(project.id, next)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '프로젝트 이름을 바꾸지 못했습니다.')
      return false
    }
  }, [prompt, renameProject])
  return { renameProject: rename, error, dialog }
}
