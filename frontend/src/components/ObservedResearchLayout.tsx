import { AlertTriangle, Lock } from 'lucide-react'
import { useEffect, type ReactNode } from 'react'
import { Link, Outlet, useLocation } from 'react-router'
import { ObservedResearchProvider, useObservedResearch, type ObservedSource } from '../context/ObservedResearchContext'
import { SoilSystemProvider, useSoilSystem } from '../context/SoilSystemContext'
import { WorkingFrameworkNotices, WorkingFrameworkProvider } from '../context/WorkingFrameworkContext'
import { ProjectDatasetProvider, useProjectDataset } from '../workspace/ProjectDatasetContext'
import { rememberProjectStagePath } from '../workspace/project-entry'
import { RECOMMENDED_COMPLETE_ROWS } from '../workspace/csv-import'
import { PROJECT_PAGE_GROUPS, projectPageTitle } from '../workspace/page-metadata'
import type { ResolvedProject } from '../workspace/WorkspaceContext'
import { ErrorState, PageSkeleton } from './States'
import { PageTopbar } from './WorkspaceLayout'
import { ProjectStageBar } from './ProjectStageBar'

// 프로젝트 화면 셸: 머리띠(사이드바 단추 · 위치 경로 · 자료 칩) + 단계 줄(개요 · 0~5 · 내 포장 진단) + 본문.
// 왼쪽은 프로젝트 안에서도 홈 사이드바 그대로다(2026-10-03, 시안 C).

export function ObservedResearchShell({ resolved, source }: { resolved: ResolvedProject; source: ObservedSource }) {
  return (
    <ProjectDatasetProvider resolved={resolved}>
      <ProjectSystemBoundary source={source} />
    </ProjectDatasetProvider>
  )
}

function ProjectSystemBoundary({ source }: { source: ObservedSource }) {
  const { meta, resolved } = useProjectDataset()
  const observedSource: ObservedSource = resolved.dataset.kind === 'local' ? 'none' : source
  return (
    <SoilSystemProvider meta={meta}>
      <ObservedResearchSnapshotBoundary source={observedSource}>
        <ObservedResearchShellBody />
      </ObservedResearchSnapshotBoundary>
    </SoilSystemProvider>
  )
}

function ObservedResearchSnapshotBoundary({ source, children }: { source: ObservedSource; children: ReactNode }) {
  const { snapshotArtifactPath, apiObservedPath } = useSoilSystem()
  return (
    <ObservedResearchProvider source={source} publicPath={snapshotArtifactPath || undefined} apiPath={apiObservedPath}>
      {children}
    </ObservedResearchProvider>
  )
}

function ObservedResearchShellBody() {
  const { resources, reload } = useObservedResearch()
  const { base, hasSnapshot, label } = useSoilSystem()
  const { resolved, sourceLabel, rowLabel } = useProjectDataset()
  const { pathname } = useLocation()
  const stageKey = pathname.replace(/\/+$/, '').split('/')[3] ?? ''

  useEffect(() => {
    rememberProjectStagePath(resolved.project.id, base, pathname, { hasRegions: hasSnapshot })
  }, [base, hasSnapshot, pathname, resolved.project.id])

  const ready = !hasSnapshot || resources.status === 'ready'
  return (
    <WorkingFrameworkProvider>
      <div className="project-shell">
        <div className="project-shell__body">
          <PageTopbar
            crumbs={[
              { label: resolved.project.name, to: `${base}/overview` },
              { label: PROJECT_PAGE_GROUPS[stageKey] ?? '프로젝트' },
              { label: projectPageTitle(pathname) },
            ]}
            aside={<span className="project-header__dataset" title={`${label} · ${sourceLabel} · ${rowLabel}`}>{label} · {rowLabel}</span>}
          />
          <ProjectStageBar base={base} hasRegions={hasSnapshot} />
          <main id="main-content" className="app-main" tabIndex={0}>
            <div className="app-main__content">
              <WorkingFrameworkNotices />
              {resolved.dataset.kind === 'local' && resolved.dataset.completeRows < RECOMMENDED_COMPLETE_ROWS && stageKey !== 'data' ? (
                <p className="small-sample-note" role="note">
                  <AlertTriangle size={16} aria-hidden="true" /> 완전사례 {resolved.dataset.completeRows}행(권장 {RECOMMENDED_COMPLETE_ROWS}행 미만) — 점수 기준과 대표지표 선발이 몇 개 포장 값에 크게 좌우됩니다.
                </p>
              ) : null}
              {hasSnapshot && resources.status === 'loading' ? <PageSkeleton label="제공 자료를 불러오는 중입니다." /> : null}
              {hasSnapshot && resources.status === 'error' ? <ErrorState pageTitle={projectPageTitle(pathname)} title="제공 자료를 불러오지 못했습니다" error={resources.error} onRetry={() => void reload()} /> : null}
              {hasSnapshot && resources.status === 'unavailable' ? (
                <><h1 className="sr-only">{projectPageTitle(pathname)}</h1><div className="page-state page-state--empty"><span className="state-icon" aria-hidden="true"><Lock size={24} /></span><div><h2>제공 자료를 불러올 수 없습니다</h2><Link className="button button--secondary" to="/home">홈으로</Link></div></div></>
              ) : null}
              {ready ? <Outlet /> : null}
            </div>
          </main>
        </div>
      </div>
    </WorkingFrameworkProvider>
  )
}
