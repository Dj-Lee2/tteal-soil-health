import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import observedPublicSnapshot from '../../public/observed-snapshot-public-v0.1.json'
import shiFieldsArtifact from '../../public/shi-fields-v0.1.json'

const publicRuntimeResponse = {
  status: 'ok',
  mode: 'public_demo',
  observed_research_enabled: false,
  observed_evaluation_enabled: false,
  qa_enabled: false,
}

function jsonResponse(body: unknown, ok = true, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), {
    status: ok ? status : (status >= 400 ? status : 500),
    headers: { 'Content-Type': 'application/json' },
  }))
}

function mockPublicApi() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
    const url = String(input)
    if (url.endsWith('/health/live')) return jsonResponse(publicRuntimeResponse)
    if (url.endsWith('/observed-snapshot-public-v0.1.json')) return jsonResponse(observedPublicSnapshot)
    if (url.endsWith('/shi-fields-v0.1.json')) return jsonResponse(shiFieldsArtifact)
    return jsonResponse({ detail: 'not found' }, false, 404)
  })
}

afterEach(() => {
  window.history.replaceState({}, '', '/')
  sessionStorage.clear()
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('토양건강성 평가', () => {
  it('renders unknown routes inside the public layout with route title and main focus', async () => {
    mockPublicApi()
    window.history.replaceState({}, '', '/missing-route')
    render(<App />)

    expect(await screen.findByRole('heading', { name: /요청한 화면을 찾을 수 없습니다/ })).toBeInTheDocument()
    await waitFor(() => expect(document.title).toContain('페이지를 찾을 수 없음'))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('main')))
  })

  it('normalizes trailing slashes before choosing the page title', async () => {
    mockPublicApi()
    window.history.replaceState({}, '', '/' + 'home/')
    render(<App />)

    expect(await screen.findByRole('heading', { name: '프로젝트', level: 1 })).toBeInTheDocument()
    await waitFor(() => expect(document.title).toBe('프로젝트 · 떼알'))
    // 프로젝트 목록은 사이드바 묶음 밖(브랜드가 그 링크) — 머리띠 앞 칸은 브랜드 이름, 브랜드 링크가 현재 위치
    expect(within(screen.getByRole('navigation', { name: '현재 위치' })).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['떼알', '프로젝트'])
    expect(screen.getAllByRole('link', { name: '떼알 홈' })[0]).toHaveAttribute('aria-current', 'page')
  })

  it('does not label an unknown project as a valid dashboard', async () => {
    mockPublicApi()
    window.history.replaceState({}, '', '/projects/not-a-project')
    render(<App />)

    expect(await screen.findByRole('heading', { name: '프로젝트를 찾을 수 없습니다.' })).toBeInTheDocument()
    await waitFor(() => expect(document.title).toContain('프로젝트를 찾을 수 없음'))
  })

  it('does not label an unknown project child route as a valid dashboard', async () => {
    mockPublicApi()
    window.history.replaceState({}, '', '/projects/observed-upland/not-a-stage')
    render(<App />)

    await waitFor(() => expect(document.title).toContain('페이지를 찾을 수 없음'))
    expect(document.title).not.toContain('대시보드')
  })

  it('serves the observed workspace publicly from the static aggregate, never the private API', async () => {
    const fetchMock = mockPublicApi()
    window.history.replaceState({}, '', '/projects/observed-upland')
    render(<App />)

    // 처음 여는 프로젝트는 개요(설명 + 절차 카드)부터
    expect(await screen.findByRole('heading', { name: '개요', level: 1 })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/projects/observed-upland/overview')
    const urls = fetchMock.mock.calls.map(([input]) => String(input))
    // the public site reads the git-shipped aggregate, never the private local research API
    expect(urls.some((url) => url.includes('/api/v1/research/'))).toBe(false)
    expect(urls.some((url) => url.endsWith('/observed-snapshot-public-v0.1.json'))).toBe(true)
  })

  it('reopens a known project at the last active work stage', async () => {
    mockPublicApi()
    window.localStorage.setItem('soil.project.last-stage.observed-upland', '/projects/observed-upland/scoring')
    window.history.replaceState({}, '', '/projects/observed-upland')
    render(<App />)

    expect(await screen.findByRole('heading', { name: '3 점수화', level: 1 })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/projects/observed-upland/scoring')
  })

  it('opens the project overview as a docs-style dashboard: summary cards and the stage list', async () => {
    mockPublicApi()
    window.history.replaceState({}, '', '/projects/observed-upland/overview')
    render(<App />)

    expect(await screen.findByRole('heading', { name: '개요', level: 1 })).toBeInTheDocument()
    const facts = screen.getByRole('region', { name: '자료 요약' })
    expect(within(facts).getByText('814포장')).toBeInTheDocument()
    const steps = screen.getByRole('list', { name: '평가체계 만들기 단계' })
    expect(within(steps).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/projects/observed-upland/data',
      '/projects/observed-upland/distribution',
      '/projects/observed-upland/indicators',
      '/projects/observed-upland/scoring',
      '/projects/observed-upland/integration',
      '/projects/observed-upland/validation',
      '/projects/observed-upland/assessment',
    ])
    const crumbs = screen.getByRole('navigation', { name: '현재 위치' })
    expect(within(crumbs).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['전국 유기농 밭 연구자료', '시작하기', '개요'])
  })

  it.each([
    ['/projects', '/home'],
    ['/data/provided', '/new'],
    ['/methodology', '/methods'],
    ['/methods?tab=evidence', '/methods/evidence'],
  ])('redirects the old address %s to %s', async (from, to) => {
    mockPublicApi()
    window.history.replaceState({}, '', from)
    render(<App />)
    await waitFor(() => expect(window.location.pathname).toBe(to))
  })

  it('opens project reference screens at their own addresses and maps the short-lived tab links', async () => {
    mockPublicApi()
    window.history.replaceState({}, '', '/projects/observed-upland/methods?tab=regions')
    render(<App />)
    await waitFor(() => expect(window.location.pathname).toBe('/projects/observed-upland/regions'))
    expect(await screen.findByRole('heading', { name: '권역 자료', level: 1 })).toBeInTheDocument()
  })

  it('sends a first-time visitor from / to the 도구 안내 page titled by purpose, with no project count', async () => {
    mockPublicApi()
    window.history.replaceState({}, '', '/')
    render(<App />)
    expect(await screen.findByRole('heading', { name: '토양 측정 자료로 토양건강성 평가체계를 만들고 비교합니다', level: 1 })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/guide')
    await waitFor(() => expect(document.title).toBe('도구 안내 · 떼알'))
    // 첫 방문: '프로젝트 0개' 카드·사이드바 프로젝트 묶음·이어서 하기 줄이 없다
    expect(screen.queryByText(/프로젝트 0개/)).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: '프로젝트' })).not.toBeInTheDocument()
    expect(screen.queryByText('이어서 하기')).not.toBeInTheDocument()
    // 첫 방문: 프로젝트 목록으로 가는 길은 브랜드(홈) 하나뿐(프로젝트 묶음의 '모든 프로젝트' 줄은 없음)
    expect([...document.querySelectorAll('a[href="/home"]')].map((link) => link.getAttribute('aria-label') ?? link.textContent)).toEqual(['떼알 홈'])
  })

  it('fails closed when the runtime mode contract is missing', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(() => jsonResponse({ status: 'ok' }))
    window.history.replaceState({}, '', '/projects/observed-upland')
    render(<App />)

    expect(await screen.findByRole('heading', { name: '연구 화면을 열 수 없습니다' })).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('대시보드')).not.toBeInTheDocument()
  })

  it('rejects non-string runtime modes instead of coercing them into a route tree', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(() => jsonResponse({
      status: 'ok',
      mode: ['production'],
      observed_research_enabled: false,
      observed_evaluation_enabled: false,
      qa_enabled: false,
    }))
    window.history.replaceState({}, '', '/projects/observed-upland')
    render(<App />)

    expect(await screen.findByRole('heading', { name: '연구 화면을 열 수 없습니다' })).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('대시보드')).not.toBeInTheDocument()
  })

  it('shows the runtime loading state in service copy without demo-era wording', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise<Response>(() => {}))
    window.history.replaceState({}, '', '/')
    render(<App />)

    expect(await screen.findByRole('heading', { name: '연구 화면을 여는 중입니다' })).toBeInTheDocument()
    expect(screen.getByText('연구 화면을 준비하고 있습니다.')).toBeInTheDocument()
    expect(screen.queryByText(/데모/)).not.toBeInTheDocument()
  })

  it('renders the design system sample at /design-system with every shared component', async () => {
    mockPublicApi()
    window.history.replaceState({}, '', '/design-system')
    render(<App />)
    expect(await screen.findByRole('heading', { level: 1, name: '디자인 시스템' })).toBeInTheDocument()
    for (const title of ['색', '글자', '단추', '선택', '배지·안내', '숫자 카드']) {
      expect(screen.getByRole('heading', { level: 2, name: title })).toBeInTheDocument()
    }
    expect(screen.getByRole('group', { name: '점수 함수(견본)' })).toBeInTheDocument()
    await waitFor(() => expect(document.title).toBe('디자인 시스템 · 떼알'))
  })

  it('separates the two ways to start, previews real screens, and groups 0~5 into three flows on the guide', async () => {
    mockPublicApi()
    window.history.replaceState({}, '', '/guide')
    render(<App />)
    await screen.findByRole('heading', { level: 1, name: '토양 측정 자료로 토양건강성 평가체계를 만들고 비교합니다' })
    const start = screen.getByRole('region', { name: '시작하는 두 가지 길' })
    expect(within(start).getByRole('heading', { name: /제공 자료로 시작/ })).toHaveTextContent('내 자료 없이')
    expect(within(start).getByRole('button', { name: /전국 유기농 밭 연구자료로 시작/ })).toHaveTextContent('밭 · 814포장')
    expect(within(start).getByRole('button', { name: /전국 유기농 논 연구자료로 시작/ })).toHaveTextContent('논 · 799포장')
    expect(within(start).getByRole('link', { name: /파일 올리기/ })).toHaveAttribute('href', '/new?upload=1')

    // 실제 화면 미리보기: 노드 흐름 크게 + 단계 화면 넷 작은 그림, 누르면 크게 보기(←→로 넘기고 Esc로 닫음)
    const preview = screen.getByRole('heading', { name: '계산 결과 미리보기' }).closest('section') as HTMLElement
    expect(within(preview).queryByRole('tablist')).not.toBeInTheDocument()
    expect(within(preview).getByRole('img', { name: /노드 흐름 화면/ })).toBeInTheDocument()
    expect(within(preview).getByRole('button', { name: /밭 자료로 직접 바꿔 보기/ })).toBeInTheDocument()
    const shots = within(within(preview).getByRole('list', { name: '단계 화면 미리보기' })).getAllByRole('button')
    expect(shots.map((shot) => shot.getAttribute('aria-label'))).toEqual(['분포·전처리 화면 크게 보기', '대표지표 선발 화면 크게 보기', 'SHI·등급 분포 화면 크게 보기', '권역 비교 화면 크게 보기'])
    expect(shots[0]).toHaveTextContent('사용 가능')
    expect(shots[2]).toHaveTextContent('탐색용')
    expect(screen.queryByRole('button', { name: /전체 보기|접기/ })).not.toBeInTheDocument()
    fireEvent.click(shots[2])
    const lightbox = screen.getByRole('dialog', { name: 'SHI·등급 분포' })
    expect(within(lightbox).getByRole('img', { name: /전체 SHI 평균 53.8/ })).toBeInTheDocument()
    expect(within(lightbox).getByRole('button', { name: '닫기' })).toHaveFocus()
    expect(within(lightbox).queryByRole('button', { name: /밭 자료로 직접 바꿔 보기/ })).not.toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(screen.getByRole('dialog', { name: '권역 비교' })).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(within(screen.getByRole('dialog', { name: '노드 흐름' })).getByRole('button', { name: /밭 자료로 직접 바꿔 보기/ })).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(shots[2]).toHaveFocus())
    fireEvent.click(shots[0])
    expect(await screen.findByRole('dialog', { name: '분포·전처리' })).toBeInTheDocument()
    window.history.back()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(window.location.pathname).toBe('/guide')
    await waitFor(() => expect(shots[0]).toHaveFocus())

    // 0~5단계는 세 흐름으로, 지원 범위는 세 구분으로
    const flows = screen.getByRole('heading', { name: '평가체계를 만드는 세 흐름' }).closest('section') as HTMLElement
    expect(within(flows).getAllByRole('listitem')).toHaveLength(3)
    expect(screen.queryByRole('heading', { name: '평가체계 만들기 절차' })).not.toBeInTheDocument()
    const scope = screen.getByRole('heading', { name: '지원 범위' }).closest('section') as HTMLElement
    expect(within(scope).getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)).toEqual(['사용 가능', '탐색용', '준비 중'])
    expect(scope).toHaveTextContent('grouped nested CV')
    expect(scope).not.toHaveTextContent('탐색적 계산값')
    // 지원하지 않는 검증·확정 결과를 약속하지 않는다
    expect(document.body.textContent).not.toMatch(/검증된 (점수|등급|지수)|확정 등급을 (제공|계산)/)
  })

  it('shows one 이어서 하기 line on the guide once a project exists', async () => {
    mockPublicApi()
    window.history.replaceState({}, '', '/guide')
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: /전국 유기농 밭 연구자료로 시작/ }))
    // /projects/<id> → /projects/<id>/overview 넘김이 끝난 뒤에 옮긴다(늦은 넘김이 도구 안내를 덮지 않게)
    expect(await screen.findByRole('heading', { name: '개요', level: 1 }, { timeout: 10_000 })).toBeInTheDocument()
    window.history.pushState({}, '', '/guide')
    window.dispatchEvent(new PopStateEvent('popstate'))
    const resume = (await screen.findByText('이어서 하기')).closest('.guide-resume') as HTMLElement
    expect(within(resume).getByRole('link', { name: '전국 유기농 밭 연구자료 분석' })).toHaveAttribute('href', expect.stringMatching(/^\/projects\/project-/))
    // 프로젝트 목록으로 가는 길은 사이드바 '프로젝트' 묶음의 '모든 프로젝트' 하나
    expect([...document.querySelectorAll('a[href="/home"]')].map((link) => link.getAttribute('aria-label') ?? link.textContent)).toEqual(['떼알 홈', '모든 프로젝트 1개'])
  }, 30_000)
})
