import { DEFAULT_GRADE_CUTS, defaultBasisChoices, defaultSpecs, type IndicatorSpec, type ShiFields, type ShiSettings } from './shi-recompute'

export const NIAS_NAME = '농과원 평가체계(안) v1 · 2025-07 기준'
export type NiasChoices = {
  source: 'figure1' | 'recalculated'
  lower: 'figure1' | 'symmetric'
  weak: 'lte40' | 'lt40' | 'lte20'
  potassium: 'figure1' | 'optimum'
  texture: 'off' | 'nrcs'
  grades: 'document' | 'site'
}
export const NIAS_DEFAULT: NiasChoices = { source: 'figure1', lower: 'figure1', weak: 'lte40', potassium: 'figure1', texture: 'off', grades: 'document' }
export const NIAS_CHOICES = {
  source: { title: 'A. 기준값 출처', options: [['figure1', '그림 1 값', '영농기술 문서의 경계를 그대로 씁니다.'], ['recalculated', '814포장 재계산값', '814포장 선형 백분위의 고정 수치를 씁니다.']] },
  lower: { title: 'B. BD·EC 구간', options: [['figure1', '그림 1(0·10·25·50·75백분위)', '문서의 비대칭 하향 구간입니다.'], ['symmetric', '대칭안(5·25·50·75·90백분위)', '상향 지표 구간의 거울형입니다.']] },
  weak: { title: 'C. 취약 지표 기준', options: [['lte40', '40점 이하', '문서 기준으로 40점을 포함합니다.'], ['lt40', '40점 미만', '40점 지표는 취약에서 제외합니다.'], ['lte20', '20점 이하', '최하위 두 점수만 취약으로 봅니다.']] },
  potassium: { title: 'D. 칼륨(K) 채점', options: [['figure1', '그림 1 계단, 높을수록', '문서의 다섯 경계를 적용합니다.'], ['optimum', '적정범위(사이트 현행 연속 함수)', '사이트의 기존 문헌 기준을 적용합니다.']] },
  texture: { title: 'E. 용적밀도 토성 반영', options: [['off', '끔', '전체 분포 계단을 씁니다.'], ['nrcs', '토성별 기준(사이트 현행 NRCS 토성별 연속 함수)', '토성이 없으면 그림 1 계단으로 대체합니다.']] },
  grades: { title: 'F. 등급 이름', options: [['document', '문서식', '불량·미흡·보통·양호·매우 양호로 표시합니다.'], ['site', '사이트식', '매우 낮음부터 매우 높음까지 표시합니다.']] },
} as const
export const NIAS_WEIGHTS: Record<string, number> = {
  cation_exchange_capacity: .1249, organic_matter: .1249, exchangeable_k: .1249, ec: .1249,
  dehydrogenase_activity: .1249, available_phosphorus: .0777, beta_glucosidase_activity: .0777,
  water_stable_aggregates: .0777, bulk_density: .0712, ph: .0712,
}
const FIGURE: Record<string, number[]> = {
  bulk_density: [1.38, 1.26, 1.14, 1.02, .43], water_stable_aggregates: [5.8, 10.9, 19.4, 33.1, 51.9],
  ec: [.92, .55, .34, .21, .01], organic_matter: [16, 26, 39, 55, 83],
  exchangeable_k: [.22, .35, .60, 1.01, 2.91], cation_exchange_capacity: [6.5, 8.4, 11.2, 14.0, 19.8],
  beta_glucosidase_activity: [22, 40, 83, 253, 411], dehydrogenase_activity: [4, 14, 29, 73, 197],
}
// numpy.percentile(method='linear'), 814 complete upland fields; never computed from newly uploaded data.
const RECALCULATED: Record<string, number[]> = {
  bulk_density: [1.374725, 1.257, 1.137175, 1.02068, .433],
  water_stable_aggregates: [5.83311, 11.0216, 19.57085, 33.1556, 51.92168],
  ec: [.915525, .5514, .345525, .21621, .01], organic_matter: [16.35442, 26.34235, 38.59155, 55.073175, 83.359585],
  exchangeable_k: [.21656, .3492, .59795, 1.02135, 2.91878],
  cation_exchange_capacity: [6.43142, 8.381275, 11.10675, 13.981975, 19.81596],
  beta_glucosidase_activity: [22.21783, 40.4862, 84.85435, 259.15705, 413.164745],
  dehydrogenase_activity: [4.64073, 14.015925, 29.1328, 71.7708, 197.409305],
}
const SYMMETRIC: Record<string, number[]> = {
  bulk_density: [1.46796, 1.374725, 1.257, 1.137175, .933105],
  ec: [1.66406, .915525, .5514, .345525, .16147],
}
const RANGES: Record<string, Record<number, [number, number][]>> = {
  ph: { 20: [[4.8, 5.1], [7.5, 7.8]], 40: [[5.1, 5.8], [7, 7.5]], 60: [[5.8, 5.9]], 80: [[5.9, 6]], 100: [[6, 7]] },
  available_phosphorus: { 20: [[45, 80], [904, 1104]], 40: [[80, 203], [635, 904]], 60: [[203, 290], [558, 635]], 80: [[290, 300], [550, 558]], 100: [[300, 550]] },
}
export function isNias(settings: ShiSettings): boolean { return settings.preset === 'nias-v1' }
export function niasSettings(data: ShiFields, choices: NiasChoices = NIAS_DEFAULT, previousSettings?: ShiSettings, allowUploaded = false): ShiSettings {
  if (!allowUploaded && data.referenceVersion?.startsWith('local-')) throw new Error('농과원 프리셋은 제공 자료 밭 전용입니다.')
  if (Object.keys(NIAS_WEIGHTS).some((key) => !data.indicators.some((i) => i.key === key))) throw new Error('농과원 프리셋에 필요한 지표가 없습니다.')
  const basis = defaultBasisChoices(data)
  const specs = defaultSpecs(data)
  const included = data.indicators.map((ind, index) => {
    const key = ind.key
    if (!(key in NIAS_WEIGHTS)) return false
    if (choices.potassium === 'optimum' && key === 'exchangeable_k' && ind.literatureSpec) {
      specs[index] = { ...ind.literatureSpec }; basis[index] = 'literature'
    } else {
      const steps = choices.lower === 'symmetric' && SYMMETRIC[key]
        ? SYMMETRIC[key] : (choices.source === 'recalculated' ? RECALCULATED : FIGURE)[key]
      const stepRanges = RANGES[key]
      const base: IndicatorSpec = specs[index]
      specs[index] = { ...base, ...(steps ? { steps: [...steps] } : {}), ...(stepRanges ? { stepRanges } : {}) }
    }
    return true
  })
  return { included, basis, specs, weighting: 'fixed', integration: 'additive', gradeCuts: [...DEFAULT_GRADE_CUTS],
    curve: 'step', curveOverrides: data.indicators.map((ind) => choices.potassium === 'optimum' && ind.key === 'exchangeable_k' ? 'linear' : null),
    preset: 'nias-v1', niasChoices: { ...choices }, previousSettings, weightingSemanticsVersion: 'selected-set-v2' }
}
export function updateNiasChoice(data: ShiFields, settings: ShiSettings, key: keyof NiasChoices, value: string): ShiSettings {
  return niasSettings(data, { ...NIAS_DEFAULT, ...settings.niasChoices, [key]: value }, settings.previousSettings)
}
export function weakScore(score: number, choices: NiasChoices | undefined): boolean {
  switch (choices?.weak) { case 'lte20': return score <= 20; case 'lt40': return score < 40; default: return score <= 40 }
}
export function niasDiffers(choices: NiasChoices | undefined): boolean {
  return Object.keys(NIAS_DEFAULT).some((key) => choices?.[key as keyof NiasChoices] !== NIAS_DEFAULT[key as keyof NiasChoices])
}
