// CASH v2 탐색안: 농과원 10개 지표 중 여섯 지표를 2025-07 밭 814포장의 토성군별 누적정규분포(CND)로 점수화한다.
// 평균·표준편차·왜도는 scripts/build_cash_v2_params.py가 공개 파생본에서 구한 고정값이며 새 자료로 다시 맞추지 않는다.
// pH·유효인산·칼륨·EC는 사이트 현행 문헌 선형 점수(최적범위 평탄, EC ≤ 2 만점)를 그대로 쓴다.
import { NIAS_NAME, NIAS_WEIGHTS, niasDiffers, weakScore } from './nias-preset'
import { DEFAULT_GRADE_CUTS, defaultBasisChoices, defaultSpecs, normalCdf, scoreValue, type CurveDirection, type FieldIndicator, type ShiFields, type ShiSettings } from './shi-recompute'
import { textureGroup, type TextureRecord } from './soil-texture'

export const CASH_NAME = 'CASH식 토성 보정 연속 평가체계(안) v2 · 2025-07 기준'
export type CashChoices = {
  texture: 'on' | 'off'
  log: 'on' | 'off'
  weights: 'equal' | 'fixed'
  grades: 'document' | 'site'
}
export const CASH_DEFAULT: CashChoices = { texture: 'on', log: 'on', weights: 'equal', grades: 'document' }
export const CASH_CHOICES = {
  texture: { title: 'A. 토성별 분포 모수', options: [['on', '토성 3군(조립·중간·세립)', '포장 토성군의 평균·표준편차를 씁니다. 토성이 없으면 전체 분포를 씁니다.'], ['off', '전체 814포장', '토성과 관계없이 전체 분포의 평균·표준편차를 씁니다.']] },
  log: { title: 'B. 로그 CND', options: [['on', '왜도 1 초과 군은 로그', '보정 왜도가 1을 넘는 지표·토성군은 ln(x)의 평균·표준편차로 점수화합니다.'], ['off', '모두 원값 CND', '모든 지표를 원값의 평균·표준편차로 점수화합니다.']] },
  weights: { title: 'C. 가중치', options: [['equal', '균등', '10개 지표에 같은 가중치를 줍니다.'], ['fixed', '농과원 고정 가중치', '농과원 평가체계(안)의 고정 가중치(재-PCA, 2025-07 기준)를 씁니다.']] },
  grades: { title: 'D. 등급 이름', options: [['document', '문서식', '불량·미흡·보통·양호·매우 양호로 표시합니다.'], ['site', '사이트식', '매우 낮음부터 매우 높음까지 표시합니다.']] },
} as const

export type CashCndKey = 'bulk_density' | 'water_stable_aggregates' | 'organic_matter' | 'cation_exchange_capacity' | 'beta_glucosidase_activity' | 'dehydrogenase_activity'
export type CashGroup = 'coarse' | 'medium' | 'fine' | 'global'
export interface CashCndParams { n: number; mean: number; sd: number; skew: number; log: boolean; logMean: number; logSd: number; fallback: boolean }
export const CASH_CND_DIRECTION: Record<CashCndKey, CurveDirection> = {
  bulk_density: 'less', water_stable_aggregates: 'more', organic_matter: 'more',
  cation_exchange_capacity: 'more', beta_glucosidase_activity: 'more', dehydrogenase_activity: 'more',
}
export const CASH_LINEAR_DIRECTION: Record<string, CurveDirection> = { ph: 'optimum', available_phosphorus: 'optimum', exchangeable_k: 'optimum', ec: 'less' }
export const CASH_MIN_GROUP_N = 30

