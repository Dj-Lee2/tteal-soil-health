import { escapeCsvCell } from './csv-cell'
// Saved "평가체계(framework)" = one bundle of the 5-stage choices, plus helpers to
// summarize each stage for the step-by-step comparison matrix (PRD §7-B). Frameworks are
// persisted in the browser so a researcher can save several and compare them side by side.

import {
  basisLabel,
  computeShi,
  defaultBasisChoices,
  defaultSpecs,
  specForBasis,
  DEFAULT_GRADE_CUTS,
  type CurveFamily,
  type IndicatorSpec,
  type ShiFields,
  type ShiResult,
  type ShiSettings,
  type WeightingKey,
  type IntegrationKey,
} from './shi-recompute'
import { parseMdsSelectionProvenance, type AppliedMdsSelection } from './mds-selection'
import { CASH_CHOICES } from './cash-preset'
import { isFrameworkBinding, isRecord, isStoredIndicatorFit, matchesFrameworkBinding, type FrameworkBinding } from './framework-storage-validation'

export interface SavedFramework {
  schemaVersion?: 'shi-framework-v2'
  calculationVersion?: 'selected-set-weighting-v2'
  sourceSha256?: string
  binding?: FrameworkBinding
  id: string
  name: string
  settings: ShiSettings
  appliedMds?: AppliedMdsSelection | null
  savedAt?: string
}

const STORAGE_KEY = 'shi.frameworks.v2'
const LEGACY_STORAGE_KEY = 'shi.frameworks.v1'

export function frameworksKey(system: string): string {
  return system === 'upland' ? STORAGE_KEY : `shi.frameworks.${system}.v2`
}

export function legacyFrameworksKey(system: string): string {
  return system === 'upland' ? LEGACY_STORAGE_KEY : `shi.frameworks.${system}.v1`
}

export function hasLegacyFrameworks(system: string): boolean {
  try {
    const raw = globalThis.localStorage?.getItem(legacyFrameworksKey(system))
    if (!raw) return false
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) && parsed.length > 0
  } catch {
    return false
  }
}

const SETTINGS_WEIGHTINGS = new Set<WeightingKey>(['fixed', 'equal', 'domain_balanced', 'commonality', 'variance_ratio', 'repca', 'entropy', 'critic'])
const SETTINGS_INTEGRATIONS = new Set<IntegrationKey>(['additive', 'nemerow', 'area'])
const SETTINGS_CURVES = new Set<CurveFamily>(['step', 'linear', 'nonlinear', 'cnd', 'aicc'])

function finiteSpec(value: unknown): value is IndicatorSpec {
  if (!value || typeof value !== 'object') return false
  const spec = value as Record<string, unknown>
  if (!['lower', 'upper', 'optLow', 'optHigh'].every((key) => typeof spec[key] === 'number' && Number.isFinite(spec[key]))) return false
  if (spec.steps !== undefined && (!Array.isArray(spec.steps) || spec.steps.length !== 5 || !spec.steps.every((v) => typeof v === 'number' && Number.isFinite(v)))) return false
  if (spec.stepRanges !== undefined && (!isRecord(spec.stepRanges) || Object.entries(spec.stepRanges).some(([points, ranges]) => !['20','40','60','80','100'].includes(points) || !Array.isArray(ranges) || !ranges.every((pair) => Array.isArray(pair) && pair.length === 2 && pair.every((v) => typeof v === 'number' && Number.isFinite(v)) && pair[0] <= pair[1])))) return false
  return true
}

