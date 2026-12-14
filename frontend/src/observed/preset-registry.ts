// 내장 평가체계 레지스트리: 현행 방식·농과원 v1·CASH v2의 이름·버전·상태·지표·점수·가중치·등급·적용 범위·설정 생성을 한곳에 둔다.
// 점수·경계·가중치 값은 nias-preset·cash-preset·shi-recompute의 동결값을 그대로 참조하며 여기서 새로 정하지 않는다.
// 확정 평가 모드는 이 레지스트리의 status === 'confirmed' 항목만 골라 재사용한다.
import { absoluteSettings } from './absolute-preset'
import { NIAS_CHOICES, NIAS_DEFAULT, NIAS_NAME, NIAS_WEIGHTS, niasSettings, updateNiasChoice } from './nias-preset'
import { CASH_CHOICES, CASH_DEFAULT, CASH_NAME, cashSettings, presetDiffers, updateCashChoice } from './cash-preset'
import { DEFAULT_GRADE_CUTS, GRADE_LABELS, NIAS_GRADE_LABELS, specForBasis, type ShiFields, type ShiSettings, type WeightingKey } from './shi-recompute'

export type FrameworkId = 'current' | 'nias-v1' | 'cash-v2' | 'nias-absolute'
export type PresetId = Exclude<FrameworkId, 'current'>
export type FrameworkStatus = 'research' | 'candidate' | 'confirmed'
export const FRAMEWORK_STATUS_LABEL: Record<FrameworkStatus, string> = { research: '연구용', candidate: '확정 전 후보 · 연구진 검토 중', confirmed: '확정' }

export interface ChoiceGroup { title: string; options: readonly (readonly [string, string, string])[] }

export interface BuiltinFramework {
  id: FrameworkId
  /** 화면에 그대로 적는 이름. */
  name: string
  version: string
  status: FrameworkStatus
  /** 평가에 쓰는 지표 키(고정 순서). 현행 방식은 사용자가 고르므로 null. */
  indicatorKeys: readonly string[] | null
  scoring: { curve: string; description: string }
  /** 기본 가중 방식과 고정 가중치(없으면 null). */
  weights: { default: WeightingKey | null; fixed: Readonly<Record<string, number>> | null; description: string }
  /** 등급 경계·이름(현행 방식은 사용자 설정을 따르므로 기본값만 적는다). */
  grades: { cuts: readonly number[]; labels: readonly string[]; siteLabels: readonly string[]; boundary: string }
  availability: { description: string; unavailableSuffix: string | null; landUse?: 'upland' | 'paddy' }
  /** 설정 화면 세부 선택(프리셋만). */
  choices: { groups: Readonly<Record<string, ChoiceGroup>>; defaults: Readonly<Record<string, string>>; groupLabel: string; radioPrefix: string; differsHint: string; differsNote: string; note?: string } | null
}

const TEN = Object.keys(NIAS_WEIGHTS)
const AVAILABILITY = '밭 814포장 제공 자료 전용'

