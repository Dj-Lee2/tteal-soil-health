import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import observedPublicSnapshot from '../../public/observed-snapshot-public-v0.1.json'
import shiFieldsArtifact from '../../public/shi-fields-v0.1.json'
import distFieldsArtifact from '../../public/distribution-fields-v0.1.json'

const runtime = { status: 'ok', mode: 'public_demo', observed_research_enabled: false, observed_evaluation_enabled: false, qa_enabled: false }

function jsonResponse(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))
}

function mockApi() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
    const url = String(input)
    if (url.endsWith('/health/live')) return jsonResponse(runtime)
    if (url.endsWith('/observed-snapshot-public-v0.1.json')) return jsonResponse(observedPublicSnapshot)
    if (url.endsWith('/shi-fields-v0.1.json')) return jsonResponse(shiFieldsArtifact)
    if (url.endsWith('/distribution-fields-v0.1.json')) return jsonResponse(distFieldsArtifact)
    return jsonResponse({ detail: 'not found' }, 404)
  })
}

afterEach(() => {
  cleanup()
  window.history.replaceState({}, '', '/')
  window.localStorage.clear()
  vi.restoreAllMocks()
})

const stageLink = (name: RegExp) => within(screen.getByRole('navigation', { name: '프로젝트 단계' })).getByRole('link', { name })

describe('평가체계 고르는 자리(개요)와 내장 체계의 단계 화면 잠금', () => {
  it('3 점수화에는 평가체계 선택이 없고, 현행 방식에서는 적용 평가체계 표시도 없다', async () => {
    mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/scoring')
    render(<App />)
    expect(await screen.findByRole('heading', { name: '3 점수화', level: 1 })).toBeInTheDocument()
    await screen.findByRole('group', { name: '점수 함수' })
    expect(screen.queryByRole('region', { name: '평가체계 선택' })).not.toBeInTheDocument()
    expect(screen.queryByRole('status', { name: '적용 평가체계' })).not.toBeInTheDocument()
  }, 30_000)

  it('개요에서 내장 체계를 고르면 3·4단계와 노드 흐름이 그 체계로 고정되고 조작이 사라진다', async () => {
    mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/overview')
    render(<App />)
    const picker = await screen.findByRole('region', { name: '평가체계 선택' })
    expect(within(picker).getByRole('button', { name: '현행 방식' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(picker).getByRole('button', { name: 'v1 + EC·BD 절대기준 · 2025-07 기준' }))
    expect(within(picker).getByRole('button', { name: 'v1 + EC·BD 절대기준 · 2025-07 기준' })).toHaveAttribute('aria-pressed', 'true')
    // 절대기준도 작업 저장이 된다(저장 실패 알림 없음)
    await waitFor(() => expect(window.localStorage.getItem('soil.working.observed-upland.v3') ?? JSON.stringify(Object.entries(window.localStorage))).toContain('nias-absolute'))
    expect(screen.queryByText(/작업 자동 저장에 실패/)).not.toBeInTheDocument()

    fireEvent.click(stageLink(/가중·통합/))
    expect(await screen.findByRole('heading', { name: '4 가중·통합', level: 1 })).toBeInTheDocument()
    expect(within(screen.getByRole('status', { name: '적용 평가체계' })).getByText(/v1 \+ EC·BD 절대기준/)).toBeInTheDocument()
    expect(await screen.findByText('59.3')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: '가중치' })).not.toBeInTheDocument()

    fireEvent.click(stageLink(/점수화/))
    expect(await screen.findByRole('heading', { name: '3 점수화', level: 1 })).toBeInTheDocument()
    expect(screen.getByRole('status', { name: '적용 평가체계' })).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: '점수 함수' })).not.toBeInTheDocument()

    fireEvent.click(within(screen.getByRole('navigation', { name: '프로젝트 단계' })).getByRole('link', { name: /노드 흐름/ }))
    expect(await screen.findByRole('heading', { name: '노드 흐름', level: 1 })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('region', { name: '4 가중·통합' }).textContent).toContain('SHI 59.3'), { timeout: 10_000 })
    expect(screen.getByRole('region', { name: '2 대표지표 선발' }).textContent).toContain('내장 평가체계 고정 지표')
    expect(screen.getByRole('region', { name: '3 점수화' }).textContent).toContain('그림 1 계단 8 · EC·BD 문헌 선형')
    expect(screen.getByRole('region', { name: '3 점수화' }).textContent).not.toContain('관측 기준')
    expect(screen.queryByRole('combobox', { name: '대표지표 방법' })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: '가중치' })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: '점수 함수' })).not.toBeInTheDocument()

    // 현행 방식으로 돌아오면 조작이 다시 나온다
    fireEvent.click(screen.getByRole('link', { name: '평가체계 바꾸기' }))
    const again = await screen.findByRole('region', { name: '평가체계 선택' })
    fireEvent.click(within(again).getByRole('button', { name: '현행 방식' }))
    fireEvent.click(stageLink(/가중·통합/))
    expect(await screen.findByRole('group', { name: '가중치' })).toBeInTheDocument()
    expect(await screen.findByText('53.8')).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: '적용 평가체계' })).not.toBeInTheDocument()
  }, 60_000)
})