export function isVersionedShiSettings(value: unknown, allowEmptySelection = false): value is ShiSettings {
  if (!value || typeof value !== 'object') return false
  const settings = value as Record<string, unknown>
  if (settings.weightingSemanticsVersion !== 'selected-set-v2') return false
  if (settings.previousSettings !== undefined && (!isRecord(settings.previousSettings) || !isVersionedShiSettings(settings.previousSettings))) return false
  if (settings.preset !== undefined && settings.preset !== 'nias-v1' && settings.preset !== 'cash-v2' && settings.preset !== 'nias-absolute') return false
  if (settings.niasChoices !== undefined) {
    if (!isRecord(settings.niasChoices)) return false
    const choices = settings.niasChoices as Record<string, unknown>
    const allowed = { source: ['figure1','recalculated'], lower: ['figure1','symmetric'], weak: ['lte40','lt40','lte20'], potassium: ['figure1','optimum'], texture: ['off','nrcs'], grades: ['document','site'] }
    if (Object.entries(allowed).some(([key, values]) => !values.includes(choices[key] as string))) return false
  }
  if ((settings.preset === 'nias-v1' || settings.preset === 'nias-absolute') && (settings.weighting !== 'fixed' || settings.curve !== 'step' || !settings.niasChoices)) return false
  if (settings.cashChoices !== undefined) {
    if (!isRecord(settings.cashChoices) || settings.preset !== 'cash-v2') return false
    const choices = settings.cashChoices as Record<string, unknown>
    if (Object.entries(CASH_CHOICES).some(([key, choice]) => !choice.options.some(([value]) => value === choices[key]))) return false
  }
  if (settings.preset === 'cash-v2') {
    const choices = settings.cashChoices as Record<string, unknown> | undefined
    if (!choices || settings.niasChoices !== undefined || settings.curve !== 'cnd' || settings.integration !== 'additive'
      || settings.weighting !== (choices.weights === 'fixed' ? 'fixed' : 'equal')) return false
  }
  if (!Array.isArray(settings.included) || settings.included.length === 0
    || !settings.included.every((entry) => typeof entry === 'boolean')
    || (!allowEmptySelection && !settings.included.some(Boolean))) return false
  const count = settings.included.length
  if (!SETTINGS_WEIGHTINGS.has(settings.weighting as WeightingKey)) return false
  if (!SETTINGS_INTEGRATIONS.has(settings.integration as IntegrationKey)) return false
  if (!Array.isArray(settings.gradeCuts) || settings.gradeCuts.length !== 4
    || !settings.gradeCuts.every((cut) => typeof cut === 'number' && Number.isFinite(cut))) return false
  const cuts = settings.gradeCuts as number[]
  if (cuts.some((cut) => cut <= 0 || cut >= 100) || cuts.some((cut, index) => index > 0 && cut <= cuts[index - 1])) return false
  if (!Array.isArray(settings.basis) || settings.basis.length !== count
    || !settings.basis.every((basis) => basis === 'literature' || basis === 'cohort')) return false
  if (!Array.isArray(settings.specs) || settings.specs.length !== count || !settings.specs.every(finiteSpec)) return false
  if (settings.curve !== undefined && !SETTINGS_CURVES.has(settings.curve as CurveFamily)) return false
  if (settings.curveOverrides !== undefined) {
    if (!Array.isArray(settings.curveOverrides) || settings.curveOverrides.length !== count
      || !settings.curveOverrides.every((curve) => curve === null || SETTINGS_CURVES.has(curve as CurveFamily))) return false
  }
  if (settings.aiccFits !== undefined && (!Array.isArray(settings.aiccFits) || settings.aiccFits.length !== count
    || !settings.aiccFits.every((fit) => isStoredIndicatorFit(fit)))) return false

  const rawOverrides = settings.weightOverrides
  if (rawOverrides !== undefined && (!rawOverrides || typeof rawOverrides !== 'object')) return false
  const overrides = rawOverrides as Record<string, unknown> | undefined
  const validOverride = (key: 'commonality' | 'variance_ratio'): boolean => {
    const vector = overrides?.[key]
    return Array.isArray(vector) && vector.length === count
      && vector.every((entry) => typeof entry === 'number' && Number.isFinite(entry) && entry >= 0)
  }
  if (overrides?.commonality !== undefined && !validOverride('commonality')) return false
  if (overrides?.variance_ratio !== undefined && !validOverride('variance_ratio')) return false
  if (settings.weighting === 'commonality' || settings.weighting === 'variance_ratio') {
    if (!validOverride(settings.weighting)) return false
    const vector = overrides?.[settings.weighting] as number[]
    if (!(vector.reduce((sum, weight, index) => sum + ((settings.included as boolean[])[index] ? weight : 0), 0) > 0)) return false
  }
  return true
}

