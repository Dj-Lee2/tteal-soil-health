import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import distFieldsArtifact from '../../public/distribution-fields-v0.1.json'
import evidenceArtifact from '../../public/evidence-library-v0.1.json'
import observedPublicSnapshot from '../../public/observed-snapshot-public-v0.1.json'
import shiFieldsArtifact from '../../public/shi-fields-v0.1.json'

function jsonResponse(body: unknown, ok = true, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status: ok ? status : (status >= 400 ? status : 500), headers: { 'Content-Type': 'application/json' } }))
}

// public_demo: 관측 라우트는 공개 정적 집계로 뜬다. 진단은 shi-fields·evidence-library 정적 아티팩트만 읽는다.
function mockApi() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
    const url = String(input)
    if (url.endsWith('/health/live')) {
      return jsonResponse({ status: 'ok', mode: 'public_demo', observed_research_enabled: false, observed_evaluation_enabled: false, qa_enabled: false })
    }
    if (url.endsWith('/observed-snapshot-public-v0.1.json')) return jsonResponse(observedPublicSnapshot)
    if (url.endsWith('/shi-fields-v0.1.json')) return jsonResponse(shiFieldsArtifact)
    if (url.endsWith('/distribution-fields-v0.1.json')) return jsonResponse(distFieldsArtifact)
    if (url.endsWith('/evidence-library-v0.1.json')) return jsonResponse(evidenceArtifact)
    return jsonResponse({ detail: 'not found' }, false, 404)
  })
}

afterEach(() => {
  window.history.replaceState({}, '', '/')
  window.localStorage.clear()
  vi.restoreAllMocks()
})