export const BUILTIN_FRAMEWORKS: Readonly<Record<FrameworkId, BuiltinFramework>> = {
  current: {
    id: 'current', name: '현행 방식', version: 'v0.1', status: 'research', indicatorKeys: null,
    scoring: { curve: 'linear', description: '지표별 문헌·관측 분포 기준과 사용자가 고른 점수 곡선을 씁니다.' },
    weights: { default: 'equal', fixed: null, description: '사용자가 고른 가중 방식을 씁니다(기본 균등).' },
    grades: { cuts: DEFAULT_GRADE_CUTS, labels: GRADE_LABELS, siteLabels: GRADE_LABELS, boundary: '경계값은 위 등급에 넣습니다.' },
    availability: { description: '모든 자료', unavailableSuffix: null },
    choices: null,
  },
  'nias-v1': {
    id: 'nias-v1', name: NIAS_NAME, version: 'v1 · 2025-07', status: 'candidate', indicatorKeys: TEN,
    scoring: { curve: 'step', description: '그림 1 다섯 경계의 고정 계단 점수(0·20·40·60·80·100)를 씁니다.' },
    weights: { default: 'fixed', fixed: NIAS_WEIGHTS, description: '농과원 고정 가중치(재-PCA, 2025-07 기준)를 씁니다.' },
    grades: { cuts: DEFAULT_GRADE_CUTS, labels: NIAS_GRADE_LABELS, siteLabels: GRADE_LABELS, boundary: '가중합이 경계값과 부동소수점 오차(1e-9) 안이면 위 등급에 넣습니다.' },
    availability: { description: AVAILABILITY, unavailableSuffix: '밭 전용', landUse: 'upland' },
    choices: { groups: NIAS_CHOICES, defaults: NIAS_DEFAULT, groupLabel: '세부 선택', radioPrefix: 'nias', differsHint: '문서 그림 1 기준과 다른 설정입니다.', differsNote: ' · 문서 기준과 다른 세부 선택' },
  },
  'nias-absolute': {
    id: 'nias-absolute', name: 'v1 + EC·BD 절대기준 · 2025-07 기준', version: 'v1-ecbd · 2025-07', status: 'candidate', indicatorKeys: TEN,
    scoring: { curve: 'step+linear', description: '그림 1의 8개 계단, EC ≤2.0 문헌 선형, BD 토성별 NRCS 문헌 선형(토성 미상은 그림 1 계단).' },
    weights: { default: 'fixed', fixed: NIAS_WEIGHTS, description: 'v1 고정 가중치(재-PCA, 2025-07).' },
    grades: { cuts: DEFAULT_GRADE_CUTS, labels: NIAS_GRADE_LABELS, siteLabels: GRADE_LABELS, boundary: '경계의 1e-9 이내는 위 등급.' },
    availability: { description: AVAILABILITY, unavailableSuffix: '밭 전용', landUse: 'upland' },
    choices: null,
  },
  'cash-v2': {
    id: 'cash-v2', name: CASH_NAME, version: 'v2 · 2025-07', status: 'candidate', indicatorKeys: TEN,
    scoring: { curve: 'cnd', description: '여섯 지표는 토성군별 동결 분포 모수의 누적정규분포(CND), pH·유효인산·칼륨·EC는 문헌 선형 점수를 씁니다.' },
    weights: { default: 'equal', fixed: NIAS_WEIGHTS, description: '균등 가중이 기본이며 농과원 고정 가중치를 고를 수 있습니다.' },
    grades: { cuts: DEFAULT_GRADE_CUTS, labels: NIAS_GRADE_LABELS, siteLabels: GRADE_LABELS, boundary: '경계값은 위 등급에 넣습니다.' },
    availability: { description: AVAILABILITY, unavailableSuffix: '밭 전용', landUse: 'upland' },
    choices: { groups: CASH_CHOICES, defaults: CASH_DEFAULT, groupLabel: 'v2 세부 선택', radioPrefix: 'cash', differsHint: 'v2 기본 설정과 다른 선택입니다.', differsNote: ' · v2 기본과 다른 세부 선택', note: '토성 미기록 포장은 전체 분포 모수를 적용합니다. 로그 CND 적용 지표는 계산 방법에 표시합니다.' },
  },
}

export const FRAMEWORK_IDS = Object.keys(BUILTIN_FRAMEWORKS) as FrameworkId[]
export const PRESET_IDS: PresetId[] = ['nias-v1', 'nias-absolute', 'cash-v2']

export function frameworkIdOf(settings: ShiSettings): FrameworkId {
  return settings.preset ?? 'current'
}

export function frameworkOf(settings: ShiSettings): BuiltinFramework {
  return BUILTIN_FRAMEWORKS[frameworkIdOf(settings)]
}

export function frameworksByStatus(status: FrameworkStatus): BuiltinFramework[] {
  return FRAMEWORK_IDS.map((id) => BUILTIN_FRAMEWORKS[id]).filter((fw) => fw.status === status)
}

export function confirmedFrameworks(landUse: 'upland' | 'paddy', registry: Readonly<Record<FrameworkId, BuiltinFramework>> = BUILTIN_FRAMEWORKS): BuiltinFramework[] {
  return FRAMEWORK_IDS.map((id) => registry[id]).filter((fw) => fw.status === 'confirmed' && fw.indicatorKeys !== null && (!fw.availability.landUse || fw.availability.landUse === landUse))
}

export function evaluationFrameworks(landUse: 'upland' | 'paddy', registry: Readonly<Record<FrameworkId, BuiltinFramework>> = BUILTIN_FRAMEWORKS): BuiltinFramework[] {
  const confirmed = confirmedFrameworks(landUse, registry)
  return confirmed.length ? confirmed : FRAMEWORK_IDS.map((id) => registry[id]).filter((fw) => fw.status === 'candidate' && fw.indicatorKeys !== null && fw.availability.landUse === landUse)
}

/** 이 모드만 기본 설정으로 적용한다. 연구 흐름의 제공 자료 제한은 isFrameworkAvailable에 남는다. */
export function confirmedPresetSettings(id: PresetId, data: ShiFields): ShiSettings {
  return id === 'cash-v2' ? cashSettings(data, undefined, undefined, true) : id === 'nias-absolute' ? absoluteSettings(data, true) : niasSettings(data, undefined, undefined, true)
}

/** 화면에 적는 프리셋 이름(프리셋이 아니면 null). */
export function presetDisplayName(settings: ShiSettings): string | null {
  return settings.preset ? BUILTIN_FRAMEWORKS[settings.preset].name : null
}