export function isAppliedMdsSelection(value: unknown): value is AppliedMdsSelection | null | undefined {
  if (value === null || value === undefined) return true
  if (!value || typeof value !== 'object') return false
  const applied = value as Record<string, unknown>
  return typeof applied.method === 'string'
    && Number.isInteger(applied.matched)
    && (applied.matched as number) >= 0
    && Array.isArray(applied.dropped)
    && applied.dropped.every((entry) => typeof entry === 'string')
    && (applied.weighting === undefined || SETTINGS_WEIGHTINGS.has(applied.weighting as WeightingKey))
    && parseMdsSelectionProvenance(applied.provenance) !== null
}

export function hasConsistentPcaWeighting(settings: ShiSettings, applied: AppliedMdsSelection | null | undefined): boolean {
  if (settings.preset) {
    // 내장 평가체계는 선발 기록을 쓰지 않는다. 남아 있는 기록은 돌아갈 현행 설정(previousSettings)의 것이다.
    if (settings.weightOverrides !== undefined) return false
    return settings.previousSettings ? hasConsistentPcaWeighting(settings.previousSettings, applied) : !applied
  }
  const commonality = settings.weightOverrides?.commonality
  const varianceRatio = settings.weightOverrides?.variance_ratio
  if (applied?.provenance.methodKey === 'pca') {
    return Array.isArray(commonality) && commonality.length === settings.included.length
      && Array.isArray(varianceRatio) && varianceRatio.length === settings.included.length
  }
  const usesPcaWeighting = settings.weighting === 'commonality' || settings.weighting === 'variance_ratio'
  return !usesPcaWeighting && settings.weightOverrides === undefined
}

export function isSavedFramework(value: unknown): value is SavedFramework {
  if (!isRecord(value)) return false
  return value.schemaVersion === 'shi-framework-v2'
    && value.calculationVersion === 'selected-set-weighting-v2'
    && typeof value.sourceSha256 === 'string' && value.sourceSha256.length > 0
    && typeof value.id === 'string' && value.id.length > 0
    && typeof value.name === 'string'
    && isVersionedShiSettings(value.settings)
    && isAppliedMdsSelection(value.appliedMds)
    && hasConsistentPcaWeighting(value.settings, value.appliedMds)
    && (!value.appliedMds || value.appliedMds.provenance.sourceSha256 === value.sourceSha256)
    && (value.binding === undefined || (isFrameworkBinding(value.binding)
      && value.binding.sourceSha256 === value.sourceSha256
      && value.binding.indicatorKeys.length === value.settings.included.length))
}

// Old source-only records remain readable/retained but cannot establish reference/order
// compatibility. New saves bind these explicitly without changing keys/calculation rules.
export function isCompatibleFramework(framework: SavedFramework, data: ShiFields): boolean {
  return isSavedFramework(framework) && framework.sourceSha256 === data.sourceSha256
    && matchesFrameworkBinding(framework.binding, data)
}

export interface FrameworksSnapshot {
  frameworks: SavedFramework[]
  notice: string | null
}

export function readFrameworkSnapshot(storageKey: string = STORAGE_KEY): FrameworksSnapshot {
  const storage = globalThis.localStorage
  if (!storage) throw new Error('브라우저 저장소를 사용할 수 없습니다.')
  const raw = storage.getItem(storageKey)
  if (raw === null) return { frameworks: [], notice: null }
  const parsed: unknown = JSON.parse(raw)
  if (!Array.isArray(parsed)) throw new Error('평가체계 목록을 읽을 수 없습니다.')
  const frameworks = parsed.filter(isSavedFramework)
  return {
    frameworks,
    notice: frameworks.length === parsed.length ? null : '불러올 수 없는 저장 평가체계가 있습니다.',
  }
}

