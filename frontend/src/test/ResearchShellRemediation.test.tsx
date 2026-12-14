import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import snapshot from '../../public/observed-snapshot-public-v0.1.json'
import shi from '../../public/shi-fields-v0.1.json'
import paddySnapshot from '../../public/observed-snapshot-paddy-v0.1.json'
import paddyShi from '../../public/shi-fields-paddy-v0.1.json'

function mockPublicApi(failure?: { snapshot?: boolean; shi?: boolean }) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input)
    const body = url.endsWith('/health/live')
      ? { status: 'ok', mode: 'public_demo', observed_research_enabled: false, observed_evaluation_enabled: false, qa_enabled: false }
      : url.endsWith('/observed-snapshot-public-v0.1.json') ? snapshot
        : url.endsWith('/observed-snapshot-paddy-v0.1.json') ? paddySnapshot
          : url.endsWith('/shi-fields-v0.1.json') ? shi
            : url.endsWith('/shi-fields-paddy-v0.1.json') ? paddyShi : null
    const failed = (failure?.snapshot && url.endsWith('/observed-snapshot-public-v0.1.json'))
      || (failure?.shi && /\/shi-fields(?:-paddy)?-v0\.1\.json$/.test(url))
    return new Response(JSON.stringify(failed ? { detail: 'fixture unavailable' } : body), {
      status: failed ? 503 : body === null ? 404 : 200,
      headers: { 'Content-Type': 'application/json' },
    })
  })
}

afterEach(() => {
  window.history.replaceState({}, '', '/')
  window.localStorage.clear()
  vi.restoreAllMocks()
})

describe('research shell audit regressions', () => {
  it('uses the same 계산 방법 label in navigation, H1, breadcrumb, and document title', async () => {
    mockPublicApi()
    window.history.replaceState({}, '', '/methodology')
    render(<App />)
    expect(await screen.findByRole('heading', { level: 1, name: '계산 방법' }, { timeout: 5000 })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/methods')
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByRole('link', { name: '계산 방법' })).toHaveAttribute('href', '/methods')
    const crumbs = screen.getByRole('navigation', { name: '현재 위치' })
    expect(within(crumbs).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['참고', '계산 방법'])
    await waitFor(() => expect(document.title).toBe('계산 방법 · 떼알'))
  })

  it('uses a legal dialog container and preserves Escape focus return for both drawers', async () => {
    mockPublicApi()
    window.history.replaceState({}, '', '/projects/observed-upland/regions')
    render(<App />)
    await screen.findByRole('heading', { level: 1, name: '권역 자료' }, { timeout: 5000 })
    for (const [openerName, dialogName] of [
      ['메뉴 열기', '모바일 메뉴'],
    ]) {
      const opener = screen.getByRole('button', { name: openerName })
      opener.focus()
      fireEvent.click(opener)
      const dialog = await screen.findByRole('dialog', { name: dialogName })
      expect(dialog.tagName).toBe('DIV')
      expect(dialog).toHaveAttribute('aria-modal', 'true')
      expect(dialog.contains(document.activeElement)).toBe(true)
      fireEvent.keyDown(window, { key: 'Escape' })
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      await waitFor(() => expect(document.activeElement).toBe(opener))
    }
  })

  it('resets the actual main scroll owner on stage navigation and focuses the new main', async () => {
    mockPublicApi()
    window.history.replaceState({}, '', '/projects/observed-upland/regions')
    render(<App />)
    await screen.findByRole('heading', { level: 1, name: '권역 자료' }, { timeout: 5000 })
    const main = screen.getByRole('main')
    main.scrollTop = 1200
    const nav = screen.getByRole('navigation', { name: '프로젝트 단계' })
    fireEvent.click(within(nav).getByRole('link', { name: /점수화/ }))
    await screen.findByRole('button', { name: '선형' }, { timeout: 5000 })
    await waitFor(() => expect(screen.getByRole('main').scrollTop).toBe(0))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('main')))
  }, 15000)

  it('keeps one project H1 on snapshot failure and after retry', async () => {
    const failure = { snapshot: true }
    mockPublicApi(failure)
    window.history.replaceState({}, '', '/projects/observed-upland/regions')
    render(<App />)
    await screen.findByRole('alert', {}, { timeout: 5000 })
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('권역 자료')
    failure.snapshot = false
    fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }))
    await screen.findByRole('region', { name: '권역 효과크기' }, { timeout: 5000 })
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('keeps one stage H1 on SHI failure and restores controls after retry', async () => {
    const failure = { shi: true }
    mockPublicApi(failure)
    window.history.replaceState({}, '', '/projects/observed-paddy/integration')
    render(<App />)
    await screen.findByRole('alert', {}, { timeout: 5000 })
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('4 가중·통합')
    failure.shi = false
    fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }))
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument(), { timeout: 5000 })
    await screen.findByRole('heading', { level: 1, name: '4 가중·통합' }, { timeout: 5000 })
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })
})