/** 이 자료·토지이용에서 평가체계를 고를 수 있는가. 프리셋은 제공 자료 밭에서만 쓴다. */
export function isFrameworkAvailable(id: FrameworkId, data: Pick<ShiFields, 'referenceVersion'> & Partial<Pick<ShiFields, 'rawValues'>>, landUse: string): boolean {
  if (id === 'current') return true
  if (landUse !== 'upland' || data.referenceVersion?.startsWith('local-')) return false
  if (id === 'cash-v2') return Boolean(data.referenceVersion?.startsWith('밭 ') && data.rawValues?.length === 814)
  return true
}

/** 프리셋 설정을 만든다. 세부 선택은 source의 같은 프리셋 선택을 쓰고 없으면 기본값을 쓴다. */
export function presetSettings(id: PresetId, data: ShiFields, source?: ShiSettings, previousSettings?: ShiSettings): ShiSettings {
  return id === 'cash-v2' ? cashSettings(data, source?.cashChoices, previousSettings) : id === 'nias-absolute' ? absoluteSettings(data, false, previousSettings) : niasSettings(data, source?.niasChoices, previousSettings)
}

export function updatePresetChoice(id: PresetId, data: ShiFields, settings: ShiSettings, key: string, value: string): ShiSettings {
  if (id === 'nias-absolute') return settings
  return id === 'cash-v2'
    ? updateCashChoice(data, settings, key as keyof typeof CASH_DEFAULT, value)
    : updateNiasChoice(data, settings, key as keyof typeof NIAS_DEFAULT, value)
}

export function presetChoiceValue(id: PresetId, settings: ShiSettings, key: string): string {
  const choices: Partial<Record<string, string>> | undefined = id === 'cash-v2' ? settings.cashChoices : settings.niasChoices
  return choices?.[key] ?? BUILTIN_FRAMEWORKS[id].choices!.defaults[key]
}

/** 프리셋 기본값과 다른 세부 선택인가(cash-preset의 판정을 그대로 쓴다). */
export const presetChoicesDiffer = presetDiffers

/** 내장 평가체계에서 현행 방식으로 돌아갈 때의 설정: 고르기 전 설정이 있으면 그것, 없으면 기본 설정. */
export function currentSettingsFrom(data: ShiFields, settings: ShiSettings): ShiSettings {
  if (!settings.preset) return settings
  return settings.previousSettings ?? {
    ...settings, preset: undefined, niasChoices: undefined, cashChoices: undefined, previousSettings: undefined,
    weighting: 'equal', curve: 'linear', curveOverrides: data.indicators.map(() => null), included: data.indicators.map(() => true),
    specs: data.indicators.map((ind) => specForBasis(ind, ind.defaultBasis)), basis: data.indicators.map((ind) => ind.defaultBasis),
  }
}

/** 이 자료에서 고를 수 있는 내장 평가체계가 하나라도 있는가. */
export function hasBuiltinFrameworks(data: Pick<ShiFields, 'referenceVersion'> & Partial<Pick<ShiFields, 'rawValues'>>, landUse: string): boolean {
  return PRESET_IDS.some((id) => isFrameworkAvailable(id, data, landUse))
}

/**
 * 내장 평가체계는 지표·점수·가중이 고정이다. 저장된 설정의 지표 선택이 그 체계와 다르면(옛 판에서
 * 2단계 선발을 덮어쓴 경우) 같은 세부 선택으로 다시 만든다. 만들 수 없으면 고르기 전 설정으로 돌아간다.
 */
export function repairPresetSettings(data: ShiFields, settings: ShiSettings): ShiSettings {
  if (!settings.preset) return settings
  try {
    const fresh = presetSettings(settings.preset, data, settings, settings.previousSettings)
    return settings.weightOverrides === undefined && fresh.included.every((on, i) => on === settings.included[i]) ? settings : fresh
  } catch {
    return currentSettingsFrom(data, { ...settings, weightOverrides: undefined })
  }
}

/** 화면 머리에 적는 내장 평가체계 한 줄(이름 · 가중 방식 · 세부 선택 변경 여부). 현행 방식이면 null. */
export function presetHeadline(settings: ShiSettings, equalLabel = '지표 단순평균'): string | null {
  if (!settings.preset) return null
  const framework = BUILTIN_FRAMEWORKS[settings.preset]
  const weighting = settings.preset === 'cash-v2' && settings.weighting === 'equal' ? equalLabel : settings.preset === 'cash-v2' ? '재-PCA 고정 가중' : '고정 가중치(재-PCA, 2025-07 기준)'
  return `${framework.name} · ${weighting}${presetDiffers(settings) ? framework.choices?.differsNote ?? '' : ''}`
}