export function loadFrameworksWithNotice(storageKey: string = STORAGE_KEY): FrameworksSnapshot {
  try {
    return readFrameworkSnapshot(storageKey)
  } catch {
    return { frameworks: [], notice: '저장된 평가체계를 확인할 수 없습니다. 기존 저장 내용은 변경하지 않았습니다. 브라우저 저장소 설정을 확인해 주세요.' }
  }
}

export function loadFrameworks(storageKey: string = STORAGE_KEY): SavedFramework[] {
  return loadFrameworksWithNotice(storageKey).frameworks
}

export function persistFrameworks(list: SavedFramework[], storageKey: string = STORAGE_KEY): void {
  if (!list.every(isSavedFramework)) throw new Error('평가체계 저장 내용이 올바르지 않습니다.')
  const storage = globalThis.localStorage
  if (!storage) throw new Error('브라우저 저장소를 사용할 수 없습니다.')
  const raw = storage.getItem(storageKey)
  const previous: unknown = raw === null ? [] : JSON.parse(raw)
  // Never overwrite an unreadable document. Malformed records in a readable list stay
  // at the original key, isolated by the decoder, even on save/rename/delete.
  if (!Array.isArray(previous)) throw new Error('이전 저장 내용을 보존하기 위해 저장을 중단했습니다.')
  const encoded = JSON.stringify([...previous.filter((entry) => !isSavedFramework(entry)), ...list])
  storage.setItem(storageKey, encoded)
  if (storage.getItem(storageKey) !== encoded) throw new Error('저장 내용을 확인할 수 없습니다.')
}

export function makeFrameworkId(seed: number): string {
  return `fw-${seed.toString(36)}`
}

const WEIGHTING_LABEL: Record<WeightingKey, string> = {
  fixed: '고정 가중치(재-PCA, 2025-07 기준)',
  equal: '균등',
  domain_balanced: '영역균형',
  commonality: '공통성',
  variance_ratio: '분산비율',
  repca: 'PCA 가중',
  entropy: '엔트로피',
  critic: 'CRITIC',
}
const INTEGRATION_LABEL: Record<IntegrationKey, string> = { additive: '단순가법', nemerow: 'Nemerow', area: '면적법' }
const CURVE_LABEL: Record<CurveFamily, string> = { step: '계단형', linear: '선형', nonlinear: '비선형 시그모이드', cnd: 'CND', aicc: 'AICc 자동선발' }

export interface StageSummary {
  indicators: string
  excluded: string[]
  curve: string
  scoring: string
  weighting: string
  integration: string
  grades: string
}

function sameSpec(a: IndicatorSpec, b: IndicatorSpec): boolean {
  return a.lower === b.lower && a.upper === b.upper && a.optLow === b.optLow && a.optHigh === b.optHigh
}

export function summarizeStages(data: ShiFields, settings: ShiSettings): StageSummary {
  const total = data.indicators.length
  const includedCount = settings.included.filter(Boolean).length
  const excluded = data.indicators.filter((_, i) => !settings.included[i]).map((ind) => ind.displayName)

  let literature = 0
  let cohort = 0
  let tuned = 0
  settings.included.forEach((on, i) => {
    if (!on) return
    if (settings.basis[i] === 'literature') literature += 1
    else cohort += 1
    if (!sameSpec(settings.specs[i], specForBasis(data.indicators[i], settings.basis[i]))) tuned += 1
  })
  const scoring = `${basisLabel('literature')} ${literature} · ${basisLabel('cohort')} ${cohort}${tuned > 0 ? ` · 임계값 조정 ${tuned}` : ''}`

  // Card-level curve overrides that actually diverge from the global family (included only).
  const globalCurve = settings.curve ?? 'linear'
  const overridden = settings.included.filter(
    (on, i) => on && settings.curveOverrides?.[i] != null && settings.curveOverrides[i] !== globalCurve,
  ).length

  return {
    indicators: `${includedCount} / ${total}`,
    excluded,
    curve: `${CURVE_LABEL[globalCurve]}${overridden > 0 ? ` · 지표별 ${overridden}` : ''}`,
    scoring,
    weighting: settings.integration === 'additive' ? WEIGHTING_LABEL[settings.weighting] : '해당 없음',
    integration: INTEGRATION_LABEL[settings.integration],
    grades: `0 · ${settings.gradeCuts.join(' · ')} · 100`,
  }
}

