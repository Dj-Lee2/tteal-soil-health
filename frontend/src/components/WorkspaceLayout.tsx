import { Menu, PanelLeft } from 'lucide-react'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  Suspense,
  type ReactNode,
} from 'react'
import { Link, Outlet, useLocation } from 'react-router'
import { DesktopSidebar, NAVIGATION_DRAWER_ID, NavigationDrawer } from './AppSidebar'
import { RouteErrorBoundary, RouteErrorPanel } from './RouteErrorBoundary'
import { PageSkeleton } from './States'
import { useCloseAtMinWidth } from './useCloseAtMinWidth'
import { useOverlayHistory } from './useOverlayHistory'
import { SITE_NAME, WORKSPACE_PAGE_GROUPS, WORKSPACE_PAGE_TITLES } from '../workspace/page-metadata'

// 작업공간 셸 — shadcn sidebar-07 구조: SidebarProvider(이 컴포넌트) · Sidebar(AppSidebar) · SidebarInset(본문).
// 본문 머리띠 = SidebarTrigger · Separator · Breadcrumb. 사이드바는 주소에서 현재 프로젝트를 찾아 직접 그린다.

const COLLAPSED_KEY = 'soil.sidebar.collapsed'

interface WorkspaceNavigationValue {
  openNavigation: () => void
  navigationOpen: boolean
  sidebarCollapsed: boolean
  toggleSidebar: () => void
  closeNavigation: () => void
}

const WorkspaceNavigationContext = createContext<WorkspaceNavigationValue | null>(null)

function loadCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSED_KEY) === 'true'
  } catch {
    return false
  }
}

export function WorkspaceLayout() {
  const { pathname } = useLocation()
  const [collapsed, setCollapsed] = useState(loadCollapsed)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const restoreDrawerFocus = useRef(false)
  const dismissDrawer = useOverlayHistory(() => { restoreDrawerFocus.current = true; setDrawerOpen(false) }, drawerOpen)

  useCloseAtMinWidth(drawerOpen, setDrawerOpen, 1101)
  useEffect(() => setDrawerOpen(false), [pathname])
  useEffect(() => {
    try {
      window.localStorage.setItem(COLLAPSED_KEY, String(collapsed))
    } catch {
      /* 저장 못 해도 동작 */
    }
  }, [collapsed])

  // 드로어: 초점 가두기·Esc·본문 스크롤 잠금, 닫으면 연 단추로 초점을 돌려준다
  useEffect(() => {
    if (!drawerOpen) return undefined
    restoreDrawerFocus.current = false
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const drawer = document.getElementById(NAVIGATION_DRAWER_ID)
    const focusables = () => Array.from(drawer?.querySelectorAll<HTMLElement>('a[href], button:not([disabled])') ?? [])
    const previousOverflow = document.body.style.overflow
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (document.querySelector('[role="dialog"][aria-modal="true"]:not(#mobile-menu-drawer)')) return
        dismissDrawer()
        return
      }
      if (event.key !== 'Tab') return
      const items = focusables()
      if (items.length === 0) return
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      const inside = active instanceof HTMLElement && drawer?.contains(active)
      if (event.shiftKey ? !inside || active === first : !inside || active === last) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
      }
    }
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', keydown)
    // 닫기 아이콘이 없으므로 첫 링크(브랜드 = 홈)에 초점을 둔다. 닫기는 바깥 누르기·Esc.
    ;(drawer?.querySelector<HTMLElement>('.sb-home') ?? focusables()[0])?.focus()
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', keydown)
      if (restoreDrawerFocus.current) {
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => { if (opener?.isConnected) opener.focus() }))
      }
    }
  }, [drawerOpen, dismissDrawer])

  const closeNavigation = useCallback(() => dismissDrawer(), [dismissDrawer])
  const toggleSidebar = useCallback(() => setCollapsed((current) => !current), [])
  // shadcn 기본 단축키: ⌘B / Ctrl+B로 사이드바 접기·펴기
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === 'b' && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey) {
        event.preventDefault()
        toggleSidebar()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [toggleSidebar])
  const value = useMemo<WorkspaceNavigationValue>(() => ({
    openNavigation: () => setDrawerOpen(true),
    navigationOpen: drawerOpen,
    sidebarCollapsed: collapsed,
    toggleSidebar,
    closeNavigation,
  }), [closeNavigation, collapsed, drawerOpen, toggleSidebar])

  return (
    <WorkspaceNavigationContext.Provider value={value}>
      <div className="workspace-shell" data-sidebar={collapsed ? 'collapsed' : 'expanded'}>
        <DesktopSidebar collapsed={collapsed} />
        {drawerOpen ? (
          <>
            <button className="workspace-backdrop" type="button" aria-label="메뉴 닫기" onClick={closeNavigation} />
            <NavigationDrawer onClose={closeNavigation} />
          </>
        ) : null}
        <div className="workspace-shell__body">
          <RouteErrorBoundary resetKey={pathname} fallback={(error) => <WorkspacePageFrame><RouteErrorPanel error={error} /></WorkspacePageFrame>}>
            <Suspense fallback={<PageSkeleton label="화면 구성을 불러오는 중입니다." />}>
              <Outlet />
            </Suspense>
          </RouteErrorBoundary>
        </div>
      </div>
    </WorkspaceNavigationContext.Provider>
  )
}

