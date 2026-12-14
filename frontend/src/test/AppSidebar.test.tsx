import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import observedPublicSnapshot from '../../public/observed-snapshot-public-v0.1.json'
import shiFieldsArtifact from '../../public/shi-fields-v0.1.json'

const runtime = {
  status: 'ok',
  mode: 'public_demo',
  observed_research_enabled: false,
  observed_evaluation_enabled: false,
  qa_enabled: false,
}

function jsonResponse(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))
}

function mockApi() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
    const url = String(input)
    if (url.endsWith('/health/live')) return jsonResponse(runtime)
    if (url.endsWith('/observed-snapshot-public-v0.1.json')) return jsonResponse(observedPublicSnapshot)
    if (url.endsWith('/shi-fields-v0.1.json')) return jsonResponse(shiFieldsArtifact)
    return jsonResponse({ detail: 'not found' }, 404)
  })
}

afterEach(() => {
  window.history.replaceState({}, '', '/')
  window.localStorage.clear()
  vi.restoreAllMocks()
})

// 펼친 사이드바 메뉴는 BranchedMenu(묶음 머리 단추 + 펼친 줄기 아래 링크). 접힌 묶음은 inert라 링크가 화면에 없다.
function subMenus(container: HTMLElement) {
  return Array.from(container.querySelectorAll<HTMLElement>('.branched-menu__section')).map((section) => [
    section.querySelector('.branched-menu__head')?.textContent,
    section.hasAttribute('data-open')
      ? Array.from(section.querySelectorAll('.branched-menu__item')).map((link) => link.textContent)
      : [],
  ])
}