export interface FrameworkResult {
  framework: SavedFramework
  stages: StageSummary
  result: ShiResult
}

export function evaluateFramework(data: ShiFields, framework: SavedFramework): FrameworkResult {
  return {
    framework,
    stages: summarizeStages(data, framework.settings),
    result: computeShi(data, framework.settings),
  }
}

export function topGrade(result: ShiResult): string {
  let best = result.grades[0]
  for (const grade of result.grades) if (grade.count > best.count) best = grade
  return `${best.label} ${best.count}`
}

// 이원 분해: 지수를 절대기준(문헌) 지표와 상대기준(관측 기준분포) 지표의 평균으로 나눠 본다.
// 두 그룹은 값의 의미가 다르므로(좋음의 정도 vs 코호트 내 위치) 참고용 균등 평균으로만 분해한다.
export interface BasisDecomposition {
  literature: { count: number; mean: number } | null
  cohort: { count: number; mean: number } | null
}

export function basisDecomposition(result: ShiResult, settings: ShiSettings): BasisDecomposition {
  const groups = { literature: [] as number[], cohort: [] as number[] }
  result.indicators.forEach((ind, i) => {
    if (!ind.included) return
    groups[settings.basis[i] === 'literature' ? 'literature' : 'cohort'].push(ind.meanScore * 100)
  })
  const summarize = (scores: number[]) =>
    scores.length === 0 ? null : { count: scores.length, mean: scores.reduce((s, v) => s + v, 0) / scores.length }
  return { literature: summarize(groups.literature), cohort: summarize(groups.cohort) }
}

// ─── 불확실성(2단계): 표본 재표집 부트스트랩 ──────────────────────────────────
// 결정론적 난수(mulberry32) — 시드가 같으면 같은 재표집을 내므로 화면·테스트가 재현된다.
// Math.random을 쓰지 않는 이유가 여기 있다(같은 SHI에는 항상 같은 CI를 표시해야 한다).
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// 정렬된 배열의 선형보간 백분위 — shi-recompute의 percentile과 같은 규칙을 쓴다.
function percentileSorted(sorted: number[], p: number): number {
  if (sorted.length === 0) return NaN
  const idx = (sorted.length - 1) * p
  const lo = Math.floor(idx)
  const hi = Math.min(lo + 1, sorted.length - 1)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo)
}

export interface MeanCi {
  lo: number
  hi: number
}

// 퍼센타일 부트스트랩 95% 신뢰구간: 표본을 복원추출로 B회 재표집해 각 재표집의 평균을 모으고
// 그 2.5·97.5백분위를 구간으로 돌려준다. 표본이 클수록 재표집 평균의 산포가 줄어 구간이
// 좁아지고, 상수 배열이면 모든 재표집 평균이 같아 폭이 0이다. 이 구간은 표본 재표집의 통계적
// 불확실성만 반영하며 측정오차·기준 선택의 불확실성은 포함하지 않는다.
export function bootstrapMeanCi(values: number[], b = 1000, seed = 1): MeanCi {
  const n = values.length
  if (n === 0) return { lo: NaN, hi: NaN }
  const rng = mulberry32(seed)
  const means = new Array<number>(b)
  for (let r = 0; r < b; r += 1) {
    let sum = 0
    for (let i = 0; i < n; i += 1) sum += values[Math.floor(rng() * n)]
    means[r] = sum / n
  }
  means.sort((x, y) => x - y)
  return { lo: percentileSorted(means, 0.025), hi: percentileSorted(means, 0.975) }
}

