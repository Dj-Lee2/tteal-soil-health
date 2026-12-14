import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import payload from '../../public/shi-fields-v0.1.json'
import fixture from './fixtures/evaluation-upload.csv?raw'
import * as api from '../api/client'
import { EvaluatePage } from '../pages/EvaluatePage'

afterEach(() => vi.restoreAllMocks())

async function openWith(csv: string) {
  vi.spyOn(api, 'getPublicShiFields').mockResolvedValue(payload as never)
  const view = render(<MemoryRouter><EvaluatePage /></MemoryRouter>)
  fireEvent.click(screen.getByRole('button', { name: '내 파일' }))
  expect(screen.getByText('올린 파일은 이 브라우저 안에서만 계산하며 서버로 전송하지 않습니다.')).toBeInTheDocument()
  await waitFor(() => expect(screen.getByText(/CSV·xlsx 파일 선택/)).toBeInTheDocument())
  fireEvent.change(view.container.querySelector('.eval-file input')!, { target: { files: [new File([csv], '평가.csv', { type: 'text/csv' })] } })
  await screen.findByText(/평가한 포장/)
  return view
}

describe('평가 결과 화면의 측정값과 경고', () => {
  it('요약 아래 확인할 값, 제외 사유, 표·인쇄 경고와 원래 문구 비노출', async () => {
    const table = fixture.trim().split('\n').map((line) => line.split(','))
    table[0][9] = '유기물(%)'
    table[1][5] = '13.2'; table[1][6] = '72'; table[1][11] = '0.55'; table[1][8] = '0.01'
    table[2][9] = '-5'; table[3][7] = '14.5'; table[4][8] = '<0.01'
    const view = await openWith(table.map((line) => line.join(',')).join('\n'))
    expect(screen.getByText(/1개 · 제외 3개/)).toBeInTheDocument()
    const sections = [...view.container.querySelectorAll('.eval-results > .content-panel')]
    expect(sections.findIndex((section) => section.textContent?.includes('확인할 값'))).toBeLessThan(sections.findIndex((section) => section.textContent?.includes('등급 분포')))
    expect(screen.getByText('유기물: 열 이름의 단위 %는 기준 단위 g/kg와 다릅니다. 값은 변환하지 않았습니다.')).toBeInTheDocument()
    expect(screen.getByText(/용적밀도: 제공 자료 관측 범위 밖 1칸 \(포장 A\)/)).toBeInTheDocument()
    expect(screen.getByText(/포장 B: 유기물 \(불가능한 값\)/)).toBeInTheDocument()
    expect(screen.getByText(/포장 C: 용적밀도 \(빈칸\) · pH \(불가능한 값\)/)).toBeInTheDocument()
    expect(screen.getByText(/포장 D: EC \(숫자가 아닌 값\) · 용적밀도 \(숫자가 아닌 값\)/)).toBeInTheDocument()
    expect(view.container.querySelector('.eval-excluded')?.textContent).not.toContain('<0.01')
    expect(view.container.querySelector('.eval-print-table')?.textContent).toContain('포장 A · 확인: 내수성입단율 · 용적밀도')
    const first = view.container.querySelector('.eval-table tbody summary')!
    expect(first.textContent).toContain('확인')
    fireEvent.click(first)
    const detail = [...view.container.querySelectorAll('.eval-detail__body li')].map((li) => li.textContent)
    expect(detail.find((line) => line?.startsWith('치환성 칼륨'))).toContain('0.55')
    expect(detail.find((line) => line?.startsWith('EC'))).toContain('0.01')
    expect(detail.find((line) => line?.startsWith('용적밀도'))).toContain('13.2')
  })

  it('큰 CSV·xlsx는 내용을 읽기 전에 업로드와 같은 제한 문구로 거절한다', async () => {
    vi.spyOn(api, 'getPublicShiFields').mockResolvedValue(payload as never)
    const view = render(<MemoryRouter><EvaluatePage /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: '내 파일' }))
    for (const [name, size, message] of [['huge.csv', 2 * 1024 * 1024 + 1, 'CSV 파일은 2MB 이하만 처리할 수 있습니다.'], ['huge.xlsx', 5 * 1024 * 1024 + 1, '엑셀 파일은 5MB 이하만 처리할 수 있습니다.']] as const) {
      const file = new File(['x'], name)
      Object.defineProperty(file, 'size', { value: size })
      const read = vi.fn(async () => new ArrayBuffer(0))
      Object.defineProperty(file, 'arrayBuffer', { value: read })
      fireEvent.change(view.container.querySelector('.eval-file input')!, { target: { files: [file] } })
      expect(await screen.findByRole('alert')).toHaveTextContent(message)
      expect(read).not.toHaveBeenCalled()
    }
  })

  it('만점 방향 꼬리표를 빼고 절대기준·CASH 기준 설명을 실제 분기로 표시한다', async () => {
    const table = fixture.trim().split('\n').map((line) => line.split(','))
    table[1][5] = '1.3703'; table[1][12] = '25'
    const view = await openWith(table.map((line) => line.join(',')).join('\n'))
    const first = view.container.querySelector('.eval-table tbody summary')!
    fireEvent.click(first)
    expect(view.container.querySelector('.eval-detail__body')?.textContent).toContain('용적밀도 · 1.37')
    const cec = [...view.container.querySelectorAll('.eval-detail__body li')].find((li) => li.textContent?.startsWith('양이온교환용량'))!
    expect(cec.textContent).toMatch(/100\.0점/)
    expect(cec.textContent).not.toMatch(/낮은 값|높은 값/)
    expect(view.container.querySelector('.eval-detail__body')?.textContent).not.toContain('동결 분포·문헌 기준')
    const absolute = screen.getByRole('button', { name: /v1 \+ EC·BD 절대기준/ })
    fireEvent.click(absolute)
    await waitFor(() => expect(view.container.querySelector('.eval-detail__body')?.textContent).toContain('문헌 선형 · 2.0 이하 만점'))
    expect(view.container.querySelector('.eval-detail__body')?.textContent).toMatch(/유기물.*→ \d+점/)
    fireEvent.click(screen.getByRole('button', { name: /CASH식 토성 보정/ }))
    await waitFor(() => expect(view.container.querySelector('.eval-detail__body')?.textContent).toMatch(/CND · .* 분포/))
  })
})
