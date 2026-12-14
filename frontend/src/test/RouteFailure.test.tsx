import { act, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Suspense, type ComponentType } from 'react'
import { RouteErrorBoundary, RouteErrorPanel, lazyRoute } from '../components/RouteErrorBoundary'

afterEach(() => vi.restoreAllMocks())

it('조각을 읽지 못하면 한 번 다시 시도하고 성공한 화면을 표시한다', async () => {
  const importer = vi.fn()
    .mockRejectedValueOnce(new Error('Failed to fetch dynamically imported module'))
    .mockResolvedValueOnce({ Page: () => <p>불러온 화면</p> })
  const Page = lazyRoute(importer, (module: { Page: ComponentType }) => module.Page)
  render(<Suspense fallback={<p>대기 중</p>}><Page /></Suspense>)
  expect(await screen.findByText('불러온 화면')).toBeInTheDocument()
  expect(importer).toHaveBeenCalledTimes(2)
})

it('두 번째 조각 요청도 실패하면 새로고침 안내를 보여 주고 자동 새로고침하지 않는다', async () => {
  const importer = vi.fn().mockRejectedValue(new Error('Failed to fetch dynamically imported module'))
  const reload = vi.fn()
  const Page = lazyRoute(importer, (module: { Page: ComponentType }) => module.Page)
  render(<RouteErrorBoundary fallback={(error) => <RouteErrorPanel error={error} onReload={reload} />}>
    <Suspense fallback={<p>대기 중</p>}><Page /></Suspense>
  </RouteErrorBoundary>)
  expect(await screen.findByText('사이트가 새 판으로 바뀌어 화면을 다시 불러와야 합니다.')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '새로고침' })).toBeInTheDocument()
  expect(reload).not.toHaveBeenCalled()
  expect(importer).toHaveBeenCalledTimes(2)
})

it('조각의 CSS를 받지 못한 경우도 새 판 안내로 본다', async () => {
  const importer = vi.fn().mockRejectedValue(new Error('Unable to preload CSS for /assets/DiagnosisPage-abc123.css'))
  const Page = lazyRoute(importer, (module: { Page: ComponentType }) => module.Page)
  render(<RouteErrorBoundary fallback={(error) => <RouteErrorPanel error={error} onReload={vi.fn()} />}>
    <Suspense fallback={<p>대기 중</p>}><Page /></Suspense>
  </RouteErrorBoundary>)
  expect(await screen.findByText('사이트가 새 판으로 바뀌어 화면을 다시 불러와야 합니다.')).toBeInTheDocument()
  expect(importer).toHaveBeenCalledTimes(2)
})

it('화면 렌더 오류도 빈 화면 대신 안내한다', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const Broken = () => { throw new Error('render failed') }
  await act(async () => {
    render(<RouteErrorBoundary fallback={(error) => <RouteErrorPanel error={error} onReload={() => {}} />}><Broken /></RouteErrorBoundary>)
  })
  expect(screen.getByText('화면을 표시하지 못했습니다. 새로고침해 주세요.')).toBeInTheDocument()
})