describe('shadcn sidebar-07 사이드바', () => {
  it('프로젝트 밖: 홈 · 펼치는 메뉴 묶음 · (프로젝트가 있을 때만) 프로젝트 묶음 · 테마 바닥줄', async () => {
    mockApi()
    window.history.replaceState({}, '', '/guide')
    render(<App />)
    await screen.findByRole('heading', { level: 1, name: '토양 측정 자료로 토양건강성 평가체계를 만들고 비교합니다' })
    const sidebar = screen.getByLabelText('사이드바')
    // 맨 위는 홈 링크 하나 — 메뉴를 여는 단추가 아니다(프로젝트 전환·도구 안내 중복 없앰)
    const home = within(sidebar).getByRole('link', { name: '떼알 홈' })
    expect(home).toHaveAttribute('href', '/home')
    // 판 번호(v0.3)는 쓰지 않는다(2026-10-05), 기호는 떼알
    expect(home).toHaveTextContent('떼알')
    expect(home).toHaveTextContent('유기농 토양건강성 평가')
    expect(home).not.toHaveTextContent(/v\d/)
    expect(home.querySelector('svg.brand-mark')).not.toBeNull()
    expect(home).not.toHaveAttribute('aria-haspopup')
    expect(within(sidebar).queryByRole('button', { name: /작업공간 전환/ })).not.toBeInTheDocument()
    const menu = within(sidebar).getByRole('navigation', { name: '전체 메뉴' })
    expect(subMenus(menu)).toEqual([
      ['시작하기', ['도구 안내', '새 분석', '평가체계로 평가']],
      ['참고', ['계산 방법', '문헌 근거·Q&A']],
    ])
    expect(within(menu).getByRole('link', { name: '도구 안내' })).toHaveAttribute('aria-current', 'page')
    // 첫 방문(프로젝트 0개): 프로젝트 묶음을 그리지 않는다
    expect(within(sidebar).queryByRole('group', { name: '프로젝트' })).not.toBeInTheDocument()
    // 프로젝트 목록으로 가는 길은 브랜드(홈) 하나뿐
    expect(sidebar.querySelectorAll('a[href="/home"]:not(.sb-home)')).toHaveLength(0)
    expect(within(sidebar).getByRole('button', { name: /모드로 전환/ })).toHaveTextContent('화면 테마')

    // Collapsible: 묶음 단추로 접고 편다
    const start = within(menu).getByRole('button', { name: '시작하기' })
    expect(start).toHaveAttribute('aria-expanded', 'true')
    // 묶음 이름 오른쪽에 열림·닫힘 화살표(>) — 열리면 90° 도는 것은 CSS(data-open)
    expect(start.querySelector('svg.branched-menu__chevron')).not.toBeNull()
    fireEvent.click(start)
    expect(start).toHaveAttribute('aria-expanded', 'false')
    expect(start.closest('.branched-menu__section')).not.toHaveAttribute('data-open')
    // 접힌 묶음(BranchedMenu)은 inert — 링크가 남아 있어도 초점·화면 읽기에서 빠진다
    expect(within(menu).getByText('도구 안내').closest('[inert]')).not.toBeNull()
    // 고른 화면까지 액센트 선이 그려진다(그 항목의 stroke-dashoffset 0)
    expect(menu.querySelector('.branched-menu__item[data-active]')).toHaveTextContent('도구 안내')
  })

  it('프로젝트 안: 왼쪽은 홈 사이드바 그대로(지금 프로젝트 강조), 단계는 본문 위 번호 단계 줄', async () => {
    mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/scoring')
    render(<App />)
    expect(await screen.findByRole('heading', { level: 1, name: '3 점수화' })).toBeInTheDocument()
    const sidebar = screen.getByLabelText('사이드바')
    const menu = within(sidebar).getByRole('navigation', { name: '전체 메뉴' })
    expect(subMenus(menu)).toEqual([
      ['시작하기', ['도구 안내', '새 분석', '평가체계로 평가']],
      ['참고', ['계산 방법', '문헌 근거·Q&A']],
    ])
    // 참고는 이 프로젝트 안 주소로 열어 단계 줄이 남는다
    expect(within(menu).getByRole('link', { name: '계산 방법' })).toHaveAttribute('href', '/projects/observed-upland/methods')
    const projects = within(sidebar).getByRole('group', { name: '프로젝트' })
    expect(within(projects).getByRole('link', { name: /전국 유기농 밭 연구자료/ })).toHaveAttribute('aria-current', 'true')
    expect(within(projects).getByRole('link', { name: /^모든 프로젝트/ })).toHaveAttribute('href', '/home')
    expect(within(sidebar).getByRole('link', { name: '떼알 홈' })).toHaveAttribute('href', '/home')
    expect(within(sidebar).queryByRole('navigation', { name: '홈 메뉴' })).not.toBeInTheDocument()

    // 단계 줄: 사이드바 밖, 개요 · 0~5 · 내 포장 진단 | 권역 자료, 노드 흐름은 보기 전환
    const stages = screen.getByRole('navigation', { name: '프로젝트 단계' })
    expect(sidebar).not.toContainElement(stages)
    expect([...stages.querySelectorAll('.stage-bar__step')].map((link) => link.textContent)).toEqual([
      '개요', '0자료 확인', '1분포·전처리', '2대표지표 선발', '3점수화', '4가중·통합', '5검증·저장', '6건강성 평가', '내 포장 진단', '권역 자료',
    ])
    expect(within(stages).getByRole('link', { name: /점수화/ })).toHaveAttribute('aria-current', 'page')
    const view = within(stages).getByRole('group', { name: '보기' })
    expect(within(view).getByRole('link', { name: '노드 흐름' })).toHaveAttribute('href', '/projects/observed-upland/flow')
    // 단계 상태 글자(21/21, SHI …)는 붙이지 않는다
    expect(stages.textContent).not.toMatch(/\d+\/\d+|SHI/)
  })

  it('단계 줄의 보기 전환으로 노드 흐름을 열면 노드 흐름이 켜진다', async () => {
    mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/overview')
    render(<App />)
    await screen.findByRole('heading', { level: 1, name: '개요' })
    const view = within(screen.getByRole('navigation', { name: '프로젝트 단계' })).getByRole('group', { name: '보기' })
    expect(within(view).getByRole('link', { name: '단계별' })).toHaveAttribute('data-on', 'true')
    fireEvent.click(within(view).getByRole('link', { name: '노드 흐름' }))
    expect(await screen.findByRole('heading', { level: 1, name: '노드 흐름' })).toBeInTheDocument()
    expect(within(view).getByRole('link', { name: '노드 흐름' })).toHaveAttribute('data-on', 'true')
  })

  it('단계 줄의 보기 전환은 마지막으로 본 단계로 돌아온다', async () => {
    mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/scoring')
    render(<App />)
    await screen.findByRole('heading', { level: 1, name: '3 점수화' })
    const view = within(screen.getByRole('navigation', { name: '프로젝트 단계' })).getByRole('group', { name: '보기' })
    fireEvent.click(within(view).getByRole('link', { name: '노드 흐름' }))
    await screen.findByRole('heading', { level: 1, name: '노드 흐름' })
    expect(within(view).getByRole('link', { name: '단계별' })).toHaveAttribute('href', '/projects/observed-upland/scoring')
    fireEvent.click(within(view).getByRole('link', { name: '단계별' }))
    expect(await screen.findByRole('heading', { level: 1, name: '3 점수화' })).toBeInTheDocument()
  })

  it('홈: 프로젝트 안에서 누르면 메뉴 없이 홈(프로젝트 목록)으로 간다', async () => {
    mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/overview')
    render(<App />)
    await screen.findByRole('heading', { level: 1, name: '개요' })
    fireEvent.click(screen.getByRole('link', { name: '떼알 홈' }))
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(await screen.findByRole('heading', { level: 1, name: '프로젝트' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/home')
  })

  it('collapsible="icon": 프로젝트 안에서도 사이드바만 아이콘 줄로 접히고 단계 줄은 남는다, 선택을 기억한다', async () => {
    mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/overview')
    const { unmount } = render(<App />)
    await screen.findByRole('heading', { level: 1, name: '개요' })
    const sidebar = screen.getByLabelText('사이드바')
    expect(sidebar).toHaveAttribute('data-state', 'expanded')
    fireEvent.click(screen.getByRole('button', { name: '사이드바 닫기' }))
    expect(sidebar).toHaveAttribute('data-state', 'collapsed')
    expect(sidebar).toHaveAttribute('data-collapsible', 'icon')
    expect(sidebar).not.toHaveAttribute('inert')
    expect(within(sidebar).queryByRole('group', { name: '프로젝트' })).not.toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: '프로젝트 단계' })).toBeInTheDocument()
    expect(window.localStorage.getItem('soil.sidebar.collapsed')).toBe('true')
    unmount()

    render(<App />)
    await screen.findByRole('heading', { level: 1, name: '개요' })
    expect(document.querySelector('.app-sidebar--desktop')).toHaveAttribute('data-state', 'collapsed')
    fireEvent.keyDown(window, { key: 'b', ctrlKey: true })
    expect(screen.getByLabelText('사이드바')).toHaveAttribute('data-state', 'expanded')
  })

  it('collapsible="icon": 프로젝트 밖 홈 사이드바는 아이콘 줄로 접히고 묶음 아이콘이 그 묶음 첫 화면 링크가 된다', async () => {
    mockApi()
    window.history.replaceState({}, '', '/guide')
    render(<App />)
    await screen.findByRole('heading', { level: 1, name: '토양 측정 자료로 토양건강성 평가체계를 만들고 비교합니다' })
    const sidebar = screen.getByLabelText('사이드바')
    fireEvent.click(screen.getByRole('button', { name: '사이드바 닫기' }))
    expect(sidebar).toHaveAttribute('data-collapsible', 'icon')
    const reference = within(sidebar).getByRole('link', { name: '참고' })
    expect(reference).toHaveAttribute('href', '/methods')
    expect(reference).toHaveAttribute('data-tooltip', '참고')
    expect(within(sidebar).queryByRole('navigation', { name: '홈 메뉴' })).not.toBeInTheDocument()
  })
})