/**
 * 층화 부트스트랩 평균 CI — 권역(층) 안에서만 복원추출한다. 표본이 권역별로 정해진 수만큼 뽑혔으므로
 * 층 구성을 고정한 채 재표집하는 것이 설계에 맞다(2026-11-13 연구자 결정). 추정량은 표본 평균 Σ n_h ȳ_h / N.
 * 층이 하나뿐이면 단순 부트스트랩과 같다.
 */
export function stratifiedBootstrapMeanCi(values: number[], strata: string[], b = 1000, seed = 1, clusters?: readonly number[] | null): MeanCi {
  const n = Math.min(values.length, strata.length)
  if (n === 0) return { lo: NaN, hi: NaN }
  const groups = new Map<string, number[]>()
  for (let i = 0; i < n; i += 1) {
    const g = groups.get(strata[i])
    if (g) g.push(i)
    else groups.set(strata[i], [i])
  }
  const parts = [...groups.values()].map((rows) => resamplingUnits(rows, values, clusters))
  const rng = mulberry32(seed)
  const means = new Array<number>(b)
  for (let r = 0; r < b; r += 1) {
    let sum = 0
    let count = 0
    for (const units of parts) {
      for (let i = 0; i < units.length; i += 1) {
        const unit = units[Math.floor(rng() * units.length)]
        sum += unit.sum
        count += unit.n
      }
    }
    means[r] = sum / count
  }
  means.sort((x, y) => x - y)
  return { lo: percentileSorted(means, 0.025), hi: percentileSorted(means, 0.975) }
}

interface ResamplingUnit { sum: number; n: number }

/**
 * 한 층(권역) 안의 재표집 단위. clusters가 없으면 포장 하나가 한 단위다(값을 넣은 순서 그대로).
 * clusters(행마다 시군 같은 묶음 번호)가 있으면 묶음을 통째로 한 단위로 삼는다 — 같은 묶음의 포장은
 * 서로 닮기 쉬워 포장 단위로 뽑으면 구간이 좁게 나온다. 묶음 크기가 달라 평균은 Σ합/Σ포장 수(비추정)다.
 * 묶음이 2개 미만인 층은 묶음 재표집의 폭이 0이 되므로 포장 단위로 되돌린다.
 */
function resamplingUnits(rows: readonly number[], values: readonly number[], clusters?: readonly number[] | null): ResamplingUnit[] {
  const fields = rows.map((row) => ({ sum: values[row], n: 1 }))
  if (!clusters) return fields
  const byCluster = new Map<number, ResamplingUnit>()
  for (const row of rows) {
    const unit = byCluster.get(clusters[row])
    if (unit) { unit.sum += values[row]; unit.n += 1 } else byCluster.set(clusters[row], { sum: values[row], n: 1 })
  }
  return byCluster.size >= 2 ? [...byCluster.values()] : fields
}

/** 시군 같은 묶음 번호가 행 수와 맞고 실제로 포장을 묶는지(묶음 수 < 행 수). 아니면 묶음 재표집을 쓸 수 없다. */
export function usableClusters(clusters: readonly number[] | null | undefined, rowCount: number): boolean {
  return Boolean(clusters && rowCount > 0 && clusters.length === rowCount && new Set(clusters).size < rowCount)
}

// 권역별 지수 CI: 필드 정렬 지수(result.indices)를 필드 정렬 권역명(regions)으로 묶어 각 권역의
// 평균 CI를 계산한다. 권역 n이 작으면 재표집 평균 산포가 커져 그 권역 CI가 넓어진다 —
// 좁은 표본에서 권역 평균을 얼마나 신뢰할 수 있는지를 폭 자체가 말해 준다. 시드는 권역 순서로
// 고정해 결정론을 유지한다.
export function regionMeanCis(result: ShiResult, regions: string[], b = 1000, clusters?: readonly number[] | null): Map<string, MeanCi> {
  const groups = new Map<string, number[]>()
  result.indices.forEach((_, f) => {
    const region = regions[f]
    if (region === undefined) return
    const arr = groups.get(region)
    if (arr) arr.push(f)
    else groups.set(region, [f])
  })
  const cis = new Map<string, MeanCi>()
  let seed = 1
  for (const [region, rows] of groups) {
    const values = rows.map((f) => result.indices[f])
    cis.set(region, clusters
      ? stratifiedBootstrapMeanCi(values, values.map(() => region), b, seed, rows.map((f) => clusters[f]))
      : bootstrapMeanCi(values, b, seed))
    seed += 1
  }
  return cis
}

