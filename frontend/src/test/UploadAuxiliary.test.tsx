import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import observedPublicSnapshot from '../../public/observed-snapshot-public-v0.1.json'
import shiFieldsArtifact from '../../public/shi-fields-v0.1.json'
import paddyShiFieldsArtifact from '../../public/shi-fields-paddy-v0.1.json'
import { clearAllLocalAuxiliary, getLocalAuxiliary } from '../workspace/auxiliary'
import { WORKSPACE_STORAGE_KEY } from '../workspace/store'

function jsonResponse(body: unknown, status = 200) { return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })) }
function mockWorkspaceApi() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
    const url = String(input)
    if (url.endsWith('/health/live')) return jsonResponse({ status: 'ok', mode: 'public_demo', observed_research_enabled: false, observed_evaluation_enabled: false, qa_enabled: false })
    if (url.endsWith('/observed-snapshot-public-v0.1.json')) return jsonResponse(observedPublicSnapshot)
    if (url.endsWith('/shi-fields-v0.1.json')) return jsonResponse(shiFieldsArtifact)
    if (url.endsWith('/shi-fields-paddy-v0.1.json')) return jsonResponse(paddyShiFieldsArtifact)
    return jsonResponse({ detail: 'not found' }, 404)
  })
}
afterEach(() => { window.history.replaceState({}, '', '/'); window.localStorage.clear(); clearAllLocalAuxiliary(); vi.restoreAllMocks() })
const val = (row: number, column: number) => String(((row + 1) * (column + 3) * 7919 + column * 104729) % 997 / 120 + column / 10 + 0.25)

describe('업로드 자동 보조 열', () => {
  it('확인·해제만 한 줄로 제공하며 보조 값은 저장·SHI·서버에 포함되지 않는다', async () => {
    const fetchSpy = mockWorkspaceApi()
    window.history.replaceState({}, '', '/new')
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: /파일 올리기/ }))
    const headers = ['토지이용', 'pH', '유기물', 'EC', '작물', '수량', '생산량 단위', '최초 인증연도', '수확연도', '피복', '지렁이수']
    const rows = Array.from({ length: 12 }, (_, row) => ['밭', val(row, 0), val(row, 1), val(row, 2), row % 2 ? '보조배추' : '보조고추', row === 3 ? '많음' : String(300 + row), row % 2 ? 'kg/ha' : 'kg/10a', String(2010 + row), String(2020 + row % 3), row % 2 ? '있음' : '없음', val(row, 5)])
    if (rows[5]) rows[5][2] = ''
    fireEvent.change(screen.getByLabelText('파일 선택'), { target: { files: [new File([[headers, ...rows].map((r) => r.join(',')).join('\n')], '보조열.csv', { type: 'text/csv' })] } })
    expect(await screen.findByText('분석 가능한 파일입니다')).toBeInTheDocument()
    const group = screen.getByRole('group', { name: '자동 인식된 보조 열' })
    expect(within(group).queryByRole('combobox')).not.toBeInTheDocument()
    expect(within(group).getByRole('button', { name: /작물·품목 보조 열 해제/ })).toBeInTheDocument()
    expect(within(group).getByRole('button', { name: /생산량 단위 보조 열 해제/ })).toBeInTheDocument()
    expect(within(group).getByRole('button', { name: /피복 보조 열 해제/ })).toBeInTheDocument()
    const custom = screen.getByRole('group', { name: /지표로 추가할 수 있는 숫자 열/ })
    expect(within(custom).queryByRole('checkbox', { name: '수량' })).not.toBeInTheDocument()
    expect(within(custom).getByRole('checkbox', { name: '지렁이수' })).toBeInTheDocument()
    fireEvent.click(within(group).getByRole('button', { name: /피복 보조 열 해제/ }))
    expect(within(screen.getByRole('group', { name: '자동 인식된 보조 열' })).getByRole('button', { name: /자동 인식 복원/ })).toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('group', { name: '자동 인식된 보조 열' })).getByRole('button', { name: /자동 인식 복원/ }))
    expect(within(screen.getByRole('group', { name: '자동 인식된 보조 열' })).getByRole('button', { name: /피복 보조 열 해제/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox', { name: /한 행이 한 개의 독립 포장시료/ }))
    fireEvent.click(screen.getByRole('button', { name: /저장하고 분석 시작/ }))
    expect(await screen.findByRole('heading', { name: '개요', level: 1 })).toBeInTheDocument()
    const saved = window.localStorage.getItem(WORKSPACE_STORAGE_KEY) ?? ''
    expect(saved).not.toContain('보조배추')
    expect(saved).not.toContain('auxiliary')
    const dataset = (JSON.parse(saved) as { localDatasets: { id: string; completeRows: number; indicatorKeys: string[] }[] }).localDatasets[0]
    expect(dataset.indicatorKeys).toEqual(['ph', 'organic_matter', 'ec'])
    const entry = getLocalAuxiliary(dataset.id)
    expect(entry?.rowCount).toBe(dataset.completeRows)
    expect(entry?.rowCount).toBe(11)
    expect(entry?.crop?.values.slice(0, 6)).toEqual(['보조고추', '보조배추', '보조고추', '보조배추', '보조고추', '보조고추'])
    expect(entry?.yield?.values.slice(0, 5)).toEqual([300, 30.1, 302, null, 304])
    expect(entry?.management.cover?.values[0]).toBe('없음')
    expect(entry?.harvestYear?.values[0]).toBe(2020)
    for (const [input, init] of fetchSpy.mock.calls) expect(`${String(input)} ${String(init?.body ?? '')}`).not.toContain('보조')
  }, 30_000)
})
