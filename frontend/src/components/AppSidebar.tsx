import {
  FolderKanban,
  MoreHorizontal,
  Pencil,
  Trash2,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router'
import { useCurrentProject } from './use-current-project'
import { useMediaQuery } from './useMediaQuery'
import BranchedMenu from './BranchedMenu'
import { DropdownMenu } from './DropdownMenu'
import { BrandMark } from './BrandMark'
import { SITE_NAME, SITE_SUBTITLE } from '../workspace/page-metadata'
import { ThemeToggle } from './ThemeToggle'
import { globalNavigationGroups, isActivePath, type NavGroup } from './sidebar-nav'
import { useDeleteProject } from '../workspace/use-delete-project'
import { useRenameProject } from '../workspace/use-rename-project'
import { lastProjectStageLabel } from '../workspace/project-entry'
import { useWorkspace } from '../workspace/WorkspaceContext'

// shadcn `sidebar-07`을 옮긴 사이드바(2026-10-02 연구자 지시: `npx shadcn@latest add sidebar-07` 참고).
//   SidebarHeader  — 홈: 로고 사각 + 이름, 누르면 첫 화면(도구 안내). 메뉴 없음(2026-10-03, 예전 작업공간 전환 메뉴는 없앰)
//   SidebarContent — NavMain: 묶음 라벨 아래 아이콘 + 이름 + 펼침 화살표(Collapsible), 펼치면 하위 항목
//                  — NavProjects: '프로젝트' 묶음, 항목마다 ⋯ 메뉴, 마지막 줄 '모든 프로젝트 N개'(프로젝트가 없으면 묶음째 숨김)
//   SidebarFooter  — 화면 테마(NavUser 자리; 계정이 없으므로). 대비는 늘 고대비라 켜고 끄는 단추가 없다.
//   (SidebarRail — 가장자리를 눌러 접고 펴던 막대는 2026-10-03 연구자 지시로 없앴다. 접기·펴기는 머리띠 단추와 Ctrl/⌘+B)
// collapsible="icon": 접으면 48px 아이콘 줄이 되고, 묶음 아이콘을 누르면 그 묶음 첫 화면으로 간다(이름은 툴팁).
// 프로젝트 안팎 모두 같은 컴포넌트가 주소에서 프로젝트를 찾아 그린다(예전 portal 슬롯은 없앴다).
// 프로젝트 안에서도 같은 홈 사이드바(2026-10-03 연구자 결정, 시안 C) — 지금 프로젝트는 '프로젝트' 묶음에서 강조되고,
// 단계는 본문 위 단계 줄(ProjectStageBar)이 맡는다. 예전 레일+단계 패널은 없앴다.

const PROJECT_LIMIT = 5

/** SidebarHeader = 홈(로고 + 이름). 누르면 홈(/home, 프로젝트 목록)으로 간다 — 메뉴를 열지 않는다.
 *  2026-10-05 연구자: 브랜드를 누르면 도구 안내가 아니라 홈으로. 도구 안내는 '시작' 묶음에 그대로 있다.
 *  (10-03: 홈 자리의 전환 메뉴는 중복이라 없앰.)
 *  프로젝트는 아래 '프로젝트' 묶음, 지금 프로젝트 이름은 머리띠 경로에 있다. */
function SidebarHome({ onNavigate }: { onNavigate?: () => void }) {
  const { pathname } = useLocation()
  return (
    <Link
      to="/home"
      className="sb-menu-button sb-menu-button--lg sb-home"
      aria-label={`${SITE_NAME} 홈`}
      aria-current={pathname.replace(/\/+$/, '') === '/home' ? 'page' : undefined}
      data-tooltip="홈"
      onClick={onNavigate}
    >
      <span className="sb-logo sb-logo--brand" aria-hidden="true"><BrandMark /></span>
      <span className="sb-two-line" aria-hidden="true">
        <strong>{SITE_NAME}</strong>
        <span>{SITE_SUBTITLE}</span>
      </span>
    </Link>
  )
}

/** NavMain: 묶음 하나 = 아이콘 + 이름 + 펼침 화살표, 펼치면 하위 항목(왼쪽 안내선). */
function NavMain({ label, groups, iconMode, onNavigate, drawer = false }: {
  label: string
  groups: NavGroup[]
  iconMode: boolean
  onNavigate?: () => void
  /** 좁은 화면 드로어: 손가락 대상 44px 줄 */
  drawer?: boolean
}) {
  const { pathname } = useLocation()
  const coarsePointer = useMediaQuery('(pointer: coarse)')
  const activeKey = groups.find((group) => group.items.some((item) => isActivePath(pathname, item.to)))?.key
  // 처음에는 모든 묶음을 펼쳐 단계가 한눈에 보이게 한다(연구자: 절차별로 바로 누르는 구성). 접은 묶음은 화면을 옮겨도 유지.
  const [open, setOpen] = useState<Set<string>>(() => new Set(groups.map((group) => group.key)))
  // 다른 묶음의 화면으로 옮겨 가면 그 묶음을 펼친다(이미 펼친 묶음은 그대로).
  useEffect(() => {
    if (!activeKey) return
    setOpen((current) => (current.has(activeKey) ? current : new Set([...current, activeKey])))
  }, [activeKey])
  const toggle = (key: string) => setOpen((current) => {
    const next = new Set(current)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  })
  // 펼친 사이드바: React Bits BranchedMenu(줄기·가지 선, 고른 화면까지 액센트 선이 그려진다 — 연구자 지시 10-02).
  // 접힌 아이콘 줄은 묶음 아이콘 링크 그대로.
  if (!iconMode) {
    const touchRows = drawer || coarsePointer
    const activeTo = groups.flatMap((group) => group.items).find((item) => isActivePath(pathname, item.to))?.to ?? ''
    const openIndexes = new Set(groups.map((group, index) => (open.has(group.key) ? index : -1)).filter((index) => index >= 0))
    return (
      <div className="sb-group" role="group" aria-label={label}>
        <p className="sb-group-label" aria-hidden="true">{label}</p>
        <BranchedMenu
          ariaLabel={`${label} 메뉴`}
          items={groups.map((group) => ({
            label: group.title,
            value: group.key,
            children: group.items.map((item) => ({
              value: item.to,
              label: item.label,
              to: item.to,
              icon: item.icon
                ? <item.icon size={16} strokeWidth={1.8} aria-hidden="true" />
                : item.prefix ? <span className="branched-menu__num">{item.prefix}</span> : undefined,
            })),
          }))}
          open={openIndexes}
          active={activeTo}
          onToggle={(index) => toggle(groups[index].key)}
          onSelect={() => onNavigate?.()}
          width={248}
          rowHeight={touchRows ? 44 : 36}
          indent={40}
          trunk={14}
          radius={10}
          lineWidth={1.5}
          fontSize={15}
          drawDuration={400}
          foldDuration={300}
        />
      </div>
    )
  }
  return (
    <div className="sb-group" role="group" aria-label={label}>
      <p className="sb-group-label" aria-hidden="true">{label}</p>
      <ul className="sb-menu">
        {groups.map((group) => {
          const Icon = group.icon
          const groupActive = group.key === activeKey
          return (
            <li key={group.key} className="sb-menu-item">
              <Link
                to={group.items[0].to}
                className={`sb-menu-button${groupActive ? ' sb-menu-button--active' : ''}`}
                aria-label={group.title}
                data-tooltip={group.title}
                aria-current={groupActive ? 'true' : undefined}
              >
                <Icon size={16} aria-hidden="true" />
              </Link>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** NavProjects: 프로젝트 묶음(아이콘 줄에서는 숨김). 지금 프로젝트는 강조, 항목마다 ⋯ 메뉴, 마지막 줄 '모든 프로젝트 N개'.
 *  프로젝트가 없으면(첫 방문) 묶음째 그리지 않는다. 프로젝트 목록(/home)으로 가는 길은 이 마지막 줄 하나. */
function NavProjects({ onNavigate }: { onNavigate?: () => void }) {
  const { projects } = useWorkspace()
  const { deleteProject, dialog: deleteDialog } = useDeleteProject()
  const { renameProject, dialog: renameDialog } = useRenameProject()
  const current = useCurrentProject()
  const shown = projects.slice(0, PROJECT_LIMIT)
  // 예전 고정 공개 프로젝트처럼 목록에 없는 지금 프로젝트는 맨 위에 더해 보인다
  const list = current && !shown.some((project) => project.id === current.project.id) ? [current.project, ...shown] : shown
  if (list.length === 0) return null
  return (
    <div className="sb-group sb-group--projects" role="group" aria-label="프로젝트">
      <p className="sb-group-label" aria-hidden="true">프로젝트</p>
      <ul className="sb-menu">
        {list.map((project) => {
          const isCurrent = current?.project.id === project.id
          const legacy = isCurrent && current?.legacy
          return (
            <li key={project.id} className="sb-menu-item sb-menu-item--with-action">
              <NavLink
                to={`/projects/${project.id}`}
                onClick={onNavigate}
                className={`sb-menu-button${isCurrent ? ' sb-menu-button--active' : ''}`}
                aria-current={isCurrent ? 'true' : undefined}
              >
                <FolderKanban size={16} aria-hidden="true" />
                <span className="sb-label">{project.name}</span>
              </NavLink>
              <DropdownMenu
                triggerClassName="sb-menu-action"
                triggerLabel={`${project.name} 메뉴`}
                trigger={<MoreHorizontal size={16} aria-hidden="true" />}
                side="right"
                onNavigate={onNavigate}
                entries={[
                  { key: 'resume', to: `/projects/${project.id}`, label: `이어서 열기 · ${lastProjectStageLabel(project.id)}` },
                  { key: 'overview', to: `/projects/${project.id}/overview`, label: '개요' },
                  { key: 'data', to: `/projects/${project.id}/data`, label: '0 자료 확인' },
                  { key: 'assessment', to: `/projects/${project.id}/assessment`, label: '6 건강성 평가', separated: true },
                  { key: 'diagnosis', to: `/projects/${project.id}/diagnosis`, label: '내 포장 진단' },
                  ...(legacy ? [] : [
                    { key: 'rename', label: '이름 바꾸기', icon: <Pencil size={16} aria-hidden="true" />, separated: true, onSelect: () => { void renameProject(project) } },
                    { key: 'delete', label: '프로젝트 삭제', icon: <Trash2 size={16} aria-hidden="true" />, destructive: true, onSelect: () => { void deleteProject(project) } },
                  ]),
                ]}
              />
            </li>
          )
        })}
        <li className="sb-menu-item">
          <Link className="sb-menu-button sb-menu-button--muted sb-back" to="/home" onClick={onNavigate}>
            <MoreHorizontal size={16} aria-hidden="true" />
            <span className="sb-label">모든 프로젝트{projects.length > 0 ? ` ${projects.length}개` : ''}</span>
          </Link>
        </li>
      </ul>
      {deleteDialog}{renameDialog}
    </div>
  )
}

function SidebarFooter() {
  return (
    <div className="sb-footer">
      <ThemeToggle variant="row" />
    </div>
  )
}

function SidebarContent({ iconMode, onNavigate, drawer = false }: { iconMode: boolean; onNavigate?: () => void; drawer?: boolean }) {
  const current = useCurrentProject()
  return (
    <div className="sb-content app-sidebar__scroll">
      <nav className="app-sidebar__nav" aria-label="전체 메뉴">
        <NavMain
          label="메뉴"
          groups={globalNavigationGroups(current ? `/projects/${current.project.id}` : undefined)}
          iconMode={iconMode}
          onNavigate={onNavigate}
          drawer={drawer}
        />
      </nav>
      {iconMode ? null : <NavProjects onNavigate={onNavigate} />}
    </div>
  )
}

/** 데스크톱 사이드바 = 홈 사이드바 하나(프로젝트 안팎 같음): 펼침(expanded) ↔ 아이콘 줄(collapsed).
 *  프로젝트 단계는 본문 위 단계 줄(ProjectStageBar)이 맡는다. */
export function DesktopSidebar({ collapsed }: { collapsed: boolean }) {
  return (
    <aside
      className="app-sidebar app-sidebar--desktop"
      data-state={collapsed ? 'collapsed' : 'expanded'}
      data-collapsible={collapsed ? 'icon' : ''}
      aria-label="사이드바"
    >
      <div className="app-sidebar__panel">
        <div className="sb-header"><SidebarHome /></div>
        <SidebarContent iconMode={collapsed} />
        <SidebarFooter />
      </div>
    </aside>
  )
}

export const NAVIGATION_DRAWER_ID = 'mobile-menu-drawer'

/** 좁은 화면 드로어(shadcn Sheet 자리) — 데스크톱 사이드바와 같은 내용.
 *  닫기 아이콘은 두지 않는다(2026-10-05 연구자, ORFA 휴대폰 사이드바와 같음) — 바깥(어두운 판) 누르기·Esc로 닫고,
 *  열면 브랜드(홈 링크)에 초점이 간다. */
export function NavigationDrawer({ onClose }: { onClose: () => void }) {
  return (
    <div id={NAVIGATION_DRAWER_ID} className="app-sidebar app-sidebar--drawer" role="dialog" aria-modal="true" aria-label="모바일 메뉴">
      <div className="app-sidebar__panel">
        <div className="sb-header sb-header--drawer">
          <SidebarHome onNavigate={onClose} />
        </div>
        <SidebarContent iconMode={false} onNavigate={onClose} drawer />
        <SidebarFooter />
      </div>
    </div>
  )
}
