import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import fieldsPayload from '../../public/shi-fields-v0.1.json'
import { RegionAssessmentTable } from '../components/assessment/RegionAssessmentTable'
import { assessDataset } from '../observed/dataset-assessment'
import { defaultBasisChoices, defaultSpecs, normalizeShiFields, type ShiSettings } from '../observed/shi-recompute'

const data = normalizeShiFields(fieldsPayload)
const settings: ShiSettings = { included: data.indicators.map(() => true), weighting: 'equal', integration: 'additive', gradeCuts: data.gradeCutsDefault, basis: defaultBasisChoices(data), specs: defaultSpecs(data) }
const assessment = assessDataset(data, settings, 30)

describe('권역 행 펼치기', () => {
  it('행·단추·키보드로 열고 닫고 여러 권역을 함께 유지한다', () => {
    render(<RegionAssessmentTable assessment={assessment} data={data} settings={settings} landUse="upland" />)
    const first = screen.getByRole('button', { name: `${assessment.regions[0].region} 상세 펼치기` })
    expect(first).toHaveAttribute('aria-expanded', 'false')
    const row = first.closest('tr')!
    fireEvent.click(row.cells[2])
    expect(first).toHaveAttribute('aria-expanded', 'true')
    const panel = document.getElementById(first.getAttribute('aria-controls')!)!
    expect(panel).toBeInTheDocument()
    expect(within(panel).getByRole('img', { name: /지표별 점수/ })).toBeInTheDocument()
    expect(within(panel).getByText(/포장별 점수의 평균/)).toBeInTheDocument()
    const second = screen.getByRole('button', { name: `${assessment.regions[1].region} 상세 펼치기` })
    second.focus()
    fireEvent.keyDown(second, { key: 'Enter' })
    fireEvent.click(second)
    expect(second).toHaveAttribute('aria-expanded', 'true')
    expect(first).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(first)
    expect(first).toHaveAttribute('aria-expanded', 'false')
    expect(document.getElementById(first.getAttribute('aria-controls')!)?.closest('tr')).toHaveAttribute('hidden')
  })
  it('지표 두 개 미만이면 막대 그래프로 전환하고 단일 권역도 펼쳐진다', () => {
    const local = { ...data, regions: data.regions.map(() => '전체') }
    const one = { ...settings, included: data.indicators.map((_, i) => i === 0) }
    render(<RegionAssessmentTable assessment={assessDataset(local, one, 10)} data={local} settings={one} landUse="upland" />)
    fireEvent.click(screen.getByRole('button', { name: '전체 상세 펼치기' }))
    expect(screen.getByRole('img', { name: /지표별 점수/ })).toBeInTheDocument()
    expect(document.querySelector('.assess-detail__bars')).toBeInTheDocument()
  })
})
