import { Suspense, useEffect, useState, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from 'react-router'
import { lazyRoute } from './components/RouteErrorBoundary'
import { getRuntimeStatus } from './api/client'
import { ObservedResearchShell } from './components/ObservedResearchLayout'
import { WorkspaceLayout, WorkspacePageFrame } from './components/WorkspaceLayout'
import type { ObservedSource } from './context/ObservedResearchContext'
import { PageSkeleton } from './components/States'
import { normalizeRuntimeStatus, type RuntimeStatus } from './runtime'
import { WorkspaceProvider, useWorkspace } from './workspace/WorkspaceContext'
import { useProjectDataset } from './workspace/ProjectDatasetContext'
import { preferredProjectEntryPath } from './workspace/project-entry'
import { PROJECT_PAGE_TITLES, SITE_NAME, WORKSPACE_PAGE_TITLES } from './workspace/page-metadata'

const MethodsPage = lazyRoute(() => import('./pages/MethodsPage'), (m) => m.MethodsPage)
const EvidencePage = lazyRoute(() => import('./pages/MethodsPage'), (m) => m.EvidencePage)
const RegionsPage = lazyRoute(() => import('./pages/MethodsPage'), (m) => m.RegionsPage)
const DesignSystemPage = lazyRoute(() => import('./pages/DesignSystemPage'), (m) => m.DesignSystemPage)
const GuidePage = lazyRoute(() => import('./pages/GuidePage'), (m) => m.GuidePage)
const EvaluatePage = lazyRoute(() => import('./pages/EvaluatePage'), (m) => m.EvaluatePage)
const FunctionComparePage = lazyRoute(() => import('./pages/FunctionComparePage'), (m) => m.FunctionComparePage)
const ProjectOverviewPage = lazyRoute(() => import('./pages/ProjectOverviewPage'), (m) => m.ProjectOverviewPage)
const NotFoundPage = lazyRoute(() => import('./pages/NotFoundPage'), (m) => m.NotFoundPage)
const ProjectDataPage = lazyRoute(() => import('./pages/ProjectDataPage'), (m) => m.ProjectDataPage)
const ObservedDistributionPage = lazyRoute(() => import('./pages/ObservedDistributionPage'), (m) => m.ObservedDistributionPage)
const ObservedIndicatorsPage = lazyRoute(() => import('./pages/ObservedIndicatorsPage'), (m) => m.ObservedIndicatorsPage)
const WorkingScoringPage = lazyRoute(() => import('./pages/WorkingScoringPage'), (m) => m.WorkingScoringPage)
const WorkingIntegrationPage = lazyRoute(() => import('./pages/WorkingIntegrationPage'), (m) => m.WorkingIntegrationPage)
const WorkingValidationPage = lazyRoute(() => import('./pages/WorkingValidationPage'), (m) => m.WorkingValidationPage)
const DatasetAssessmentPage = lazyRoute(() => import('./pages/DatasetAssessmentPage'), (m) => m.DatasetAssessmentPage)
const NodeFlowPage = lazyRoute(() => import('./pages/NodeFlowPage'), (m) => m.NodeFlowPage)
const DiagnosisPage = lazyRoute(() => import('./pages/DiagnosisPage'), (m) => m.DiagnosisPage)
const WorkspaceHomePage = lazyRoute(() => import('./pages/WorkspacePages'), (m) => m.WorkspaceHomePage)
const NewAnalysisPage = lazyRoute(() => import('./pages/WorkspacePages'), (m) => m.NewAnalysisPage)

const routeFallback = <PageSkeleton label="화면 구성을 불러오는 중입니다." />

function titleFor(pathname: string, resolveProject: ReturnType<typeof useWorkspace>['resolveProject']): string {
  const normalized = pathname.replace(/\/+$/, '') || '/'
  if (WORKSPACE_PAGE_TITLES[normalized]) return `${WORKSPACE_PAGE_TITLES[normalized]} · ${SITE_NAME}`
  const match = normalized.match(/^\/projects\/([^/]+)(?:\/(.*))?$/)
  if (match) {
    const resolved = resolveProject(match[1])
    if (!resolved) return `프로젝트를 찾을 수 없음 · ${SITE_NAME}`
    const remainder = match[2] ?? ''
    if (remainder.includes('/') || !Object.hasOwn(PROJECT_PAGE_TITLES, remainder)) {
      return `페이지를 찾을 수 없음 · ${SITE_NAME}`
    }
    return `${PROJECT_PAGE_TITLES[remainder]} · ${resolved.project.name} · ${SITE_NAME}`
  }
  return `페이지를 찾을 수 없음 · ${SITE_NAME}`
}

function RouteEffects() {
  const { pathname } = useLocation()
  const { resolveProject } = useWorkspace()
  useEffect(() => {
    document.title = titleFor(pathname, resolveProject)
  }, [pathname, resolveProject])
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' })
    let frame = 0
    let attempts = 0
    const focusMain = () => {
      const main = document.getElementById('main-content')
      if (main && !document.querySelector('[role="dialog"][aria-modal="true"]')) {
        main.scrollTop = 0
        main.scrollLeft = 0
        main.focus({ preventScroll: true })
        return
      }
      if (attempts < 60) {
        attempts += 1
        frame = requestAnimationFrame(focusMain)
      }
    }
    frame = requestAnimationFrame(focusMain)
    return () => cancelAnimationFrame(frame)
  }, [pathname])
  return null
}