// 등급 경계 여유: 어떤 등급 경계(gradeCuts)와도 ±margin점 이내인 필지 수. 작은 점수 변화로
// 등급이 바뀔 수 있는 포장의 개수이며, 한 필지가 두 경계에 동시에 걸쳐도 한 번만 센다.
export function boundaryMarginCount(indices: number[], cuts: number[], margin = 2): number {
  return indices.reduce(
    (count, v) => (cuts.some((c) => Math.abs(v - c) <= margin) ? count + 1 : count),
    0,
  )
}

// ⑤ 검증 지표 (논문): 민감도 SI = 권역 지수 최대/최소 비 (클수록 판별력 우수).
// 반올림 전 권역 평균을 쓴다(11-13). 비(ratio)라 지수 척도에 의존한다 — 통합 방법이 다르면 직접 비교하지 않는다.
export function sensitivityIndex(result: ShiResult): number {
  const means = result.regional.map((r) => r.meanExact ?? r.mean).filter((m) => m > 0)
  if (means.length < 2) return NaN
  return Math.max(...means) / Math.min(...means)
}

/**
 * 권역 판별력 ε² — Kruskal–Wallis H의 효과크기 ε² = H / (n − 1) (Tomczak & Tomczak 2014; 동순위 보정 H).
 * 순위만 쓰므로 단조변환에 불변 — 통합 방법·척도가 달라도 권역 구별력을 같은 잣대로 비교할 수 있다(11-13 연구자 결정).
 * 0이면 권역 간 차이 없음, 1이면 권역이 지수 순위를 완전히 가른다. 권역이 2개 미만이거나 지수 변동이 없으면 NaN.
 */
export function regionalEpsilonSquared(indices: number[], regions: string[]): number {
  const n = Math.min(indices.length, regions.length)
  if (n < 3) return NaN
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => indices[a] - indices[b])
  const ranks = new Array<number>(n)
  let tieTerm = 0
  for (let i = 0; i < n;) {
    let j = i
    while (j + 1 < n && indices[order[j + 1]] === indices[order[i]]) j += 1
    const rank = (i + j) / 2 + 1
    for (let k = i; k <= j; k += 1) ranks[order[k]] = rank
    const t = j - i + 1
    tieTerm += t * t * t - t
    i = j + 1
  }
  const groups = new Map<string, { sum: number; n: number }>()
  for (let i = 0; i < n; i += 1) {
    const g = groups.get(regions[i]) ?? { sum: 0, n: 0 }
    g.sum += ranks[i]
    g.n += 1
    groups.set(regions[i], g)
  }
  if (groups.size < 2) return NaN
  const correction = 1 - tieTerm / (n * n * n - n)
  if (correction <= 0) return NaN
  let between = 0
  for (const g of groups.values()) between += (g.sum * g.sum) / g.n
  const h = ((12 / (n * (n + 1))) * between - 3 * (n + 1)) / correction
  return Math.min(1, Math.max(0, h / (n - 1)))
}

// R² = 두 지수의 단순회귀 설명력 = 피어슨 상관의 제곱.
export function rSquared(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length)
  if (n < 2) return NaN
  let ma = 0
  let mb = 0
  for (let i = 0; i < n; i += 1) {
    ma += a[i]
    mb += b[i]
  }
  ma /= n
  mb /= n
  let cov = 0
  let va = 0
  let vb = 0
  for (let i = 0; i < n; i += 1) {
    const da = a[i] - ma
    const db = b[i] - mb
    cov += da * db
    va += da * da
    vb += db * db
  }
  if (va === 0 || vb === 0) return NaN
  const r = cov / Math.sqrt(va * vb)
  return r * r
}

