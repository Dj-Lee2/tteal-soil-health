import { render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import observedPublicSnapshot from '../../public/observed-snapshot-public-v0.1.json'
import shiFieldsArtifact from '../../public/shi-fields-v0.1.json'
import distFieldsArtifact from '../../public/distribution-fields-v0.1.json'

// 병렬분석 임계값 캐시는 모듈 안에 있어 이 파일을 따로 둔다 — 처음 여는 화면이 '계산 중' 상태를 거치게.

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

afterEach(() => {
  window.history.replaceState({}, '', '/')
  window.localStorage.clear()
  vi.restoreAllMocks()
})

describe('방법 비교 — 병렬분석 기준을 구하는 동안', () => {
  it('결과(합의 지표 수·합의 기준·격자)를 그리지 않고, 다 구하면 실제 합의 결과를 보인다', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.endsWith('/health/live')) return jsonResponse(runtime)
      if (url.endsWith('/observed-snapshot-public-v0.1.json')) return jsonResponse(observedPublicSnapshot)
      if (url.endsWith('/distribution-fields-v0.1.json')) return jsonResponse(distFieldsArtifact)
      if (url.endsWith('/shi-fields-v0.1.json')) return jsonResponse(shiFieldsArtifact)
      return jsonResponse({ detail: 'not found' }, 404)
    })
    window.localStorage.setItem('soil.mds.method.upland.v1', 'consensus')
    window.history.replaceState({}, '', '/projects/observed-upland/indicators')
    render(<App />)

    expect(await screen.findByRole('heading', { name: '2 대표지표 선발' })).toBeInTheDocument()
    // 계산이 매우 빨리 끝나는 환경에서는 대기 문구가 첫 조회 전에 사라질 수 있다.
    if (screen.queryByText('병렬분석 기준을 계산하는 중입니다…')) {
      expect(screen.queryByRole('heading', { name: /합의 대표지표/ })).not.toBeInTheDocument()
      expect(screen.queryByRole('group', { name: '합의 기준' })).not.toBeInTheDocument()
      expect(screen.queryByRole('region', { name: '방법별 선발 격자' })).not.toBeInTheDocument()
    }

    const heading = await screen.findByRole('heading', { name: /합의 대표지표 · \d+개/ }, { timeout: 15_000 })
    expect(heading.textContent).not.toMatch(/· 21개/)
    // PCA-MDS·영역층화·상관 네트워크·NA 네 방법을 비교한다
    expect(within(screen.getByRole('group', { name: '합의 기준' })).getAllByRole('button')).toHaveLength(4)
    expect(within(screen.getByRole('region', { name: '방법별 선발 격자' })).getByRole('columnheader', { name: /^상관 네트워크 · \|r\|≥0\.40$/ })).toBeInTheDocument()
    expect(screen.queryByText('병렬분석 기준을 계산하는 중입니다…')).not.toBeInTheDocument()
    const overlap = screen.getByRole('region', { name: '방법 간 겹침 가로 스크롤' })
    expect(within(overlap).getByRole('table', { name: '방법 간 겹침(Jaccard)' })).toBeInTheDocument()
    expect(within(overlap).getAllByRole('row')).toHaveLength(11) // 제목 1행 + 방법 쌍 6행 + EO-MDS 비교 4행
    expect(screen.queryByText(/방법 간 겹침\(Jaccard\):/)).not.toBeInTheDocument()
  }, 30_000)
})
