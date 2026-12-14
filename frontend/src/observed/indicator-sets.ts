// 미리 정해 둔 대표지표 세트. 2단계 'EO-MDS' 탭에서 고르고, '직접 고르기'에서는 출발점으로 쓴다.
// 지표를 새로 만들지 않는다 — 자료에 있는 지표 키만 고르고, 자료에 없는 지표는 빠진 채로 알린다.

export interface IndicatorSetPreset {
  key: string
  /** 짧은 이름(버튼·선발 기록에 쓰임) */
  label: string
  /** 풀어 쓴 이름 */
  fullName: string
  description: string
  /** 영역 순서대로 지표 키 */
  keys: readonly string[]
  /** 지표 약어(자료에 없는 지표도 이름을 보여 주려고 둔다) */
  labels: Readonly<Record<string, string>>
}

/**
 * 전문가 선정 최소자료군(EO-MDS) — 연구진 합의 10개 지표(2026-11-13 연구자 결정).
 * 2단계에서 PCA·RMDS·NA와 나란한 'EO-MDS' 탭으로 고른다. 대표지표만 정하고 점수화·가중·통합은 3·4단계에서 자유롭게 고른다(11-13 연구자 결정).
 * 이름은 Andrews et al.(2002)이 전문가 선정(EO) 세트와 PCA 세트를 비교한 구도를 따랐다.
 * 물리 BD·WSA / 화학 pH·EC·OM·Av.P₂O₅·K·CEC / 생물 DHA·β-Glu.
 * 논 기준 자료에는 EC가 없어 9개가 된다.
 * 비교 시험(밭 814·논 799): TDS R² 밭 0.773·논 0.766으로 PCA·RMDS·NA·SMAF형·CASH형보다 유의하게 높음.
 */
export const EO_MDS: IndicatorSetPreset = {
  key: 'eo_mds',
  label: 'EO-MDS',
  fullName: '전문가 선정 최소자료군(EO-MDS)',
  description: '연구진이 합의한 물리 2·화학 6·생물 2개 지표입니다.',
  keys: [
    'bulk_density', 'water_stable_aggregates',
    'ph', 'ec', 'organic_matter', 'available_phosphorus', 'exchangeable_k', 'cation_exchange_capacity',
    'dehydrogenase_activity', 'beta_glucosidase_activity',
  ],
  labels: {
    bulk_density: '용적밀도', water_stable_aggregates: '내수성입단율',
    ph: 'pH', ec: 'EC', organic_matter: '유기물', available_phosphorus: '유효인산', exchangeable_k: '치환성 칼륨', cation_exchange_capacity: 'CEC',
    dehydrogenase_activity: 'DHA', beta_glucosidase_activity: 'β-Glu',
  },
}

export const INDICATOR_SET_PRESETS: readonly IndicatorSetPreset[] = [EO_MDS]

/** 세트 지표 중 이 자료에 있는 것과 없는 것(세트 순서 유지). */
export function presetCoverage(preset: IndicatorSetPreset, availableKeys: Iterable<string>): { present: string[]; missing: string[] } {
  const available = new Set(availableKeys)
  return {
    present: preset.keys.filter((key) => available.has(key)),
    missing: preset.keys.filter((key) => !available.has(key)),
  }
}

/** 지금 고른 지표가 세트(이 자료에 있는 지표만)와 정확히 같은지. 세트 지표가 하나도 없으면 false. */
export function selectionMatchesPreset(preset: IndicatorSetPreset, selectedKeys: Iterable<string>, availableKeys: Iterable<string>): boolean {
  const { present } = presetCoverage(preset, availableKeys)
  const selected = new Set(selectedKeys)
  return present.length > 0 && selected.size === present.length && present.every((key) => selected.has(key))
}

/** 고른 지표와 같은 세트가 있으면 그 세트(선발 기록 이름에 쓴다). */
export function matchingPreset(selectedKeys: Iterable<string>, availableKeys: Iterable<string>): IndicatorSetPreset | null {
  const selected = [...selectedKeys]
  const available = [...availableKeys]
  return INDICATOR_SET_PRESETS.find((preset) => selectionMatchesPreset(preset, selected, available)) ?? null
}

/** 직접 고르기 탭의 방법 이름(예전 기록 이름 '전문가 지정(EO)'도 화면에서는 이 이름으로 읽는다). */
export const MANUAL_METHOD_LABEL = '직접 고르기'
const LEGACY_MANUAL_LABEL = '전문가 지정(EO)'

/** 선발 기록에 남길 직접 고르기 이름: 세트와 같으면 '직접 고르기(EO-MDS와 같음)'. */
export function eoMethodLabel(selectedKeys: Iterable<string>, availableKeys: Iterable<string>): string {
  const preset = matchingPreset(selectedKeys, availableKeys)
  return preset ? `${MANUAL_METHOD_LABEL}(${preset.label}와 같음)` : MANUAL_METHOD_LABEL
}

/** 예전 직접 고르기 기록 이름을 지금 이름으로(계산·저장 형식은 같고 이름만 바뀌었다). */
export function displayMethodLabel(label: string): string {
  return label.startsWith(LEGACY_MANUAL_LABEL) ? MANUAL_METHOD_LABEL + label.slice(LEGACY_MANUAL_LABEL.length).replace(/^ · (.+)$/, '($1와 같음)') : label
}

/** EO-MDS 탭의 방법 이름 */
export function presetMethodLabel(preset: IndicatorSetPreset): string {
  return preset.label
}