function FramedPage({ children }: { children: ReactNode }) {
  return <WorkspacePageFrame>{children}</WorkspacePageFrame>
}

function ProjectRoute({ source }: { source: ObservedSource }) {
  const { projectId = '' } = useParams()
  const { resolveProject } = useWorkspace()
  const resolved = resolveProject(projectId)
  if (!resolved) {
    return (
      <WorkspacePageFrame>
        <div className="not-found"><h1>프로젝트를 찾을 수 없습니다.</h1><a className="button button--secondary" href="/home">프로젝트 목록으로</a></div>
      </WorkspacePageFrame>
    )
  }
  return <ObservedResearchShell key={resolved.project.id} resolved={resolved} source={source} />
}

/** 권역 자료는 권역 집계가 있는 제공 자료 프로젝트만. 내 자료 프로젝트는 계산 방법으로 넘긴다. */
function RegionsRoute() {
  const { resolved } = useProjectDataset()
  return resolved.dataset.kind === 'provided' ? <RegionsPage /> : <Navigate to="../methods" replace />
}

/** 잠깐 쓰였던 '방법·근거' 탭 주소(?tab=evidence|regions)를 화면별 주소로 넘긴다. */
function MethodsTabRedirect({ children, inProject }: { children: ReactNode; inProject: boolean }) {
  const { search } = useLocation()
  const tab = new URLSearchParams(search).get('tab')
  if (tab === 'evidence') return <Navigate to={inProject ? '../evidence' : '/methods/evidence'} replace />
  if (tab === 'regions' && inProject) return <Navigate to="../regions" replace />
  return <>{children}</>
}

/** 처음 온 사람(프로젝트 없음)은 소개부터, 이미 작업한 사람은 프로젝트 목록부터. */
function RootRedirect() {
  const { projects } = useWorkspace()
  return <Navigate to={projects.length > 0 ? '/home' : '/guide'} replace />
}

function ProjectEntryRedirect() {
  const { meta, resolved } = useProjectDataset()
  return <Navigate to={preferredProjectEntryPath(resolved.project.id, meta.base, { hasRegions: meta.hasSnapshot })} replace />
}

