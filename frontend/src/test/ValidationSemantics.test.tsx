import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FrameworkCompare } from '../observed/FrameworkCompare'
import { WorkingValidationPage } from '../pages/WorkingValidationPage'
import { computeShi, type ShiSettings } from '../observed/shi-recompute'
import { rSquared, tdsReference } from '../observed/shi-frameworks'
import { alternativeCases, semanticsData as data, semanticsSettings } from './fixtures/tds-semantics'

const context = vi.hoisted(() => ({ value: {} }))
vi.mock('../context/WorkingFrameworkContext', () => ({ useWorkingFramework: () => context.value }))
vi.mock('../observed/MethodReference', () => ({ MethodReferenceLink: () => null }))
// 이 시험은 R² 표기만 본다. 신뢰구간 재표집 단위는 묶음 정보가 없는 자료(포장 단위)로 둔다.
const dataset = vi.hoisted(() => ({ loadDistribution: () => Promise.reject(new Error('no distribution')) }))
vi.mock('../workspace/ProjectDatasetContext', () => ({ useProjectDataset: () => dataset }))
afterEach(() => vi.restoreAllMocks())

function renderValidation(settings: ShiSettings) {
  context.value = {
    resources: { status: 'success' }, data, settings, result: computeShi(data, settings),
    frameworks: [], reload: vi.fn(), saveFramework: vi.fn(), deleteFramework: vi.fn(),
    renameFramework: vi.fn(), loadFramework: vi.fn(),
  }
  return render(<MemoryRouter><WorkingValidationPage /></MemoryRouter>)
}
function metric() {
  return screen.getByText('R² vs TDS', { selector: '.validation-metric__label' }).parentElement!
}
function renderCompare(current = semanticsSettings()) {
  const reduced = { ...semanticsSettings(), included: [true, true, false] }
  const frames = [
    { id: 'base', name: '기본 저장', settings: semanticsSettings() },
    { id: 'reduced', name: '축약 저장', settings: reduced },
    { id: 'alternative', name: '비선형 저장', settings: { ...semanticsSettings(), curve: 'nonlinear' as const } },
  ]
  render(<FrameworkCompare data={data} current={current} frameworks={frames} onLoad={vi.fn()} onDelete={vi.fn()} onRename={vi.fn()} />)
  screen.getAllByRole('button', { name: /비교에 추가/ }).forEach((button) => fireEvent.click(button))
  return frames
}
function r2Cells() {
  return within(screen.getByRole('rowheader', { name: /5 R² vs TDS/ }).parentElement!).getAllByRole('cell')
}

describe('저장본 이름과 작업 설정 복구', () => {
  it('빈 이름은 저장하지 않고 이전 이름으로 되돌리며 비교 단추는 체계 이름을 밝힌다', () => {
    const onRename = vi.fn()
    const frames = [{ id: 'base', name: '기본 저장', settings: semanticsSettings() }]
    render(<FrameworkCompare data={data} current={semanticsSettings()} frameworks={frames} onLoad={vi.fn()} onDelete={vi.fn()} onRename={onRename} />)
    expect(screen.getByRole('button', { name: '기본 저장 비교에 추가' })).toBeInTheDocument()
    fireEvent.change(screen.getByRole('textbox', { name: '평가체계 이름' }), { target: { value: ' ' } })
    fireEvent.blur(screen.getByRole('textbox', { name: '평가체계 이름' }))
    expect(screen.getByRole('textbox', { name: '평가체계 이름' })).toHaveValue('기본 저장')
    expect(onRename).not.toHaveBeenCalled()
  })
  it('불러온 설정을 되돌리는 동작을 제공한다', () => {
    const onLoad = vi.fn()
    const onUndoLoad = vi.fn()
    const frames = [{ id: 'base', name: '기본 저장', settings: semanticsSettings() }]
    render(<FrameworkCompare data={data} current={semanticsSettings()} frameworks={frames} onLoad={onLoad} onUndoLoad={onUndoLoad} onDelete={vi.fn()} onRename={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '기본 저장 불러오기' }))
    expect(screen.getByRole('status')).toHaveTextContent('기본 저장')
    fireEvent.click(screen.getByRole('button', { name: '되돌리기' }))
    expect(onUndoLoad).toHaveBeenCalledOnce()
  })
})

