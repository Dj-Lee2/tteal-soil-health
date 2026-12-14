import { useLocation } from 'react-router'
import { useWorkspace } from '../workspace/WorkspaceContext'

/** 주소(`/projects/:id/…`)에서 지금 프로젝트를 찾는다. 사이드바와 셸(레일 배치 여부)이 같이 쓴다. */
export function useCurrentProject() {
  const { pathname } = useLocation()
  const { resolveProject } = useWorkspace()
  const projectId = pathname.match(/^\/projects\/([^/]+)/)?.[1]
  return projectId ? resolveProject(projectId) : null
}