describe('내 포장 진단 화면', () => {
  it('불가능 입력을 칸 아래 이유와 alert로 막고 붙여 넣기도 같은 검사를 거친다', async () => {
    mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/diagnosis')
    render(<App />)
    await screen.findByLabelText(/^내수성입단율.*입력/, {}, { timeout: 10000 })
    for (const [name, value, reason] of [
      ['내수성입단율', '500', '100%'], ['내수성입단율', '1e308', '안전 범위'],
      ['pH', '46023', '14'], ['용적밀도', '0', '0 초과'],
    ]) {
      const field = screen.getByLabelText(new RegExp(`^${name}.*입력`))
      fireEvent.change(field, { target: { value } })
      expect(within(field.closest('.diagnosis-field') as HTMLElement).getByRole('alert')).toHaveTextContent(reason)
      expect(field).toHaveAttribute('aria-invalid', 'true')
      fireEvent.click(screen.getByRole('button', { name: '입력값 계산' }))
      expect(screen.getByText(/계산하지 않았습니다/, { selector: '.diagnosis-blocked' })).toBeInTheDocument()
      expect(screen.queryByText('내 SHI')).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: '초기화' }))
    }
    const first = screen.getByLabelText(/^내수성입단율.*입력/)
    fireEvent.paste(first, { clipboardData: { getData: () => '500\t1.2' } })
    expect(within(first.closest('.diagnosis-field') as HTMLElement).getByRole('alert')).toHaveTextContent('100%')
    fireEvent.submit(first.closest('form')!)
    expect(screen.getByText(/계산하지 않았습니다/, { selector: '.diagnosis-blocked' })).toBeInTheDocument()
  })

  it('관측 범위 밖이지만 가능한 값은 계산하고 요약 점수 옆에 이름을 알린다', async () => {
    mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/diagnosis')
    render(<App />)
    const field = await screen.findByLabelText(/^EC.*입력/, {}, { timeout: 10000 })
    fireEvent.change(field, { target: { value: '20' } })
    fireEvent.click(screen.getByRole('button', { name: '입력값 계산' }))
    const summary = screen.getByRole('heading', { name: '내 포장 요약' }).closest('section')!
    expect(summary).toHaveTextContent('기준 자료 관측 범위 밖 입력 1개: EC')
    expect(summary).toHaveTextContent('내 SHI')
  })

  it('상대 점수의 문헌 적정범위 안에서는 관리 후보를 숨기고 높은 K는 초과 참고를 쓴다', async () => {
    mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/diagnosis')
    render(<App />)
    const ec = await screen.findByLabelText(/^EC.*입력/, {}, { timeout: 10000 })
    fireEvent.change(ec, { target: { value: '0.551' } })
    fireEvent.click(screen.getByRole('button', { name: '입력값 계산' }))
    // 단위는 문헌 근거 자료를 읽은 뒤에 붙는다(비동기) — 붙을 때까지 기다린다.
    const constraint = () => screen.getByText('EC', { selector: '.diagnosis-constraint__name' }).closest('.diagnosis-constraint')!
    await waitFor(() => expect(constraint()).toHaveTextContent('그림 1 구간 기준 낮은 쪽 · 문헌 적정범위(2 dS/m 이하) 안'))
    expect(constraint()).not.toHaveTextContent('염류·나트륨 원인 점검')
    fireEvent.change(ec, { target: { value: '' } })
    fireEvent.change(screen.getByLabelText(/^치환성 칼륨.*입력/), { target: { value: '6.73' } })
    fireEvent.click(screen.getByRole('button', { name: '입력값 계산' }))
    await waitFor(() => expect(screen.getByRole('region', { name: '지표별 계단 점수' })).toHaveTextContent('문헌 적정범위(0.5–0.8 cmol⁺/kg) 초과'))
    expect(screen.getByText(/취약 기준\(40점 이하\)에 드는 지표가 없습니다/)).toBeInTheDocument()
  })

  it('CASH v2의 41~55점 지표는 만점이라고 하지 않고 취약 없음으로 표시한다', async () => {
    mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/diagnosis')
    render(<App />)
    const ph = await screen.findByLabelText(/^pH.*입력/, {}, { timeout: 10000 })
    fireEvent.click(screen.getByRole('button', { name: /CASH식 토성 보정 연속/ }))
    fireEvent.change(ph, { target: { value: '5.45' } })
    fireEvent.click(screen.getByRole('button', { name: '입력값 계산' }))
    const list = screen.getByRole('region', { name: '지표별 연속 점수' })
    expect(list).toHaveTextContent(/pH · 5[0-5]\.\d점/)
    expect(screen.getByText('취약 기준(40점 미만)에 드는 지표가 없습니다.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '점수가 낮은 순(참고)' }).closest('section')).toHaveTextContent('pH')
  })

  it('영역별 입력 그리드를 렌더하고 값이 없으면 계산을 막는다', async () => {
    mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/diagnosis')
    render(<App />)

    await screen.findByRole('heading', { name: '내 포장 진단' }, { timeout: 10000 })
    expect(screen.getByRole('heading', { name: '물리성' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '화학성' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '생물성' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '입력값 계산' })).toBeDisabled()
  })

  it('입력→계산으로 SHI·제약요인·관리 후보를 서버 요청 없이 브라우저에서 계산한다', async () => {
    const fetchMock = mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/diagnosis')
    render(<App />)

    await screen.findByRole('heading', { name: '내 포장 진단' }, { timeout: 10000 })
    const omInput = await screen.findByLabelText(/유기물 .*입력/, {}, { timeout: 10000 })
    fireEvent.change(omInput, { target: { value: '1' } }) // 매우 낮은 유기물 → 제약요인

    const calc = screen.getByRole('button', { name: '입력값 계산' })
    expect(calc).toBeEnabled()
    const requestsBeforeCalc = fetchMock.mock.calls.length
    fireEvent.click(calc)

    expect(await screen.findByText('내 SHI', {}, { timeout: 10000 })).toBeInTheDocument()
    expect(screen.getByText('기준분포 백분위')).toBeInTheDocument()
    // 결과 그림: 게이지·기준분포 위치·영역별 레이더(같은 수치는 표로도 제공)
    expect(screen.getByRole('img', { name: /^내 SHI \d+\.\d, .+ 등급/ })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /^기준분포 \d+포장의 SHI 분포/ })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '영역별 점수' })).toBeInTheDocument()
    const domainTable = screen.getByRole('table')
    expect(within(domainTable).getByRole('rowheader', { name: '화학성' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '제약요인' })).toBeInTheDocument()
    // 유기물 제약요인 → 유기물 관리 후보 카드와 실제 근거 라벨
    expect(screen.getByRole('heading', { name: '유기물 공급·검정 이력 확인' })).toBeInTheDocument()
    expect(await screen.findByText(/Karlen 외/, {}, { timeout: 10000 })).toBeInTheDocument()

    // 계산은 순수 브라우저 연산이라 새 네트워크 요청을 만들지 않고, 어떤 /api 호출도 없다.
    expect(fetchMock.mock.calls.length).toBe(requestsBeforeCalc)
    const urls = fetchMock.mock.calls.map(([request]) => String(request))
    expect(urls.some((url) => url.includes('/api/'))).toBe(false)
  })

  it('엑셀에서 복사한 열 이름+값 두 줄을 붙여 넣으면 여러 칸이 채워지고 Enter로 계산한다', async () => {
    mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/diagnosis')
    render(<App />)

    await screen.findByRole('heading', { name: '내 포장 진단' }, { timeout: 10000 })
    const om = await screen.findByLabelText(/유기물 .*입력/, {}, { timeout: 10000 })
    fireEvent.paste(om, { clipboardData: { getData: () => '시료\tpH\t유기물(g/kg)\t메모\n밭1\t6.4\t24\t동쪽\n' } })
    expect(screen.getByRole('status')).toHaveTextContent('열 이름으로 찾아 2칸을 채웠습니다')
    expect(om).toHaveValue(24)
    expect(screen.getByLabelText(/^pH.*입력/)).toHaveValue(6.4)

    // 입력칸에서 Enter = 계산(폼 제출)
    fireEvent.submit(om.closest('form')!)
    expect(await screen.findByText('내 SHI', {}, { timeout: 10000 })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /인쇄·PDF/ })).toBeInTheDocument()

    // 한 칸 값은 보통 입력으로 둔다(붙여 넣기 처리 안 함)
    const ph = screen.getByLabelText(/^pH.*입력/)
    const single = fireEvent.paste(ph, { clipboardData: { getData: () => '7.1' } })
    expect(single).toBe(true)
  })

  it('양식 한 행은 앞 문자 칸을 빼고 화면 순서로 채우며 채운 지표·값을 확인할 수 있다', async () => {
    mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/diagnosis')
    render(<App />)
    const first = await screen.findByLabelText(/^내수성입단율.*입력/, {}, { timeout: 10000 })
    fireEvent.paste(first, { clipboardData: { getData: () => '밭\t전북\t19.57\t1.257\t3.1' } })
    expect(first).toHaveValue(19.57)
    expect(screen.getByLabelText(/^용적밀도.*입력/)).toHaveValue(1.257)
    fireEvent.click(screen.getByText('채운 지표·값 확인'))
    expect(screen.getByText('내수성입단율 = 19.57')).toBeInTheDocument()
    expect(screen.getByText('용적밀도 = 1.257')).toBeInTheDocument()
  })

  it('예시값의 저점수 지표에 원값 백분위를 보여 주고 구식 기준 범위는 쓰지 않는다', async () => {
    mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/diagnosis')
    render(<App />)
    await screen.findByLabelText(/^유기물.*입력/, {}, { timeout: 10000 })
    fireEvent.click(screen.getByRole('button', { name: '현행 방식으로 바꾸기' }))
    fireEvent.click(screen.getByRole('button', { name: '예시값 채우기' }))
    fireEvent.click(screen.getByRole('button', { name: '입력값 계산' }))
    const whc = screen.getAllByText('수분보유력').find((node) => node.closest('.diagnosis-constraint'))!.closest('.diagnosis-constraint')!
    expect(whc).toHaveTextContent(/기준 자료 백분위 50/)
    expect(whc).toHaveTextContent('점수')
    expect(whc).toHaveTextContent('기준 자료 대비 낮은 값')
    expect(whc).not.toHaveTextContent('압밀 완화')
    expect(screen.getAllByText('유기물').find((node) => node.closest('.diagnosis-field'))!.closest('.diagnosis-field')).toHaveTextContent('만점 20 이상')
  })

  it('선택 지표 10칸 붙여 넣기는 접힌 지표를 건너뛰고 평가체계 전환에도 값을 보존한다', async () => {
    mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/diagnosis')
    render(<App />)
    const first = await screen.findByLabelText(/^내수성입단율.*입력/, {}, { timeout: 10000 })
    fireEvent.paste(first, { clipboardData: { getData: () => '20\t1.2\t1.2\t6.8\t28\t0.9\t620\t12\t90\t30' } })
    expect(screen.getByRole('status')).toHaveTextContent('선택 지표 순서로 10칸')
    expect(screen.getByLabelText(/^경도.*입력/)).toHaveValue(null)
    expect(screen.getByLabelText(/^EC.*입력/)).toHaveValue(1.2)
    expect(screen.getByLabelText(/^pH.*입력/)).toHaveValue(6.8)
    expect(screen.getByLabelText(/^유기물.*입력/)).toHaveValue(28)
    fireEvent.click(screen.getByRole('button', { name: '입력값 계산' }))
    expect(screen.getByRole('img', { name: /^내 SHI 51\.4/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /v1 \+ EC·BD 절대기준/ }))
    expect(screen.getByLabelText(/^EC.*입력/)).toHaveValue(1.2)
    expect(screen.getByRole('img', { name: /^내 SHI 63\.9/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '초기화' }))
    fireEvent.paste(first, { clipboardData: { getData: () => '20\t1.2\t1.2\t6.8\t28\t0.9\t620\t12\t90\t30\t42\t43' } })
    expect(screen.getByRole('status')).toHaveTextContent('남은 값 2칸은 적용하지 않았습니다')
    expect(screen.getByLabelText(/^경도.*입력/)).toHaveValue(null)
  })

  it('절대기준은 토성 미상 용적밀도를 그림 1 계단으로 설명하고 연속 EC를 구분한다', async () => {
    mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/diagnosis')
    render(<App />)
    await screen.findByLabelText(/^용적밀도.*입력/, {}, { timeout: 10000 })
    fireEvent.click(screen.getByRole('button', { name: /v1 \+ EC·BD 절대기준/ }))
    expect(screen.getByText(/곡선 그림 1 계단·문헌 선형/)).toBeInTheDocument()
    expect(screen.getByRole('option', { name: '모름 (그림 1 고정 경계)' })).toBeInTheDocument()
    const bd = screen.getByLabelText(/^용적밀도.*입력/).closest('.diagnosis-field')!
    const ec = screen.getByLabelText(/^EC.*입력/).closest('.diagnosis-field')!
    expect(bd).toHaveTextContent('고정 계단 경계')
    expect(ec).toHaveTextContent('문헌 기준')
    fireEvent.change(screen.getByLabelText(/^용적밀도.*입력/), { target: { value: '1.2' } })
    fireEvent.change(screen.getByLabelText(/^EC.*입력/), { target: { value: '1.2' } })
    fireEvent.click(screen.getByRole('button', { name: '입력값 계산' }))
    const list = screen.getByRole('region', { name: '지표별 점수' })
    expect(list).toHaveTextContent('용적밀도 · 40점')
    expect(list).toHaveTextContent('EC · 100점 · 문헌 선형')
    const constraint = screen.getAllByText('용적밀도').find((node) => node.closest('.diagnosis-constraint'))!.closest('.diagnosis-constraint')!
    expect(constraint).toHaveTextContent('그림 1 고정 경계')
    expect(constraint).not.toHaveTextContent('설정 기준값 1.4–1.8')
  })

  it('절대기준은 토성을 알면 용적밀도를 NRCS 문헌 선형으로 표시한다', async () => {
    mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/diagnosis')
    render(<App />)
    await screen.findByLabelText(/^용적밀도.*입력/, {}, { timeout: 10000 })
    fireEvent.click(screen.getByRole('button', { name: /v1 \+ EC·BD 절대기준/ }))
    fireEvent.change(screen.getByRole('combobox', { name: '토성' }), { target: { value: 'loam' } })
    fireEvent.change(screen.getByLabelText(/^용적밀도.*입력/), { target: { value: '1.5' } })
    fireEvent.click(screen.getByRole('button', { name: '입력값 계산' }))
    expect(screen.getByRole('region', { name: '지표별 점수' })).toHaveTextContent('NRCS 토성별 문헌 선형')
    expect(screen.getByLabelText(/^용적밀도.*입력/).closest('.diagnosis-field')).toHaveTextContent('문헌 기준')
  })

  it('③에서 바꾼 점수 함수가 공유 컨텍스트를 통해 진단에 반영된다', async () => {
    mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/scoring')
    render(<App />)

    await screen.findByRole('heading', { name: '3 점수화' }, { timeout: 10000 })
    const curveGroup = screen.getByRole('group', { name: '점수 함수' })
    fireEvent.click(within(curveGroup).getByRole('button', { name: 'CND' }))

    const nav = screen.getByRole('navigation', { name: '프로젝트 단계' })
    fireEvent.click(within(nav).getByRole('link', { name: '내 포장 진단' }))

    await screen.findByRole('heading', { name: '내 포장 진단' }, { timeout: 10000 })
    fireEvent.click(screen.getByRole('button', { name: '현행 방식으로 바꾸기' }))
    expect(screen.getByText(/곡선 CND/)).toBeInTheDocument()
  })
})
