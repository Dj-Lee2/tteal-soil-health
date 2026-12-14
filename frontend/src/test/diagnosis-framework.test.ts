import { describe, expect, it } from 'vitest'
import { diagnosisChoices, diagnosisDefault } from '../observed/diagnosis-framework'

const saved = [{ id: 'saved-1', name: '현장 평가체계' }]
const adoption = { frameworkId: 'saved-1' }

describe('진단 평가체계 선택', () => {
  it('내장 프로젝트는 기준안 유무와 관계없이 v1 후보가 기본이며 현행 방식 단추를 유지한다', () => {
    expect(diagnosisDefault('/projects/observed-upland', adoption, saved)).toBe('nias-v1')
    expect(diagnosisChoices('/projects/observed-upland', adoption, saved, ['nias-v1', 'nias-absolute', 'cash-v2']).map((item) => item.id)).toEqual(['nias-v1', 'nias-absolute', 'cash-v2', 'current'])
  })
  it('사용자 프로젝트는 기준안이 있으면 저장 설정을, 없으면 작업 중 설정을 기본으로 쓴다', () => {
    expect(diagnosisDefault('/projects/project-123', adoption, saved)).toBe('saved:saved-1')
    expect(diagnosisDefault('/projects/project-123', null, saved)).toBe('working')
    expect(diagnosisDefault('/projects/project-123', { frameworkId: 'deleted' }, saved)).toBe('working')
    expect(diagnosisChoices('/projects/project-123', adoption, saved, ['nias-v1', 'nias-absolute', 'cash-v2']).map((item) => item.label)).toEqual([
      '프로젝트 기준안 · 현장 평가체계', '작업 중 평가체계',
      '농과원 평가체계(안) v1 · 2025-07 기준 · 후보',
      'v1 + EC·BD 절대기준 · 2025-07 기준 · 후보',
      'CASH식 토성 보정 연속 평가체계(안) v2 · 2025-07 기준 · 후보',
    ])
  })
  it('후보별 자료 가용성을 독립적으로 적용한다', () => {
    expect(diagnosisChoices('/projects/project-123', null, saved, ['nias-v1', 'nias-absolute']).map((item) => item.id)).toEqual(['working', 'nias-v1', 'nias-absolute'])
  })

  it('내장 후보를 쓸 수 없을 때 기준안이 있으면 두 선택지만, 없으면 단추가 없다', () => {
    expect(diagnosisChoices('/projects/project-123', adoption, saved, []).map((item) => item.id)).toEqual(['saved:saved-1', 'working'])
    expect(diagnosisChoices('/projects/project-123', null, saved, [])).toEqual([])
  })
})
