import { describe, expect, it } from 'vitest'
import evidencePayload from '../../public/evidence-library-v0.1.json'
import {
  assertManagementOption,
  matchManagementOptions,
  MANAGEMENT_OPTIONS,
  type ManagementOption,
} from '../observed/management-options'
import { normalizeEvidenceLibrary } from '../observed/evidence-library'

const library = normalizeEvidenceLibrary(evidencePayload)
const knownSourceIds = new Set(library.sources.map((source) => source.id))

function option(overrides: Partial<ManagementOption> = {}): ManagementOption {
  return {
    id: 'test-option',
    label: '테스트',
    indicatorKeys: ['organic_matter'],
    condition: 'low',
    actions: ['검토합니다.'],
    followUp: [],
    caveats: [],
    sourceIds: ['karlen-1997'],
    ...overrides,
  }
}

describe('유기 관리옵션', () => {
  it('sourceIds가 비어 있으면 실패한다', () => {
    expect(() => assertManagementOption(option({ sourceIds: [] }))).toThrow(/source id/)
  })

  it('대상 지표나 관리 방향이 비어도 실패한다', () => {
    expect(() => assertManagementOption(option({ indicatorKeys: [] }))).toThrow(/대상 지표/)
    expect(() => assertManagementOption(option({ actions: [] }))).toThrow(/관리 방향/)
  })

  it('빌드된 후보는 모두 근거·대상·방향을 갖는다', () => {
    expect(MANAGEMENT_OPTIONS.length).toBeGreaterThan(0)
    for (const item of MANAGEMENT_OPTIONS) {
      expect(item.sourceIds.length).toBeGreaterThan(0)
      expect(item.indicatorKeys.length).toBeGreaterThan(0)
      expect(item.actions.length).toBeGreaterThan(0)
    }
  })

  it('모든 후보의 sourceId는 문헌 라이브러리에 존재한다', () => {
    for (const item of MANAGEMENT_OPTIONS) {
      for (const id of item.sourceIds) {
        expect(knownSourceIds.has(id)).toBe(true)
      }
    }
  })

  it('수분보유력·입단 점수만으로 답압·심경을 권하지 않고, 높은 pH에 석회를 제안하지 않는다', () => {
    const water = matchManagementOptions('water_holding_capacity', 'low')
    expect(water.map((item) => item.id)).not.toContain('physical-compaction')
    expect(water.flatMap((item) => item.actions).join(' ')).not.toMatch(/심경|답압/)
    expect(water.length).toBeGreaterThan(0)
    const phHigh = matchManagementOptions('ph', 'high')
    expect(phHigh.flatMap((item) => item.actions).join(' ')).not.toMatch(/석회/)
  })

  it('총질소는 생물 지표로 분류하지 않는다', () => {
    expect(matchManagementOptions('total_nitrogen', 'low').map((item) => item.id)).not.toContain('biology-low')
    expect(matchManagementOptions('total_nitrogen', 'low').length).toBeGreaterThan(0)
  })

  it('조건(low/high)이 맞는 옵션만 매칭한다', () => {
    // 하향형 EC 과다(high) → 염류·나트륨 후보가 잡힌다
    const ecHigh = matchManagementOptions('ec', 'high')
    expect(ecHigh.map((o) => o.id)).toContain('salinity-sodium-high')
    // 같은 지표라도 조건이 어긋나면(low) 매칭되지 않는다
    expect(matchManagementOptions('ec', 'low')).toHaveLength(0)

    // 상향형 유기물 부족(low) → 유기물·생물 후보
    expect(matchManagementOptions('organic_matter', 'low').map((o) => o.id))
      .toContain('organic-matter-biology-low')
    expect(matchManagementOptions('organic_matter', 'high')).toHaveLength(0)

    // 압밀·입단 관리 후보는 지표 성질에 맞춰 나뉜다
    expect(matchManagementOptions('bulk_density', 'high').map((o) => o.id)).toContain('physical-compaction')
    expect(matchManagementOptions('water_stable_aggregates', 'low').map((o) => o.id)).toContain('physical-water-structure')

    // 대상 지표가 아니면 조건이 맞아도 매칭되지 않는다
    expect(matchManagementOptions('urease_activity', 'high')).toHaveLength(0)
  })
})
