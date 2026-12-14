import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import observedPublicSnapshot from '../../public/observed-snapshot-public-v0.1.json'
import shiFieldsArtifact from '../../public/shi-fields-v0.1.json'
import paddyShiFieldsArtifact from '../../public/shi-fields-paddy-v0.1.json'
import { INDICATOR_CATALOGS } from '../workspace/catalog'
import { WORKSPACE_STORAGE_KEY } from '../workspace/store'

const runtime = {
  status: 'ok',
  mode: 'public_demo',
  observed_research_enabled: false,
  observed_evaluation_enabled: false,
  qa_enabled: false,
}

function jsonResponse(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  }))
}

function mockWorkspaceApi() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
    const url = String(input)
    if (url.endsWith('/health/live')) return jsonResponse(runtime)
    if (url.endsWith('/observed-snapshot-public-v0.1.json')) return jsonResponse(observedPublicSnapshot)
    if (url.endsWith('/shi-fields-v0.1.json')) return jsonResponse(shiFieldsArtifact)
    if (url.endsWith('/shi-fields-paddy-v0.1.json')) return jsonResponse(paddyShiFieldsArtifact)
    return jsonResponse({ detail: 'not found' }, 404)
  })
}

afterEach(() => {
  window.history.replaceState({}, '', '/')
  window.localStorage.clear()
  vi.restoreAllMocks()
})

// 열끼리 상관이 낮은 결정적 값 — 모든 열이 같은 순서로 늘면 중복 지표 점검이 20개를 빼자고 제안한다.
function variedValue(row: number, column: number): number {
  return ((row + 1) * (column + 3) * 7919 + column * 104729) % 997 / 120 + column / 10 + 0.25
}