export function useWorkspaceNavigation(): WorkspaceNavigationValue {
  const value = useContext(WorkspaceNavigationContext)
  if (!value) throw new Error('useWorkspaceNavigation must be used inside WorkspaceLayout')
  return value
}

/**
 * 본문 머리띠 왼쪽의 사이드바 단추. 데스크톱에서는 사이드바를 접고 펴고, 좁은 화면에서는 메뉴 드로어를 연다.
 * (두 단추를 같은 자리에 두고 CSS 폭 경계로 하나만 보인다.)
 */
export function NavigationTrigger() {
  const { openNavigation, navigationOpen, sidebarCollapsed, toggleSidebar } = useWorkspaceNavigation()
  return (
    <>
      <button
        type="button"
        className="sidebar-trigger"
        aria-label={sidebarCollapsed ? '사이드바 열기' : '사이드바 닫기'}
        aria-expanded={!sidebarCollapsed}
        aria-keyshortcuts="Control+B Meta+B"
        onClick={toggleSidebar}
      >
        <PanelLeft size={18} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="menu-trigger"
        aria-label="메뉴 열기"
        aria-expanded={navigationOpen}
        aria-controls={navigationOpen ? NAVIGATION_DRAWER_ID : undefined}
        onClick={openNavigation}
      >
        <Menu size={20} aria-hidden="true" />
      </button>
    </>
  )
}

export interface Crumb {
  label: string
  to?: string
}

/** 머리띠 위치 경로: 묶음 › 현재 화면. 마지막 항목만 진하게. */
export function PageCrumbs({ items }: { items: readonly Crumb[] }) {
  return (
    <nav className="page-crumbs" aria-label="현재 위치">
      <ol>
        {items.map((item, index) => {
          const last = index === items.length - 1
          return (
            <li key={`${item.label}-${index}`} className={last ? 'page-crumbs__current' : undefined} aria-current={last ? 'page' : undefined}>
              {item.to && !last ? <Link to={item.to}>{item.label}</Link> : <span>{item.label}</span>}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

/** 사이드바 단추 + 위치 경로(+ 오른쪽 덧붙임)로 된 본문 머리띠. */
export function PageTopbar({ crumbs, aside }: { crumbs: readonly Crumb[]; aside?: ReactNode }) {
  return (
    <header className="page-topbar">
      <NavigationTrigger />
      <span className="page-topbar__divider" aria-hidden="true" />
      <PageCrumbs items={crumbs} />
      {aside ? <div className="page-topbar__aside">{aside}</div> : null}
    </header>
  )
}

export function WorkspacePageFrame({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  const normalized = pathname.replace(/\/+$/, '')
  const pageTitle = WORKSPACE_PAGE_TITLES[normalized] ?? null
  const group = WORKSPACE_PAGE_GROUPS[normalized] ?? SITE_NAME
  return (
    <div className="workspace-page-frame">
      <PageTopbar crumbs={pageTitle ? [{ label: group }, { label: pageTitle }] : [{ label: group }]} />
      <main id="main-content" className="workspace-main" tabIndex={0}>
        <div className="workspace-main__content">{children}</div>
      </main>
    </div>
  )
}
