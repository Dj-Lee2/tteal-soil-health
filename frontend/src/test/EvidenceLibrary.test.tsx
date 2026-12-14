import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import evidenceLibrary from '../../public/evidence-library-v0.1.json'
import observedPublicSnapshot from '../../public/observed-snapshot-public-v0.1.json'

function jsonResponse(body: unknown, ok = true, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), {
    status: ok ? status : (status >= 400 ? status : 500),
    headers: { 'Content-Type': 'application/json' },
  }))
}

function mockEvidenceApi() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
    const url = String(input)
    if (url.endsWith('/evidence-library-v0.1.json')) return jsonResponse(evidenceLibrary)
    if (url.endsWith('/health/live')) return jsonResponse(runtimeStatus(false))
    if (url.endsWith('/observed-snapshot-public-v0.1.json')) return jsonResponse(observedPublicSnapshot)
    return jsonResponse({ detail: 'not found' }, false, 404)
  })
}

function runtimeStatus(qaEnabled: boolean) {
  return {
    status: 'ok',
    mode: 'public_demo',
    observed_research_enabled: false,
    observed_evaluation_enabled: false,
    qa_enabled: qaEnabled,
  }
}

function mockEvidenceApiWithQa(qa: 'ok' | 'fail') {
  return vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
    const url = String(input)
    if (url.endsWith('/evidence-library-v0.1.json')) return jsonResponse(evidenceLibrary)
    if (url.endsWith('/health/live')) return jsonResponse(runtimeStatus(true))
    if (url.endsWith('/observed-snapshot-public-v0.1.json')) return jsonResponse(observedPublicSnapshot)
    if (url.endsWith('/api/v1/qa')) {
      return qa === 'fail'
        ? jsonResponse({ detail: '일시적 오류' }, false, 500)
        : jsonResponse({ answer: '근거 라이브러리 안에서만 답합니다.', model: 'test-model' })
    }
    return jsonResponse({ detail: 'not found' }, false, 404)
  })
}

afterEach(() => {
  window.history.replaceState({}, '', '/')
  vi.restoreAllMocks()
})

describe('public literature evidence library', () => {
  it('renders sources, verification status, and per-indicator scoring candidates from the static artifact', async () => {
    const fetchMock = mockEvidenceApi()
    window.history.replaceState({}, '', '/projects/observed-upland/evidence')
    render(<App />)

    expect(await screen.findByRole('heading', { name: '문헌 근거·Q&A', level: 1 })).toBeInTheDocument()

    // Verified international source is cited with its title.
    expect(
      await screen.findByText(/The Soil Management Assessment Framework/),
    ).toBeInTheDocument()
    // Every source carries a verification badge, matching the artifact's own tally.
    expect(screen.getAllByText('검증됨').length).toBe(evidenceLibrary.counts.sources_verified)
    expect(screen.queryAllByText('서지 확인 필요').length).toBe(evidenceLibrary.counts.sources_needs_check)

    // An indicator scoring candidate renders with its direction label (pH → 최적범위형).
    expect(screen.getByText('pH')).toBeInTheDocument()
    expect(screen.getAllByText('최적범위형').length).toBeGreaterThan(0)

    // 공극률 is included as a reported indicator but flagged as excluded from the MDS (BD-collinear).
    expect(screen.getByText('공극률')).toBeInTheDocument()
    expect(screen.getByText('MDS 제외·중복')).toBeInTheDocument()
    expect(screen.getByText('2.0–2.5 MPa(≈ 20.4–25.5 kg/cm²) 뿌리 생장 제한')).toBeInTheDocument()
    expect(screen.queryByText(/뿌리 생장 제한 kg\/cm²/)).not.toBeInTheDocument()
    expect(screen.getByText('인 순환 효소 — 산성 인산가수분해효소(acid phosphatase)')).toBeInTheDocument()

    // Each indicator card carries a verified-evidence strength meter (no new screen).
    expect(screen.getAllByText('근거').length).toBeGreaterThan(0)
    expect(screen.getAllByLabelText(/검증 근거 \d+건/).length).toBeGreaterThan(0)

    // The evidence page never calls the private research API.
    const urls = fetchMock.mock.calls.map(([input]) => String(input))
    expect(urls.some((url) => url.includes('/api/v1/research/'))).toBe(false)
    expect(urls.some((url) => url.endsWith('/evidence-library-v0.1.json'))).toBe(true)
  })

  it('never presents a confirmed SHI score or grade', async () => {
    mockEvidenceApi()
    window.history.replaceState({}, '', '/projects/observed-upland/evidence')
    render(<App />)

    await screen.findByRole('heading', { name: '문헌 근거·Q&A', level: 1 })
    expect(screen.queryByText(/토양건강 점수/)).not.toBeInTheDocument()
    expect(screen.queryByText(/등급 [ABCD]/)).not.toBeInTheDocument()
  })

  it('announces a successful literature answer inside a polite live region', async () => {
    mockEvidenceApiWithQa('ok')
    window.history.replaceState({}, '', '/projects/observed-upland/evidence')
    render(<App />)

    await screen.findByRole('heading', { name: '문헌 근거·Q&A', level: 1 })
    const input = await screen.findByLabelText('질문')
    fireEvent.change(input, { target: { value: 'pH 기준 근거가 뭐야?' } })
    fireEvent.click(screen.getByRole('button', { name: /질문/ }))

    const answer = await screen.findByText('근거 라이브러리 안에서만 답합니다.')
    const liveRegion = answer.closest('[role="status"]')
    expect(liveRegion).not.toBeNull()
    expect(liveRegion).toHaveAttribute('aria-live', 'polite')
  })

  it('announces a literature answer failure as an assertive alert', async () => {
    mockEvidenceApiWithQa('fail')
    window.history.replaceState({}, '', '/projects/observed-upland/evidence')
    render(<App />)

    await screen.findByRole('heading', { name: '문헌 근거·Q&A', level: 1 })
    const input = await screen.findByLabelText('질문')
    fireEvent.change(input, { target: { value: 'pH 기준 근거가 뭐야?' } })
    fireEvent.click(screen.getByRole('button', { name: /질문/ }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('답변을 불러오지 못했습니다')
  })
})