describe('데이터 중심 애플리케이션 셸', () => {
  it('opens on the project list with a single sidebar and no global paddy/upland switch', async () => {
    mockWorkspaceApi()
    window.history.replaceState({}, '', '/home')
    render(<App />)

    expect(await screen.findByRole('heading', { name: '프로젝트', level: 1 })).toBeInTheDocument()
    expect(screen.getByText('아직 만든 프로젝트가 없습니다')).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: '전체 메뉴' })
    expect(within(nav).getByRole('link', { name: '새 분석' })).toHaveAttribute('href', '/new')
    expect(within(nav).getByRole('link', { name: '도구 안내' })).toHaveAttribute('href', '/guide')
    expect(within(nav).queryByRole('link', { name: '프로젝트' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: '제공 데이터' })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: '작목 체계' })).not.toBeInTheDocument()
  })

  it('offers upload and provided data on one 새 분석 screen (자료 관리 화면은 새 분석으로 합침)', async () => {
    mockWorkspaceApi()
    window.history.replaceState({}, '', '/data/mine')
    render(<App />)

    expect(await screen.findByRole('heading', { name: '새 분석', level: 1 })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/new')
    const uploadButton = screen.getByRole('button', { name: /파일 올리기/ })
    // 올린 파일이 없으면 '내가 올린 자료' 구역은 보이지 않는다
    expect(screen.queryByRole('heading', { name: '내가 올린 자료' })).not.toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: /새 분석/ }).filter((link) => !link.closest('.app-sidebar'))).toHaveLength(0)
    expect(screen.getByRole('button', { name: /전국 유기농 밭 연구자료로 시작/ })).toHaveTextContent('밭 · 814포장')
    expect(screen.getByRole('button', { name: /전국 유기농 논 연구자료로 시작/ })).toHaveTextContent('논 · 799포장')
    fireEvent.click(uploadButton)
    expect(screen.getByRole('button', { name: '밭 XLSX 양식' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '논 XLSX 양식' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '밭 CSV UTF-8' })).toHaveAttribute('download', '토양건강성-밭-양식.csv')
    expect(screen.getByRole('link', { name: '논 CSV UTF-8' })).toHaveAttribute('download', '토양건강성-논-양식.csv')
  })

  it('starts the guide node-flow preview button straight into the project node flow', async () => {
    mockWorkspaceApi()
    window.history.replaceState({}, '', '/guide')
    render(<App />)

    // 노드 흐름 미리보기(크게) 아래 단추 하나 — 단계 화면 작은 그림에는 없다
    expect(await screen.findAllByRole('button', { name: /밭 자료로 직접 바꿔 보기/ })).toHaveLength(1)
    expect(screen.getByText('프로젝트와 설정은 이 브라우저에만 저장됩니다. 브라우저 자료를 지우면 사라지고 다른 기기에서는 보이지 않습니다.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /밭 자료로 직접 바꿔 보기/ }))

    expect(await screen.findByRole('heading', { name: '노드 흐름', level: 1 })).toBeInTheDocument()
    expect(window.location.pathname).toMatch(/^\/projects\/project-.+\/flow$/)
    const projectId = window.location.pathname.split('/')[2]
    await waitFor(() => {
      const saved = JSON.parse(window.localStorage.getItem(WORKSPACE_STORAGE_KEY) ?? '{}') as { projects?: Array<{ datasetId: string }> }
      expect(saved.projects?.map((project) => project.datasetId)).toEqual(['provided-upland-v1'])
    })

    // 다시 누르면 새로 만들기 전에 묻고, '이어서 하기'는 같은 프로젝트의 노드 흐름으로
    window.history.pushState({}, '', '/guide')
    window.dispatchEvent(new PopStateEvent('popstate'))
    fireEvent.click(await screen.findByRole('button', { name: /밭 자료로 직접 바꿔 보기/ }))
    const dialog = await screen.findByRole('dialog', { name: '이 자료로 만든 프로젝트가 있습니다' })
    fireEvent.click(within(dialog).getByRole('button', { name: '이어서 하기' }))
    await waitFor(() => expect(window.location.pathname).toBe(`/projects/${projectId}/flow`))
    const saved = JSON.parse(window.localStorage.getItem(WORKSPACE_STORAGE_KEY) ?? '{}') as { projects?: unknown[] }
    expect(saved.projects).toHaveLength(1)
  }, 30_000)

  it('opens the file check directly when the guide sends /new?upload=1', async () => {
    mockWorkspaceApi()
    window.history.replaceState({}, '', '/new?upload=1')
    render(<App />)
    expect(await screen.findByRole('heading', { name: '새 분석', level: 1 })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /파일 올리기/ })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByLabelText('파일 선택')).toBeInTheDocument()
  })

  it('creates a project from provided upland data, opens 개요, and asks before duplicating it', async () => {
    mockWorkspaceApi()
    window.history.replaceState({}, '', '/data/provided')
    render(<App />)

    expect(await screen.findByRole('heading', { name: '새 분석', level: 1 })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/new')
    fireEvent.click(screen.getByRole('button', { name: /전국 유기농 밭 연구자료로 시작/ }))

    expect(await screen.findByRole('heading', { name: '개요', level: 1 })).toBeInTheDocument()
    expect(screen.getByText('밭 · 완전사례 814')).toHaveAttribute('title', '밭 · 제공 자료 · 완전사례 814')
    expect(screen.queryByRole('group', { name: '작목 체계' })).not.toBeInTheDocument()
    expect(window.location.pathname).toMatch(/^\/projects\/project-.+\/overview$/)
    const firstProject = window.location.pathname.split('/')[2]
    await waitFor(() => {
      const saved = JSON.parse(window.localStorage.getItem(WORKSPACE_STORAGE_KEY) ?? '{}') as { projects?: unknown[] }
      expect(saved.projects).toHaveLength(1)
    })

    // 같은 제공 자료를 다시 고르면 새로 만들기 전에 이어서 할지 묻는다
    // 프로젝트 안에서도 홈 사이드바의 '모든 프로젝트'가 프로젝트 목록으로 간다
    fireEvent.click(screen.getByRole('link', { name: '모든 프로젝트 1개' }))
    expect(await screen.findByRole('heading', { name: '프로젝트', level: 1 })).toBeInTheDocument()
    expect(within(screen.getByRole('list', { name: '프로젝트 목록' })).getByRole('link', { name: /전국 유기농 밭 연구자료 분석/ })).toHaveTextContent('개요')
    fireEvent.click(within(screen.getByRole('navigation', { name: '전체 메뉴' })).getByRole('link', { name: '새 분석' }))
    fireEvent.click(await screen.findByRole('button', { name: /전국 유기농 밭 연구자료로 시작/ }))
    const dialog = await screen.findByRole('dialog', { name: '이 자료로 만든 프로젝트가 있습니다' })
    fireEvent.click(within(dialog).getByRole('button', { name: '이어서 하기' }))
    await waitFor(() => expect(window.location.pathname).toBe(`/projects/${firstProject}/overview`))
    const saved = JSON.parse(window.localStorage.getItem(WORKSPACE_STORAGE_KEY) ?? '{}') as { projects?: unknown[] }
    expect(saved.projects).toHaveLength(1)
  }, 30_000)

  it('deletes a project from the list and from the sidebar menu, keeping its dataset and clearing its own settings', async () => {
    mockWorkspaceApi()
    window.history.replaceState({}, '', '/new')
    render(<App />)

    // 제공 자료 밭으로 프로젝트 둘(두 번째는 '새 프로젝트로 처음부터')
    fireEvent.click(await screen.findByRole('button', { name: /전국 유기농 밭 연구자료로 시작/ }))
    expect(await screen.findByRole('heading', { name: '개요', level: 1 })).toBeInTheDocument()
    const firstId = window.location.pathname.split('/')[2]
    window.localStorage.setItem(`soil.prep.${firstId}.v1`, '{"ph":{"outlier":"trim1","transform":"none"}}')
    window.history.pushState({}, '', '/new')
    window.dispatchEvent(new PopStateEvent('popstate'))
    fireEvent.click(await screen.findByRole('button', { name: /전국 유기농 밭 연구자료로 시작/ }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: '이 자료로 만든 프로젝트가 있습니다' })).getByRole('button', { name: '새 프로젝트로 처음부터' }))
    await waitFor(() => expect(window.location.pathname).toMatch(/^\/projects\/project-.+\/overview$/))
    const secondId = window.location.pathname.split('/')[2]
    expect(secondId).not.toBe(firstId)

    // 1) 프로젝트 목록의 휴지통: 확인 창에서 취소하면 그대로, 확인하면 지운다
    window.history.pushState({}, '', '/home')
    window.dispatchEvent(new PopStateEvent('popstate'))
    const list = await screen.findByRole('list', { name: '프로젝트 목록' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    fireEvent.click(within(list).getAllByRole('button', { name: /삭제$/ })[1])
    const firstDialog = await screen.findByRole('dialog', { name: /프로젝트를 삭제할까요/ })
    expect(firstDialog).toHaveTextContent('자료(올린 파일·제공 자료)는 남습니다.')
    fireEvent.click(within(firstDialog).getByRole('button', { name: '취소' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /프로젝트를 삭제할까요/ })).not.toBeInTheDocument())
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    fireEvent.click(within(list).getAllByRole('button', { name: /삭제$/ })[1])
    fireEvent.click(within(await screen.findByRole('dialog', { name: /프로젝트를 삭제할까요/ })).getByRole('button', { name: '삭제' }))
    await waitFor(() => expect(within(screen.getByRole('list', { name: '프로젝트 목록' })).getAllByRole('listitem')).toHaveLength(1))
    const afterFirst = JSON.parse(window.localStorage.getItem(WORKSPACE_STORAGE_KEY) ?? '{}') as { projects: { id: string }[] }
    expect(afterFirst.projects.map((project) => project.id)).toEqual([secondId])
    expect(window.localStorage.getItem(`soil.prep.${firstId}.v1`)).toBeNull()

    // 2) 지금 보고 있는 프로젝트를 사이드바 프로젝트 묶음의 ⋯ 메뉴로 지우면 프로젝트 목록으로 간다
    window.history.pushState({}, '', `/projects/${secondId}/overview`)
    window.dispatchEvent(new PopStateEvent('popstate'))
    expect(await screen.findByRole('heading', { name: '개요', level: 1 })).toBeInTheDocument()
    const projectsGroup = screen.getByRole('group', { name: '프로젝트' })
    fireEvent.click(within(projectsGroup).getByRole('button', { name: /메뉴$/ }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '프로젝트 삭제' }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: /프로젝트를 삭제할까요/ })).getByRole('button', { name: '삭제' }))
    await waitFor(() => expect(window.location.pathname).toBe('/home'))
    expect(await screen.findByText('아직 만든 프로젝트가 없습니다')).toBeInTheDocument()
    const afterSecond = JSON.parse(window.localStorage.getItem(WORKSPACE_STORAGE_KEY) ?? '{}') as { projects: unknown[] }
    expect(afterSecond.projects).toHaveLength(0)
  }, 30_000)

  it('프로젝트 이름을 목록과 사이드바 ⋯ 메뉴에서 바꾸고, 설정은 그대로 둔다', async () => {
    mockWorkspaceApi()
    window.history.replaceState({}, '', '/new')
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: /전국 유기농 밭 연구자료로 시작/ }))
    expect(await screen.findByRole('heading', { name: '개요', level: 1 })).toBeInTheDocument()
    const id = window.location.pathname.split('/')[2]
    window.localStorage.setItem(`soil.prep.${id}.v1`, '{"ph":{"outlier":"trim1","transform":"none"}}')

    // 1) 목록의 연필: 취소하면 그대로, 빈 이름은 안내만, 새 이름은 저장
    window.history.pushState({}, '', '/home')
    window.dispatchEvent(new PopStateEvent('popstate'))
    const list = await screen.findByRole('list', { name: '프로젝트 목록' })
    fireEvent.click(within(list).getByRole('button', { name: /이름 바꾸기$/ }))
    const firstDialog = await screen.findByRole('dialog', { name: /프로젝트 이름 바꾸기/ })
    expect(within(firstDialog).getByRole('textbox', { name: '새 프로젝트 이름' })).toHaveValue('전국 유기농 밭 연구자료 분석')
    expect(within(firstDialog).getByRole('textbox')).toHaveAttribute('maxLength', '100')
    fireEvent.click(within(firstDialog).getByRole('button', { name: '취소' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /프로젝트 이름 바꾸기/ })).not.toBeInTheDocument())

    fireEvent.click(within(list).getByRole('button', { name: /이름 바꾸기$/ }))
    const emptyDialog = await screen.findByRole('dialog', { name: /프로젝트 이름 바꾸기/ })
    fireEvent.change(within(emptyDialog).getByRole('textbox'), { target: { value: '   ' } })
    fireEvent.click(within(emptyDialog).getByRole('button', { name: '이름 바꾸기' }))
    expect(within(emptyDialog).getByRole('alert')).toHaveTextContent('입력해 주세요')
    fireEvent.change(within(emptyDialog).getByRole('textbox'), { target: { value: '  2024 시험포장  ' } })
    fireEvent.click(within(emptyDialog).getByRole('button', { name: '이름 바꾸기' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /프로젝트 이름 바꾸기/ })).not.toBeInTheDocument())

    expect(await within(screen.getByRole('list', { name: '프로젝트 목록' })).findByText('2024 시험포장')).toBeInTheDocument()
    const saved = JSON.parse(window.localStorage.getItem(WORKSPACE_STORAGE_KEY) ?? '{}') as { projects: { id: string; name: string }[] }
    expect(saved.projects).toEqual([expect.objectContaining({ id, name: '2024 시험포장' })])
    // 프로젝트 전용 설정은 ID에 묶여 그대로 남는다
    expect(window.localStorage.getItem(`soil.prep.${id}.v1`)).not.toBeNull()

    // 2) 사이드바 ⋯ 메뉴에서도 같은 흐름
    const projectsGroup = screen.getByRole('group', { name: '프로젝트' })
    fireEvent.click(within(projectsGroup).getByRole('button', { name: '2024 시험포장 메뉴' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '이름 바꾸기' }))
    const sidebarDialog = await screen.findByRole('dialog', { name: /프로젝트 이름 바꾸기/ })
    fireEvent.change(within(sidebarDialog).getByRole('textbox'), { target: { value: '논 비교용' } })
    fireEvent.click(within(sidebarDialog).getByRole('button', { name: '이름 바꾸기' }))
    expect(await within(screen.getByRole('group', { name: '프로젝트' })).findByText('논 비교용')).toBeInTheDocument()
  })

  it('keeps uploaded CSV values scoped to the workspace and connects them to the analysis engine', async () => {
    mockWorkspaceApi()
    window.history.replaceState({}, '', '/new')
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: /파일 올리기/ }))
    expect(screen.getByText('올린 파일은 이 브라우저 안에서만 계산하며 서버로 전송하지 않습니다.')).toBeInTheDocument()
    const headers = ['토지이용', '권역', ...INDICATOR_CATALOGS.upland.map((indicator) => indicator.displayName), '농가명']
    const rows = Array.from({ length: 32 }, (_, row) => [
      '밭',
      row % 2 === 0 ? '충청' : '호남',
      ...INDICATOR_CATALOGS.upland.map((_, column) => String(variedValue(row, column))),
      '민감농가',
    ])
    const csv = [headers, ...rows].map((row) => row.join(',')).join('\n')
    const file = new File([csv], '내토양.csv', { type: 'text/csv' })
    fireEvent.change(screen.getByLabelText('파일 선택'), { target: { files: [file] } })

    expect(await screen.findByText('분석 가능한 파일입니다')).toBeInTheDocument()
    expect(screen.getByText('완전사례 32 · 제외 0')).toBeInTheDocument()
    const saveButton = screen.getByRole('button', { name: /저장하고 분석 시작/ })
    expect(saveButton).toBeDisabled()
    fireEvent.click(screen.getByRole('checkbox', { name: /한 행이 한 개의 독립 포장시료/ }))
    fireEvent.click(saveButton)

    expect(await screen.findByRole('heading', { name: '개요', level: 1 })).toBeInTheDocument()
    expect(screen.getByText('밭 · 완전사례 32')).toHaveAttribute('title', '밭 · 내 자료 · 완전사례 32')
    expect(screen.queryByText(/서버로 보내지|전송하지|보관 범위|저장하지 않는 열/)).not.toBeInTheDocument()
    const saved = window.localStorage.getItem(WORKSPACE_STORAGE_KEY) ?? ''
    expect(saved).toContain('내토양.csv')
    expect(saved).not.toContain('민감농가')

    const stageNav = screen.getByRole('navigation', { name: '프로젝트 단계' })
    expect(within(stageNav).queryByRole('link', { name: '대시보드' })).not.toBeInTheDocument()
    fireEvent.click(within(stageNav).getByRole('link', { name: /자료 확인/ }))
    expect(await screen.findByRole('heading', { name: '0 자료 확인' })).toBeInTheDocument()
    for (const section of document.querySelectorAll<HTMLElement>('section[aria-labelledby]')) {
      const labelId = section.getAttribute('aria-labelledby')
      expect(labelId && document.getElementById(labelId)).not.toBeNull()
    }
    fireEvent.click(within(stageNav).getByRole('link', { name: /분포·전처리/ }))
    expect(await screen.findByRole('heading', { name: '1 분포·전처리' })).toBeInTheDocument()
    fireEvent.click(within(stageNav).getByRole('link', { name: /대표지표 선발/ }))
    expect(await screen.findByRole('heading', { name: '2 대표지표 선발' })).toBeInTheDocument()
    // 내 자료 안정성은 브라우저에서 행 재표집으로 계산한다(행렬을 서버로 보내지 않음). 기본 병렬분석 임계값을 구한 뒤 보인다.
    expect(await screen.findByText(/포장\(행\) 단위 부트스트랩/, undefined, { timeout: 15_000 })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: '선발 안정성' })).toBeInTheDocument()
    fireEvent.click(within(stageNav).getByRole('link', { name: /가중·통합/ }))
    expect(await screen.findByRole('heading', { name: '4 가중·통합' })).toBeInTheDocument()
    expect(screen.getByText(/선택한 21개 지표 모두 이 자료의 관측 분포 기준/)).toBeInTheDocument()
    expect(screen.queryByText(/화학성은 문헌 기준/)).not.toBeInTheDocument()
  })

  it.each([
    {
      label: '지표 1개',
      headers: ['토지이용', '권역', '유기물'],
      row: (row: number) => ['밭', row % 2 === 0 ? '충청' : '호남', variedValue(row, 3)],
      custom: false,
      expectedAnalysis: 1,
    },
    {
      label: '지표 5개 + 공극률 + 연구자 추가 1개',
      headers: ['토지이용', '용적밀도', '공극률', '유기물', 'pH', '토양호흡', '지렁이수'],
      row: (row: number) => {
        const bd = 1 + variedValue(row, 0) / 200
        return ['논', bd.toFixed(4), ((1 - bd / 2.65) * 100).toFixed(4), variedValue(row, 5), variedValue(row, 7), variedValue(row, 11), variedValue(row, 13)]
      },
      custom: true,
      expectedAnalysis: 5,
    },
  ])('runs every analysis stage for an upload with $label', async ({ headers, row, custom, expectedAnalysis }) => {
    mockWorkspaceApi()
    window.history.replaceState({}, '', '/new')
    const errors: unknown[] = []
    const spy = vi.spyOn(console, 'error').mockImplementation((...args) => { errors.push(args) })
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: /파일 올리기/ }))
    const csv = [headers, ...Array.from({ length: 40 }, (_, index) => row(index))].map((cells) => cells.join(',')).join('\n')
    fireEvent.change(screen.getByLabelText('파일 선택'), { target: { files: [new File([csv], '부분지표.csv', { type: 'text/csv' })] } })
    expect(await screen.findByText('분석 가능한 파일입니다')).toBeInTheDocument()
    if (custom) {
      fireEvent.click(screen.getByRole('checkbox', { name: '지렁이수' }))
      fireEvent.change(screen.getByLabelText('지렁이수 영역'), { target: { value: 'biological' } })
      expect(await screen.findByText(/r = -1\.000/)).toBeInTheDocument()
      expect(screen.getByRole('checkbox', { name: '공극률 빼기' })).toBeChecked()
      // 짝에서 빼는 쪽을 바꿔도 교착되지 않는다(예전: 둘 다 고른 채 둘 다 거부되어 아무것도 못 뺐다)
      fireEvent.click(screen.getByRole('checkbox', { name: '용적밀도 빼기' }))
      await waitFor(() => expect(screen.getByRole('checkbox', { name: '용적밀도 빼기' })).toBeChecked())
      expect(screen.getByRole('checkbox', { name: '공극률 빼기' })).not.toBeChecked()
      fireEvent.click(screen.getByRole('checkbox', { name: '공극률 빼기' }))
      await waitFor(() => expect(screen.getByRole('checkbox', { name: '공극률 빼기' })).toBeChecked())
      expect(screen.getByRole('checkbox', { name: '용적밀도 빼기' })).not.toBeChecked()
    }
    expect(screen.getByText(new RegExp(`분석에 쓸 지표 ${expectedAnalysis}개`))).toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox', { name: /한 행이 한 개의 독립 포장시료/ }))
    fireEvent.click(screen.getByRole('button', { name: /저장하고 분석 시작/ }))
    expect(await screen.findByRole('heading', { name: '개요', level: 1 })).toBeInTheDocument()

    const stageNav = screen.getByRole('navigation', { name: '프로젝트 단계' })
    fireEvent.click(within(stageNav).getByRole('link', { name: /자료 확인/ }))
    expect(await screen.findByRole('heading', { name: `분석 지표 ${expectedAnalysis}개` })).toBeInTheDocument()
    if (custom) expect(screen.getByText(/중복 제외: 공극률\(용적밀도와 r = /)).toBeInTheDocument()
    else expect(screen.getByText(/물리성·생물성 지표가 없어 SHI는 화학성만 반영/)).toBeInTheDocument()

    const stages: [string, string][] = [
      ['분포·전처리', '1 분포·전처리'],
      ['대표지표 선발', '2 대표지표 선발'],
      ['점수화', '3 점수화'],
      ['가중·통합', '4 가중·통합'],
      ['검증·저장', '5 검증·저장'],
      ['건강성 평가', '6 건강성 평가'],
      ['내 포장 진단', '내 포장 진단'],
    ]
    for (const [link, heading] of stages) {
      fireEvent.click(within(stageNav).getByRole('link', { name: new RegExp(link) }))
      expect(await screen.findByRole('heading', { name: heading, level: 1 })).toBeInTheDocument()
      const alert = screen.queryByRole('alert')
      expect(alert ? `${heading}: ${alert.textContent}` : null).toBeNull()
    }
    fireEvent.click(within(stageNav).getByRole('link', { name: /가중·통합/ }))
    expect(await screen.findByText(new RegExp(`선택한 ${expectedAnalysis}개 지표 모두 이 자료의 관측 분포 기준`))).toBeInTheDocument()
    spy.mockRestore()
    expect(errors).toEqual([])
  }, 30_000)

  it('파일을 끌어다 놓으면 열려 있지 않은 업로드 칸이 열리고 바로 확인하며, 여러 파일은 하나만 놓으라고 알린다', async () => {
    mockWorkspaceApi()
    window.history.replaceState({}, '', '/new')
    render(<App />)

    const card = await screen.findByRole('button', { name: /파일 올리기/ })
    const headers = ['토지이용', '권역', ...INDICATOR_CATALOGS.upland.map((indicator) => indicator.displayName)]
    const rows = Array.from({ length: 32 }, (_, row) => ['밭', row % 2 === 0 ? '충청' : '호남', ...INDICATOR_CATALOGS.upland.map((_, column) => String(variedValue(row, column)))])
    const file = new File([[headers, ...rows].map((row) => row.join(',')).join('\n')], '끌어놓기.csv', { type: 'text/csv' })
    const transfer = (files: File[]) => ({ dataTransfer: { types: ['Files'], files, dropEffect: 'none' } })

    // 카드에 끌고 오면 놓을 곳 표시, 놓으면 업로드 칸이 열리고 파일을 확인한다
    fireEvent.dragOver(card, transfer([file]))
    expect(card).toHaveClass('is-dragging')
    fireEvent.drop(card, transfer([file]))
    expect(await screen.findByText('분석 가능한 파일입니다')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: '데이터 이름' })).toHaveValue('끌어놓기')

    // 패널에 두 개를 놓으면 하나만 놓으라고 알린다(앞 결과는 지우지 않음)
    const panel = screen.getByRole('region', { name: '엑셀/CSV 확인' })
    fireEvent.drop(panel, transfer([file, file]))
    expect(await screen.findByRole('alert')).toHaveTextContent('하나만')

    // 글자를 끌어 놓는 것은 무시한다
    fireEvent.drop(panel, { dataTransfer: { types: ['text/plain'], files: [], dropEffect: 'none' } })
    expect(screen.getByRole('alert')).toHaveTextContent('하나만')
  })

  it('숫자가 아닌 칸은 몇 행 어느 지표인지 업로드 칸에 보인다', async () => {
    mockWorkspaceApi()
    window.history.replaceState({}, '', '/new')
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: /파일 올리기/ }))
    const headers = ['토지이용', '권역', ...INDICATOR_CATALOGS.upland.map((indicator) => indicator.displayName)]
    const rows = Array.from({ length: 32 }, (_, row) => ['밭', '충청', ...INDICATOR_CATALOGS.upland.map((_, column) => String(variedValue(row, column)))])
    rows[4][2] = '<0.01'
    fireEvent.change(screen.getByLabelText('파일 선택'), { target: { files: [new File([[headers, ...rows].map((row) => row.join(',')).join('\n')], '검출한계.csv', { type: 'text/csv' })] } })
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('검출한계')
    expect(within(alert).getByRole('list', { name: '확인할 곳' })).toHaveTextContent(`6행 ${INDICATOR_CATALOGS.upland[0].displayName}`)
    // 위치만 보이고 파일 칸 값은 목록에 옮기지 않는다
    expect(within(alert).getByRole('list', { name: '확인할 곳' })).not.toHaveTextContent('<0.01')
  })

  it('scopes a manual land-use choice to one file and never offers it for explicit land-use errors', async () => {
    mockWorkspaceApi()
    window.history.replaceState({}, '', '/new')
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: /파일 올리기/ }))
    const input = screen.getByLabelText('파일 선택')
    const headers = ['권역', ...INDICATOR_CATALOGS.upland.map((indicator) => indicator.displayName)]
    const rows = Array.from({ length: 32 }, (_, row) => [
      row % 2 === 0 ? '충청' : '호남',
      ...INDICATOR_CATALOGS.upland.map((_, column) => String(variedValue(row, column))),
    ])
    const noLandUseCsv = [headers, ...rows].map((row) => row.join(',')).join('\n')

    fireEvent.change(input, { target: { files: [new File([noLandUseCsv], '첫파일.csv', { type: 'text/csv' })] } })
    const firstChoice = await screen.findByRole('group', { name: '이 파일의 토지이용' })
    fireEvent.click(within(firstChoice).getByRole('button', { name: '밭 자료' }))
    expect(await screen.findByText('분석 가능한 파일입니다')).toBeInTheDocument()

    fireEvent.change(input, { target: { files: [new File([noLandUseCsv], '둘째파일.csv', { type: 'text/csv' })] } })
    const secondChoice = await screen.findByRole('group', { name: '이 파일의 토지이용' })
    expect(within(secondChoice).getByRole('button', { name: '밭 자료' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByText('분석 가능한 파일입니다')).not.toBeInTheDocument()

    const mixedHeaders = ['토지이용', ...headers]
    const mixedRows = rows.map((row, index) => [index === 0 ? '논' : '밭', ...row])
    const mixedCsv = [mixedHeaders, ...mixedRows].map((row) => row.join(',')).join('\n')
    fireEvent.change(input, { target: { files: [new File([mixedCsv], '혼합파일.csv', { type: 'text/csv' })] } })
    expect(await screen.findByRole('alert')).toHaveTextContent(/논과 밭이 섞인/)
    expect(screen.queryByRole('group', { name: '이 파일의 토지이용' })).not.toBeInTheDocument()

    const unknownHeaders = ['토지이용', ...headers]
    const unknownRows = rows.map((row) => ['과수원', ...row])
    const unknownCsv = [unknownHeaders, ...unknownRows].map((row) => row.join(',')).join('\n')
    fireEvent.change(input, { target: { files: [new File([unknownCsv], '미지파일.csv', { type: 'text/csv' })] } })
    expect(await screen.findByRole('alert')).toHaveTextContent(/확인할 수 없는 값/)
    expect(screen.queryByText(/찾지 못한 필수 지표/)).not.toBeInTheDocument()
    expect(screen.queryByText('과수원')).not.toBeInTheDocument()

    const oversized = new File([new Uint8Array(2 * 1024 * 1024 + 1)], '큰파일.csv', { type: 'text/csv' })
    fireEvent.change(input, { target: { files: [oversized] } })
    expect(await screen.findByRole('alert')).toHaveTextContent(/2MB 이하/)
    expect(screen.queryByText(/찾지 못한 필수 지표/)).not.toBeInTheDocument()
    expect(screen.queryByText('과수원')).not.toBeInTheDocument()
  })
})
