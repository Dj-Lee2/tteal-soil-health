import { afterEach, describe, expect, it, vi } from 'vitest'
import { computeMdsStability } from '../api/client'

const options = { corr: 'pearson', retention: 'kaiser', manualComponents: 1, selection: 'andrews', loadingThreshold: 0.5, redundancyR: 0.9 }
const response = () => new Response(JSON.stringify({ stability: { iterations: 1, completed: 1, cluster_count: 1, largest_cluster: 1, selection_frequency: [1], selection_ci_low: [0], selection_ci_high: [1], jaccard_median: 1, jaccard_p05: 1, retained_median: 1, warnings: [] } }), { headers: { 'content-type': 'application/json' } })
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })
describe('서버 선발 안정성', () => {
  it('취소된 서버 계산이 끝나기 전에는 새 설정을 전송하지 않고 가장 최신 설정만 전송한다', async () => {
    let finish!: (value: Response) => void
    const fetcher = vi.fn().mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve })).mockImplementation(() => Promise.resolve(response()))
    vi.stubGlobal('fetch', fetcher)
    const old = new AbortController()
    const middle = new AbortController()
    const first = computeMdsStability([[1]], [0], options, old.signal)
    await Promise.resolve()
    old.abort()
    const second = computeMdsStability([[1]], [0], options, middle.signal)
    middle.abort()
    const third = computeMdsStability([[1]], [0], options)
    expect(fetcher).toHaveBeenCalledTimes(1)
    finish(response())
    await expect(first).rejects.toMatchObject({ name: 'AbortError' })
    await expect(second).rejects.toMatchObject({ name: 'AbortError' })
    await expect(third).resolves.toMatchObject({ selectionFrequency: [1] })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('503의 Retry-After가 지나면 다시 시도한다', async () => {
    vi.useFakeTimers()
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ detail: '다른 계산이 진행 중입니다' }), { status: 503, headers: { 'content-type': 'application/json', 'Retry-After': '2' } })).mockResolvedValue(response())
    vi.stubGlobal('fetch', fetcher)
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    const result = computeMdsStability([[1]], [0], options)
    await vi.advanceTimersByTimeAsync(2499)
    expect(fetcher).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await expect(result).resolves.toMatchObject({ completed: 1 })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('반복된 503 이후에는 무한 대기하지 않고 오류를 반환한다', async () => {
    vi.useFakeTimers()
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const fetcher = vi.fn().mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ detail: '다른 계산이 진행 중입니다' }), { status: 503, headers: { 'content-type': 'application/json', 'Retry-After': '0' } })))
    vi.stubGlobal('fetch', fetcher)
    const result = computeMdsStability([[1]], [0], options)
    const rejection = expect(result).rejects.toMatchObject({ status: 503 })
    await vi.advanceTimersByTimeAsync(1000)
    await rejection
    expect(fetcher).toHaveBeenCalledTimes(13)
  })
})