// scripts/build_cash_v2_params.py 생성값(표본 SD ddof=1, 보정 왜도 G1 > 1이면 log, 로그 모수는 양수 값만, n < 30 군은 전체 값 복사).
export const CASH_PARAMS: Record<CashCndKey, Record<CashGroup, CashCndParams>> = {
  bulk_density: {
    coarse: { n: 386, mean: 1.254371761658031, sd: 0.18947180952089487, skew: -0.30496672587098966, log: false, logMean: 0.21436012667035087, logSd: 0.1606998670570796, fallback: false },
    medium: { n: 361, mean: 1.2409714681440442, sd: 0.1789635980686349, skew: -0.5712716287276813, log: false, logMean: 0.20423138153103704, logSd: 0.15899375564495472, fallback: false },
    fine: { n: 67, mean: 1.2696283582089551, sd: 0.16986625737841088, skew: -0.3483081609884437, log: false, logMean: 0.2293356130880864, logSd: 0.14069855176599222, fallback: false },
    global: { n: 814, mean: 1.2496846437346438, sd: 0.18330818952496608, skew: -0.4141518778640216, log: false, logMean: 0.21110076622157445, logSd: 0.15837743008174773, fallback: false },
  },
  water_stable_aggregates: {
    coarse: { n: 386, mean: 17.24211994818653, sd: 10.839369114570863, skew: 0.9899079727937727, log: false, logMean: 2.6266869894272715, logSd: 0.7245359394833284, fallback: false },
    medium: { n: 361, mean: 27.471714681440446, sd: 15.575910625903866, skew: 0.28838371348083935, log: false, logMean: 3.0799713082770155, logSd: 0.7921255337431417, fallback: false },
    fine: { n: 67, mean: 30.12965820895522, sd: 18.145646681898324, skew: 0.4561072473995168, log: false, logMean: 3.181716966012364, logSd: 0.7305975567471554, fallback: false },
    global: { n: 814, mean: 22.839599999999997, sd: 14.784456087214867, skew: 0.7520490629360385, log: false, logMean: 2.8733978586360664, logSd: 0.7908537153050527, fallback: false },
  },
  organic_matter: {
    coarse: { n: 386, mean: 36.62899740932642, sd: 21.680063222960808, skew: 0.9476653986153243, log: false, logMean: 3.4013324614228053, logSd: 0.6900291225901021, fallback: false },
    medium: { n: 361, mean: 48.187038504155126, sd: 23.587247197594507, skew: 1.1026884099276686, log: true, logMean: 3.74124465487687, logSd: 0.5676000710949385, fallback: false },
    fine: { n: 67, mean: 41.804083582089554, sd: 17.21676861694943, skew: 0.781860128963838, log: false, logMean: 3.643857886438016, logSd: 0.4459113732103703, fallback: false },
    global: { n: 814, mean: 42.180820024570025, sd: 22.883796766880195, skew: 1.0001040209045626, log: true, logMean: 3.5720419274092134, logSd: 0.6412893360422897, fallback: false },
  },
  cation_exchange_capacity: {
    coarse: { n: 386, mean: 10.25203860103627, sd: 4.163011014842609, skew: 1.2171938127727273, log: true, logMean: 2.2486037209623055, logSd: 0.4027594545891633, fallback: false },
    medium: { n: 361, mean: 12.554280609418283, sd: 4.543109994518031, skew: 0.841033216293827, log: false, logMean: 2.4597179664429962, logSd: 0.399504411107171, fallback: false },
    fine: { n: 67, mean: 13.038998507462686, sd: 4.447673481873571, skew: 0.8513490071665274, log: false, logMean: 2.5132752198435897, logSd: 0.33254380041860476, fallback: false },
    global: { n: 814, mean: 11.502450982800983, sd: 4.514476901040672, skew: 0.9516176973175916, log: false, logMean: 2.364015555168172, logSd: 0.4107254450682034, fallback: false },
  },
  beta_glucosidase_activity: {
    coarse: { n: 386, mean: 131.66520699481865, sd: 127.99126688029637, skew: 1.0736214700412716, log: true, logMean: 4.368266720600801, logSd: 1.0543943050897857, fallback: false },
    medium: { n: 361, mean: 171.4730434903047, sd: 154.7861917735986, skew: 1.4134623292396349, log: true, logMean: 4.71452324050141, logSd: 0.98632233575979, fallback: false },
    fine: { n: 67, mean: 143.98043731343287, sd: 165.5301722085706, skew: 1.2904475934757376, log: true, logMean: 4.240369025629413, logSd: 1.2628399177560183, fallback: false },
    global: { n: 814, mean: 150.3332038083538, sd: 144.76983237482023, skew: 1.3304162706109526, log: true, logMean: 4.511300452936226, logSd: 1.058684487906102, fallback: false },
  },
  dehydrogenase_activity: {
    coarse: { n: 386, mean: 36.56051761658031, sd: 49.45665880138512, skew: 3.2661064250173286, log: true, logMean: 2.8998019217529776, logSd: 1.2751727592572684, fallback: false },
    medium: { n: 361, mean: 79.84575983379503, sd: 79.5563637456864, skew: 1.7169208692517548, log: true, logMean: 3.821139775431176, logSd: 1.2144376103026429, fallback: false },
    fine: { n: 67, mean: 49.08349701492537, sd: 70.40821458738979, skew: 3.690702554362143, log: true, logMean: 3.184306179431782, logSd: 1.2761531754985527, fallback: false },
    global: { n: 814, mean: 56.787805159705165, sd: 69.27168177470884, skew: 2.3644772475169082, log: true, logMean: 3.3318224996919326, logSd: 1.323645422774579, fallback: false },
  },
}

export function isCashCndKey(key: string): key is CashCndKey {
  return key in CASH_CND_DIRECTION
}

/** 점수에 쓰는 분포 모수 행: 토성 반영이 켜져 있고 포장 토성을 알면 그 토성군, 아니면 전체. */
export function cashParams(key: CashCndKey, choices: CashChoices, texture?: TextureRecord | null): { group: CashGroup; params: CashCndParams } {
  const group: CashGroup = choices.texture === 'on' && texture ? textureGroup(texture.texture) : 'global'
  return { group, params: CASH_PARAMS[key][group] }
}