function ApplicationRoutes({ observedSource }: { observedSource: ObservedSource }) {
  return (
    <WorkspaceProvider>
      <RouteEffects />
      <Suspense fallback={routeFallback}>
        <Routes>
          <Route path="/" element={<RootRedirect />} />
          <Route element={<WorkspaceLayout />}>
            <Route path="/guide" element={<FramedPage><GuidePage /></FramedPage>} />
            <Route path="/home" element={<WorkspaceHomePage />} />
            <Route path="/new" element={<NewAnalysisPage />} />
            <Route path="/evaluate" element={<FramedPage><EvaluatePage /></FramedPage>} />
            <Route path="/methods" element={<FramedPage><MethodsTabRedirect inProject={false}><MethodsPage /></MethodsTabRedirect></FramedPage>} />
            <Route path="/methods/evidence" element={<FramedPage><EvidencePage /></FramedPage>} />
            <Route path="/design-system" element={<FramedPage><DesignSystemPage /></FramedPage>} />
            {/* 옛 주소 — 북마크·링크가 깨지지 않게 새 자리로 넘긴다 */}
            <Route path="/projects" element={<Navigate to="/home" replace />} />
            <Route path="/data/provided" element={<Navigate to="/new" replace />} />
            <Route path="/data/mine" element={<Navigate to="/new" replace />} />
            <Route path="/methodology" element={<Navigate to="/methods" replace />} />
            <Route path="/projects/:projectId" element={<ProjectRoute source={observedSource} />}>
              <Route index element={<ProjectEntryRedirect />} />
              <Route path="overview" element={<ProjectOverviewPage />} />
              <Route path="data" element={<ProjectDataPage />} />
              <Route path="distribution" element={<ObservedDistributionPage />} />
              <Route path="indicators" element={<ObservedIndicatorsPage />} />
              <Route path="scoring" element={<WorkingScoringPage />} />
              <Route path="integration" element={<WorkingIntegrationPage />} />
              <Route path="validation" element={<WorkingValidationPage />} />
              <Route path="assessment" element={<DatasetAssessmentPage />} />
              <Route path="compare" element={<FunctionComparePage />} />
              <Route path="flow" element={<NodeFlowPage />} />
              <Route path="diagnosis" element={<DiagnosisPage />} />
              <Route path="methods" element={<MethodsTabRedirect inProject><MethodsPage /></MethodsTabRedirect>} />
              <Route path="evidence" element={<EvidencePage />} />
              <Route path="regions" element={<RegionsRoute />} />
              <Route path="shi" element={<Navigate to="../scoring" replace />} />
              <Route path="shi/*" element={<Navigate to="../scoring" replace />} />
            </Route>
            <Route path="*" element={<FramedPage><NotFoundPage /></FramedPage>} />
          </Route>
        </Routes>
      </Suspense>
    </WorkspaceProvider>
  )
}

function RuntimeBoundary({ error }: { error?: Error }) {
  return (
    <main className="runtime-boundary" id="main-content" tabIndex={-1}>
      <h1>{error ? '연구 화면을 열 수 없습니다' : '연구 화면을 여는 중입니다'}</h1>
      <p>{error ? '계산 서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.' : '연구 화면을 준비하고 있습니다.'}</p>
      {error ? <button className="button button--secondary" type="button" onClick={() => window.location.reload()}>다시 시도</button> : null}
    </main>
  )
}

function RuntimeGatedApp() {
  const [runtime, setRuntime] = useState<RuntimeStatus | null>(null)
  const [error, setError] = useState<Error | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void getRuntimeStatus(controller.signal)
        .then((payload) => setRuntime(normalizeRuntimeStatus(payload)))
        .catch((reason: unknown) => {
          if (controller.signal.aborted) return
          setError(reason instanceof Error ? reason : new Error('서비스 모드 확인 실패'))
        })
    }, 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [])

  if (error) return <RuntimeBoundary error={error} />
  if (!runtime) return <RuntimeBoundary />
  if (runtime.mode === 'production') return <RuntimeBoundary error={new Error('인증된 운영 UI는 아직 활성화되지 않았습니다.')} />
  const localObserved = runtime.mode === 'local_dev' && runtime.observedResearchEnabled
  return <ApplicationRoutes observedSource={localObserved ? 'api' : 'public'} />
}

const MODEL_DESIGN_REDIRECTS: Record<string, string> = {
  '/model-design': '/projects/observed-upland/distribution',
  '/model-design/selection': '/projects/observed-upland/indicators',
  '/model-design/scoring': '/projects/observed-upland/scoring',
  '/model-design/integration': '/projects/observed-upland/integration',
  '/model-design/validation': '/projects/observed-upland/validation',
  '/model-design/evidence': '/projects/observed-upland/evidence',
}

function ModelDesignRoutes() {
  const { pathname } = useLocation()
  const normalized = pathname.replace(/\/+$/, '') || '/model-design'
  return <Navigate to={MODEL_DESIGN_REDIRECTS[normalized] ?? '/projects/observed-upland/distribution'} replace />
}

function RootRouter() {
  const { pathname } = useLocation()
  if (pathname === '/model-design' || pathname.startsWith('/model-design/')) return <ModelDesignRoutes />
  return <RuntimeGatedApp />
}

export function App() {
  return <BrowserRouter><RootRouter /></BrowserRouter>
}
