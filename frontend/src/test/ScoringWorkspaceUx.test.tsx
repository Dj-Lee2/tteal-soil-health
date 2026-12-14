import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { StageFlow, StageFlowFooter } from '../observed/stage-flow'
import shiFieldsArtifact from '../../public/shi-fields-v0.1.json'
import publicSnapshot from '../../public/observed-snapshot-public-v0.1.json'

afterEach(() => {
  vi.restoreAllMocks()
  window.localStorage.clear()
})

function publicScoringRuntime() {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input)
    const body = url.endsWith('/health/live')
      ? { status: 'ok', mode: 'public_demo', observed_research_enabled: false, observed_evaluation_enabled: false, qa_enabled: false }
      : url.endsWith('/shi-fields-v0.1.json') ? shiFieldsArtifact
        : url.endsWith('/observed-snapshot-public-v0.1.json') ? publicSnapshot : null
    return new Response(JSON.stringify(body), {
      status: body === null ? 404 : 200,
      headers: { 'Content-Type': 'application/json' },
    })
  })
  window.history.replaceState({}, '', '/projects/observed-upland/scoring')
}

function visibleScores() {
  return [...document.querySelectorAll('.shi-card__score')].map((node) => node.textContent)
}

function curveGeometry() {
  return [...document.querySelectorAll('.scoring-curve__line')].map((node) => node.getAttribute('points'))
}

describe('scoring: AICc 자동선발은 점수 함수 고르기 바로 아래 한 곳', () => {
  it('keeps the AICc comparison out of the way until asked, without hiding the current model or indicator curves', async () => {
    publicScoringRuntime()
    render(<App />)
    await screen.findByRole('heading', { name: '3 점수화' }, { timeout: 5000 })
    expect(document.querySelector('.scoring-auto-tools')).toBeNull()
    expect(screen.queryByText('함수 자동선발 (AICc)')).not.toBeInTheDocument()
    const config = screen.getByRole('region', { name: '점수 함수 설정' })
    expect(within(config).getByRole('button', { name: '함수 자동선발 실행' })).toBeVisible()
    expect(screen.queryByRole('region', { name: '함수 자동선발 결과' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '선형', pressed: true })).toBeInTheDocument()
    expect(document.querySelectorAll('.scoring-curve')).toHaveLength(shiFieldsArtifact.indicators.length)
  })

  it('previewing the AICc comparison does not change scoring settings or rendered numeric results', async () => {
    publicScoringRuntime()
    render(<App />)
    await screen.findByRole('heading', { name: '3 점수화' }, { timeout: 5000 })
    const scores = visibleScores()
    const curves = curveGeometry()
    fireEvent.click(screen.getByRole('button', { name: '함수 자동선발 실행' }))
    expect(await screen.findByRole('region', { name: '함수 자동선발 결과' }, { timeout: 15000 })).toBeInTheDocument()
    expect(screen.getByText(/비교만 합니다/)).toBeInTheDocument()
    expect(visibleScores()).toEqual(scores)
    expect(curveGeometry()).toEqual(curves)
    expect(screen.getByRole('button', { name: '선형', pressed: true })).toBeInTheDocument()
  }, 20000)

  it('selecting global AICc shows its results right under the choice', async () => {
    publicScoringRuntime()
    render(<App />)
    await screen.findByRole('heading', { name: '3 점수화' }, { timeout: 5000 })
    fireEvent.click(screen.getByRole('button', { name: 'AICc 자동' }))
    expect(await screen.findByRole('button', { name: 'AICc 자동', pressed: true }, { timeout: 15000 })).toBeInTheDocument()
    const config = screen.getByRole('region', { name: '점수 함수 설정' })
    expect(within(config).getByRole('columnheader', { name: '최적 함수' })).toBeInTheDocument()
    expect(within(config).getByRole('region', { name: '함수 자동선발 결과' })).toHaveAttribute('tabindex', '0')
    expect(screen.queryByText(/비교만 합니다/)).not.toBeInTheDocument()
  }, 20000)
})

describe('stage footer navigation', () => {
  it('지표 선택을 모두 해제하면 되돌리기 줄이 생기고, 누르면 직전 선택으로 돌아간다', async () => {
    publicScoringRuntime()
    render(<App />)
    const heading = await screen.findByRole('heading', { name: /지표 선택 · 점수 \(21\/21\)/ }, { timeout: 10000 })
    const section = heading.closest('section')!
    fireEvent.click(within(section).getByRole('button', { name: '해제' }))
    expect(await screen.findByRole('heading', { name: /지표 선택 · 점수 \(0\/21\)/ })).toBeInTheDocument()
    const bar = within(section).getByRole('status')
    expect(bar).toHaveTextContent('모두 해제했습니다')
    fireEvent.click(within(bar).getByRole('button', { name: '되돌리기' }))
    expect(await screen.findByRole('heading', { name: /지표 선택 · 점수 \(21\/21\)/ })).toBeInTheDocument()
    expect(within(section).queryByRole('button', { name: '되돌리기' })).not.toBeInTheDocument()
    // 이미 모두 고른 상태에서 '전체'는 바뀐 것이 없어 되돌리기 줄을 만들지 않는다
    fireEvent.click(within(section).getByRole('button', { name: '전체' }))
    expect(within(section).queryByRole('button', { name: '되돌리기' })).not.toBeInTheDocument()
  })

  it('has no in-page stage dropdown and links to the neighbouring stages only', () => {
    render(<MemoryRouter><StageFlow current={3} /><StageFlowFooter current={3} /></MemoryRouter>)
    expect(screen.queryByRole('navigation', { name: '평가체계 설계 단계' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /2 대표지표 선발/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /다음: 4 가중·통합/ })).toBeInTheDocument()
  })

  it('leads 5 검증·저장 to 6 건강성 평가, ends 6 with the 결과 link and starts 0 자료 확인 without a previous link', () => {
    const five = render(<MemoryRouter><StageFlowFooter current={5} /></MemoryRouter>)
    expect(screen.getByRole('link', { name: /다음: 6 건강성 평가/ })).toBeInTheDocument()
    five.unmount()
    const { unmount } = render(<MemoryRouter><StageFlowFooter current={6} /></MemoryRouter>)
    expect(screen.getByRole('link', { name: /5 검증·저장/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /결과: 내 포장 진단/ })).toBeInTheDocument()
    unmount()
    render(<MemoryRouter><StageFlowFooter current={0} /></MemoryRouter>)
    expect(screen.getAllByRole('link')).toHaveLength(1)
    expect(screen.getByRole('link', { name: /다음: 1 분포·전처리/ })).toBeInTheDocument()
  })
})