/** 한 지표의 CASH v2 점수(0–1). CND 지표는 고정 모수, 화학 네 지표는 문헌 선형 점수. */
export function cashScore(indicator: Pick<FieldIndicator, 'key' | 'literatureSpec'>, value: number, choices: CashChoices, texture?: TextureRecord | null): number {
  const key = indicator.key
  if (isCashCndKey(key)) {
    const { params } = cashParams(key, choices, texture)
    const direction = CASH_CND_DIRECTION[key]
    let z: number
    if (choices.log === 'on' && params.log) {
      // ln(x)는 양수에서만 정의된다: 0 이하는 분포의 왼쪽 끝(Φ = 0)으로 본다.
      if (value <= 0) return direction === 'less' ? 1 : 0
      z = (Math.log(value) - params.logMean) / params.logSd
    } else {
      z = (value - params.mean) / params.sd
    }
    const phi = normalCdf(z)
    return direction === 'less' ? 1 - phi : phi
  }
  const direction = CASH_LINEAR_DIRECTION[key]
  if (!direction || !indicator.literatureSpec) throw new Error(`CASH v2 점수 대상이 아닌 지표입니다: ${key}`)
  return scoreValue(value, direction, indicator.literatureSpec, 'linear')
}

export function cashSettings(data: ShiFields, choices: CashChoices = CASH_DEFAULT, previousSettings?: ShiSettings, allowUploaded = false): ShiSettings {
  if (!allowUploaded && (!data.referenceVersion?.startsWith('밭 ') || data.rawValues.length !== 814 || !data.indicators.some((i) => i.key === 'beta_glucosidase_activity'))) throw new Error('CASH v2 프리셋은 제공 자료 밭 전용(814포장)입니다.')
  const missing = Object.keys(NIAS_WEIGHTS).filter((key) => {
    const ind = data.indicators.find((item) => item.key === key)
    return !ind || (key in CASH_LINEAR_DIRECTION && !ind.literatureSpec)
  })
  if (missing.length) throw new Error(`CASH v2 프리셋에 필요한 지표가 없습니다: ${missing.join(', ')}`)
  const basis = defaultBasisChoices(data)
  const specs = defaultSpecs(data)
  const included = data.indicators.map((ind, index) => {
    if (!(ind.key in NIAS_WEIGHTS)) return false
    if (ind.key in CASH_LINEAR_DIRECTION) {
      specs[index] = { ...ind.literatureSpec! }
      basis[index] = 'literature'
    } else {
      basis[index] = 'cohort'
    }
    return true
  })
  return { included, basis, specs, weighting: choices.weights === 'fixed' ? 'fixed' : 'equal', integration: 'additive', gradeCuts: [...DEFAULT_GRADE_CUTS],
    curve: 'cnd', curveOverrides: data.indicators.map((ind) => ind.key in CASH_LINEAR_DIRECTION ? 'linear' : null),
    preset: 'cash-v2', cashChoices: { ...choices }, previousSettings, weightingSemanticsVersion: 'selected-set-v2' }
}

export function updateCashChoice(data: ShiFields, settings: ShiSettings, key: keyof CashChoices, value: string): ShiSettings {
  return cashSettings(data, { ...CASH_DEFAULT, ...settings.cashChoices, [key]: value } as CashChoices, settings.previousSettings)
}

export function cashDiffers(choices: CashChoices | undefined): boolean {
  return Object.keys(CASH_DEFAULT).some((key) => choices?.[key as keyof CashChoices] !== CASH_DEFAULT[key as keyof CashChoices])
}

/** 프리셋의 취약 지표 기준: CASH v2는 40점 미만, 농과원은 세부 선택(C)을 따른다. */
export function presetWeakScore(score: number, settings: ShiSettings): boolean {
  return settings.preset === 'cash-v2' ? score < 40 : weakScore(score, settings.niasChoices)
}

/** 화면에 적는 프리셋 이름(프리셋이 아니면 null). */
export function presetName(settings: ShiSettings): string | null {
  return settings.preset === 'cash-v2' ? CASH_NAME : settings.preset === 'nias-absolute' ? 'v1 + EC·BD 절대기준 · 2025-07 기준' : settings.preset === 'nias-v1' ? NIAS_NAME : null
}

/** 프리셋 기본값과 다른 세부 선택인가. */
export function presetDiffers(settings: ShiSettings): boolean {
  return settings.preset === 'cash-v2' ? cashDiffers(settings.cashChoices) : settings.preset === 'nias-v1' ? niasDiffers(settings.niasChoices) : false
}

const GROUP_LABEL: Record<CashGroup, string> = { coarse: '조립질', medium: '중간질', fine: '세립질', global: '전체' }

/** 지표 하나의 점수 방식 설명(예: '로그 CND · 조립질 분포', '문헌 선형'). */
export function cashScoreLabel(key: string, choices: CashChoices, texture?: TextureRecord | null): string {
  if (!isCashCndKey(key)) return '문헌 선형'
  const { group, params } = cashParams(key, choices, texture)
  return `${choices.log === 'on' && params.log ? '로그 CND' : 'CND'} · ${GROUP_LABEL[group]} 분포`
}