// TDS(전체지표) 기준 지수: 모든 후보 지표를 등가·단순가법·기본 점수기준으로 통합한 지수.
export function tdsReference(data: ShiFields): ShiResult {
  return computeShi(data, {
    included: data.indicators.map(() => true),
    weighting: 'equal',
    integration: 'additive',
    gradeCuts: [...(data.gradeCutsDefault.length === 4 ? data.gradeCutsDefault : DEFAULT_GRADE_CUTS)],
    basis: defaultBasisChoices(data),
    specs: defaultSpecs(data),
  })
}

// 권역 최고·최저 지수를 한 셀 문자열로. 비교 매트릭스와 내보내기가 같은 값을 쓴다.
export function regionExtremes(result: ShiResult): string {
  const r = result.regional
  if (r.length === 0) return '—'
  const hi = r[0]
  const lo = r[r.length - 1]
  return `${hi.region} ${hi.mean.toFixed(1)} · ${lo.region} ${lo.mean.toFixed(1)}`
}

export const EPSILON_LABEL = '5 권역 판별력 ε²'

// 비교 매트릭스의 단계 행(②–등급). 화면 렌더와 내보내기가 같은 정의를 공유한다.
export const COMPARE_ROWS: { key: string; label: string; value: (fr: FrameworkResult) => string }[] = [
  { key: 'indicators', label: '2 지표 선발', value: (fr) => fr.stages.indicators },
  { key: 'curve', label: '3 점수 함수', value: (fr) => fr.stages.curve },
  { key: 'scoring', label: '3 점수 기준', value: (fr) => fr.stages.scoring },
  { key: 'weighting', label: '4 가중', value: (fr) => fr.stages.weighting },
  { key: 'integration', label: '4 통합', value: (fr) => fr.stages.integration },
  { key: 'grades', label: '등급 구간', value: (fr) => fr.stages.grades },
  { key: 'shi', label: 'SHI 평균', value: (fr) => fr.result.overall.mean.toFixed(1) },
  { key: 'top', label: '최다 등급', value: (fr) => topGrade(fr.result) },
  { key: 'region', label: '권역 최고·최저', value: (fr) => regionExtremes(fr.result) },
]

// 화면에 보이는 비교 매트릭스 그대로를 헤더+행 격자로. si/r2는 columns와 같은 순서로 정렬됨.
export function buildCompareGrid(
  columns: FrameworkResult[],
  si: number[],
  r2: number[],
  epsilon?: number[],
): { headers: string[]; rows: string[][] } {
  const headers = ['단계', ...columns.map((col) => col.framework.name)]
  const num = (v: number, digits: number) => (Number.isFinite(v) ? v.toFixed(digits) : '—')
  const rows = COMPARE_ROWS.map((row) => [row.label, ...columns.map((col) => row.value(col))])
  rows.push(['5 민감도 SI', ...si.map((v) => num(v, 2))])
  if (epsilon) rows.push([EPSILON_LABEL, ...epsilon.map((v) => num(v, 3))])
  rows.push(['5 R² vs TDS', ...r2.map((v) => num(v, 3))])
  return { headers, rows }
}

export function gridToCsv(headers: string[], rows: string[][]): string {
  return [headers, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n') + '\r\n'
}

// 자기설명형 JSON: columns 순서 배열 + 각 단계 행의 values(같은 순서). 이름 중복에도 안전하도록 배열.
export function gridToJson(headers: string[], rows: string[][]): string {
  const [, ...columns] = headers
  const payload = {
    kind: 'shi-framework-compare',
    columns,
    rows: rows.map(([stage, ...values]) => ({ stage, values })),
  }
  return JSON.stringify(payload, null, 2) + '\n'
}