describe('저장한 평가체계 삭제', () => {
  it('확인 창에서 취소하면 지우지 않고, 확인하면 지운다', async () => {
    const onDelete = vi.fn()
    const frames = [{ id: 'base', name: '기본 저장', settings: semanticsSettings() }]
    render(<FrameworkCompare data={data} current={semanticsSettings()} frameworks={frames} onLoad={vi.fn()} onDelete={onDelete} onRename={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '기본 저장 삭제' }))
    const first = await screen.findByRole('dialog', { name: '“기본 저장” 평가체계를 삭제할까요?' })
    expect(first).toHaveTextContent('삭제하면 되돌릴 수 없습니다.')
    fireEvent.click(within(first).getByRole('button', { name: '취소' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(onDelete).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '기본 저장 삭제' }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '삭제' }))
    await waitFor(() => expect(onDelete).toHaveBeenCalledWith('base'))
  })
})

describe('SCI-06/UI-06 validation R² semantics', () => {
  it('labels the actual default TDS as identity', () => {
    renderValidation(semanticsSettings())
    expect(metric()).toHaveTextContent('해당 없음')
    expect(metric()).toHaveTextContent('점수·가중·통합 설정이 기본 TDS와 같아')
  })

  it.each(alternativeCases)('shows the numeric all-indicator R² for %s', (_, change) => {
    const settings = change(semanticsSettings())
    renderValidation(settings)
    const expected = rSquared(computeShi(data, settings).indices, tdsReference(data).indices)
    expect(Number.isFinite(expected)).toBe(true)
    expect(metric().querySelector('strong')).toHaveTextContent(expected.toFixed(3))
    expect(metric()).not.toHaveTextContent('해당 없음')
    expect(metric()).toHaveTextContent('전체지표 대안 설정')
    expect(metric()).toHaveTextContent('피어슨 상관의 제곱')
  })

  it('retains reduced numeric R² and correctly describes a reduced setting', () => {
    renderValidation({ ...semanticsSettings(), included: [true, true, false] })
    expect(metric()).toHaveTextContent('축약 지표 2/3개')
    expect(metric()).not.toHaveTextContent('해당 없음')
  })

  it('unifies current/saved comparison and excludes identity from best-R² selection', () => {
    const frames = renderCompare()
    const cells = r2Cells()
    expect(cells.map((cell) => cell.textContent)).toEqual([
      '해당 없음', '해당 없음',
      ...frames.slice(1).map((frame) => rSquared(computeShi(data, frame.settings).indices, tdsReference(data).indices).toFixed(3)),
    ])
    expect(cells[0]).not.toHaveClass('fw-best')
    expect(cells[1]).not.toHaveClass('fw-best')
    expect(cells.slice(2).filter((cell) => cell.classList.contains('fw-best'))).toHaveLength(1)
    expect(screen.queryByText(/둘 다.*높을수록/)).not.toBeInTheDocument()
  })

  it('gives the saved comparison a named, keyboard-focusable scroll region', () => {
    renderCompare()
    const region = screen.getByRole('region', { name: '평가체계 비교표' })
    expect(region).toHaveAttribute('tabindex', '0')
    expect(region).toHaveClass('fw-matrix-scroll')
    region.focus()
    expect(region).toHaveFocus()
  })

  it.each(['CSV', 'JSON'])('exports the displayed R² states and interpretation in %s', (format) => {
    renderCompare()
    let captured: Blob | undefined
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => { captured = blob as Blob; return 'blob:test' })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    fireEvent.click(screen.getByRole('button', { name: format }))
    expect(captured).toBeDefined()
    return captured!.text().then((text) => {
      expect(text).toContain('해당 없음')
      expect(text).toContain('5 R² 해석')
      expect(text).toContain('전체지표 대안 설정')
      const values = r2Cells().map((cell) => cell.textContent!)
      if (format === 'CSV') expect(text).toContain(['5 R² vs TDS', ...values].join(','))
      else expect(JSON.parse(text).rows.find((row: { stage: string }) => row.stage === '5 R² vs TDS').values).toEqual(values)
    })
  })
})
