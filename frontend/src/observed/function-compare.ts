import { gridToCsv } from './shi-frameworks'
import { absoluteSettings } from './absolute-preset'
import { cashSettings, isCashCndKey } from './cash-preset'
import { NIAS_WEIGHTS, niasSettings } from './nias-preset'
import { computeShi, defaultBasisChoices, defaultSpecs, normalCdf, scoreMatrix, scoreValue, scoringSpec, type CurveDirection, type FieldIndicator, type ShiFields, type ShiSettings } from './shi-recompute'
import { bulkDensitySpec, textureGroup, type SoilTexture, type TextureRecord } from './soil-texture'
import { gradeAgreement, spearman, summarizeIndices, type IndexSummary } from './validation'

export type CompareCurve = 'step' | 'linear' | 'cnd' | 'log-cnd'
export type CompareBasis = 'literature' | 'cohort' | 'texture'
export type WeakRule = 'lte40' | 'lt40' | 'lte20'
export type ComparePreset = 'nias-v1' | 'nias-absolute' | 'cash-v2' | 'current-ten'
export interface CompareRule { curve: CompareCurve; basis: CompareBasis }
export interface CompareConfig { id: string; name: string; preset?: ComparePreset; basePreset?: ComparePreset; rules: Record<string, CompareRule>; weighting: 'equal' | 'fixed'; weak: WeakRule }
export interface CompareResult { config: CompareConfig; settings: ShiSettings | null; indices: number[]; grades: number[]; summary: IndexSummary; scores: number[][]; meanScores: number[]; weakRates: number[]; weakPerPlot: number; noWeakRate: number; regional: { name: string; mean: number }[] }

export const TEN_KEYS = Object.keys(NIAS_WEIGHTS)
export function defaultCompareConfigs(reference: ShiFields): CompareConfig[] {
  const nias = niasSettings(reference)
  const absolute = absoluteSettings(reference)
  const cash = cashSettings(reference)
  const defaults: { preset: ComparePreset; name: string; settings: ShiSettings; weak: WeakRule }[] = [
    { preset: 'nias-v1', name: '농과원 문서안 v1', settings: nias, weak: 'lte40' },
    { preset: 'nias-absolute', name: 'v1 + EC·BD 절대기준', settings: absolute, weak: 'lte40' },
    { preset: 'cash-v2', name: 'CASH v2', settings: cash, weak: 'lt40' },
  ]
  return [...defaults.map(({ preset, name, settings, weak }) => ({ id: preset, name, preset, basePreset: preset, weak, weighting: settings.weighting as 'equal' | 'fixed', rules: Object.fromEntries(reference.indicators.filter((i) => TEN_KEYS.includes(i.key)).map((ind) => {
    const idx = reference.indicators.indexOf(ind)
    const originalCurve = settings.curveOverrides?.[idx] ?? settings.curve ?? 'linear'
    const curve: CompareCurve = preset === 'nias-absolute' && ind.key === 'bulk_density' ? 'linear' : originalCurve === 'step' ? 'step' : originalCurve === 'cnd' ? 'cnd' : 'linear'
    const basis: CompareBasis = curve === 'step' ? 'cohort' : preset === 'cash-v2' && isCashCndKey(ind.key) ? 'texture' : settings.basis[idx]
    return [ind.key, { curve, basis }]
  })) as CompareConfig['rules'] })),
  { id: 'current-ten', name: '10개 지표 · 현행 방식', preset: 'current-ten', basePreset: 'current-ten', weak: 'lt40', weighting: 'equal', rules: Object.fromEntries(reference.indicators.filter((i) => TEN_KEYS.includes(i.key)).map((ind) => [ind.key, { curve: 'linear', basis: ind.defaultBasis }])) as CompareConfig['rules'] }]
}

export function invalidRule(ind: FieldIndicator, rule: CompareRule): string | null {
  if (rule.curve === 'step' && rule.basis !== 'cohort') return '그림 1 계단은 문헌·토성 분포 기준과 결합하지 않습니다.'
  if (rule.curve === 'step' && rule.basis === 'cohort' && !TEN_KEYS.includes(ind.key)) return '그림 1 경계가 없습니다.'
  if (rule.basis === 'literature' && !ind.literatureSpec) return '이 지표에 문헌 절대 기준이 없습니다.'
  if (rule.curve === 'log-cnd' && ind.cohortMin <= 0) return '로그 CND는 양수 지표에만 적용합니다.'
  return null
}

const groupCache = new WeakMap<ShiFields, Map<string, {mean: number; sd: number; p5: number; p95: number}>>()
function frozenGroup(reference: ShiFields, key: string, texture: SoilTexture | undefined, log: boolean) {
  let cache = groupCache.get(reference)
  if (!cache) { cache = new Map(); groupCache.set(reference, cache) }
  const cacheKey = `${key}:${texture ? textureGroup(texture) : 'global'}:${log}`
  const cached = cache.get(cacheKey)
  if (cached) return cached
  const idx = reference.indicators.findIndex((i) => i.key === key)
  const group = texture ? textureGroup(texture) : null
  const values = reference.rawValues.flatMap((row, i) => !group || reference.textures?.[i] && textureGroup(reference.textures[i]!.texture) === group ? [row[idx]] : [])
  const used = values.length >= 30 ? values : reference.rawValues.map((row) => row[idx])
  const arr = log ? used.filter((v) => v > 0).map(Math.log) : used
  const mean = arr.reduce((s, v) => s + v, 0) / arr.length
  const sd = Math.sqrt(arr.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, arr.length - 1))
  const sorted = [...used].sort((a, b) => a - b)
  const at = (p: number) => { const x = (sorted.length - 1) * p; const k = Math.floor(x); return sorted[k] + (sorted[Math.ceil(x)] - sorted[k]) * (x - k) }
  const params = { mean, sd, p5: at(.05), p95: at(.95) }
  cache.set(cacheKey, params)
  return params
}

function ruleScore(ind: FieldIndicator, value: number, rule: CompareRule, texture: TextureRecord | null, reference: ShiFields, step: ShiSettings['specs'][number]): number {
  const direction: CurveDirection = rule.curve === 'step' && ind.key === 'exchangeable_k' ? 'more' : ind.direction
  if (rule.curve === 'step') return scoreValue(value, direction, step, 'step')
  if (rule.basis === 'literature' && ind.key === 'bulk_density' && texture && !(texture.texture === 'clay' && texture.clay === null)) return scoreValue(value, 'less', bulkDensitySpec(texture.texture, texture.clay), 'linear')
  const basis = rule.basis === 'literature' ? 'literature' : 'cohort'
  const group = rule.basis === 'texture' ? texture?.texture : undefined
  if (rule.curve === 'cnd' || rule.curve === 'log-cnd') {
    if (rule.basis === 'literature') {
      const spec = ind.key === 'bulk_density' && texture ? bulkDensitySpec(texture.texture, texture.clay) : ind.literatureSpec!
      if (rule.curve === 'log-cnd') return value <= 0 ? 0 : scoreValue(Math.log(value), direction, { ...spec, lower: Math.log(Math.max(spec.lower, 1e-12)), upper: Math.log(Math.max(spec.upper, 1e-12)), optLow: Math.log(Math.max(spec.optLow, 1e-12)), optHigh: Math.log(Math.max(spec.optHigh, 1e-12)) }, 'cnd')
      return scoreValue(value, direction, spec, 'cnd')
    }
    const params = frozenGroup(reference, ind.key, group, rule.curve === 'log-cnd')
    if (direction === 'optimum') {
      const base = ind.cohortSpec
      const spec = { lower: params.p5, upper: params.p95, optLow: base.optLow, optHigh: base.optHigh }
      if (rule.curve === 'log-cnd') return value <= 0 ? 0 : scoreValue(Math.log(value), direction, { lower: Math.log(Math.max(params.p5, 1e-12)), upper: Math.log(params.p95), optLow: Math.log(Math.max(base.optLow, 1e-12)), optHigh: Math.log(Math.max(base.optHigh, 1e-12)) }, 'cnd')
      return scoreValue(value, direction, spec, 'cnd')
    }
    const z = rule.curve === 'log-cnd' ? value <= 0 ? -Infinity : (Math.log(value) - params.mean) / params.sd : (value - params.mean) / params.sd
    const phi = normalCdf(z)
    return direction === 'less' ? 1 - phi : phi
  }
  if (rule.basis === 'texture') {
    const { p5, p95 } = frozenGroup(reference, ind.key, group, false)
    return scoreValue(value, direction, { lower: p5, upper: p95, optLow: p5, optHigh: p95 }, 'linear')
  }
  return scoreValue(value, direction, scoringSpec(ind, basis, basis === 'literature' ? ind.literatureSpec! : ind.cohortSpec, texture), 'linear')
}

/** Always score against frozen reference metadata, never refit the uploaded measurements. */
export function compareOne(data: ShiFields, reference: ShiFields, config: CompareConfig): CompareResult {
  const indicesByKey = TEN_KEYS.map((key) => data.indicators.findIndex((ind) => ind.key === key))
  if (indicesByKey.some((i) => i < 0)) throw new Error('연구진 확정 지표 10개가 모두 필요합니다.')
  const inds = indicesByKey.map((_, j) => reference.indicators.find((ind) => ind.key === TEN_KEYS[j])!)
  const aligned: ShiFields = { ...data, indicators: inds, rawValues: data.rawValues.map((row) => indicesByKey.map((i) => row[i])) }
  let settings: ShiSettings | null = null
  if (config.preset === 'nias-v1') settings = niasSettings(aligned, undefined, undefined, true)
  else if (config.preset === 'nias-absolute') settings = absoluteSettings(aligned, true)
  else if (config.preset === 'cash-v2') settings = cashSettings(aligned, undefined, undefined, true)
  else if (config.preset === 'current-ten') settings = { included: inds.map(() => true), basis: defaultBasisChoices(aligned), specs: defaultSpecs(aligned), weighting: 'equal', integration: 'additive', gradeCuts: [20,40,60,80], curve: 'linear' }
  let scores: number[][]
  let indices: number[]
  if (settings) {
    scores = scoreMatrix(aligned, settings)
    indices = computeShi(aligned, settings).indices
  } else {
    const steps = niasSettings(aligned, undefined, undefined, true).specs
    const base = config.basePreset === 'nias-v1' ? niasSettings(aligned, undefined, undefined, true) : config.basePreset === 'nias-absolute' ? absoluteSettings(aligned, true) : config.basePreset === 'cash-v2' ? cashSettings(aligned, undefined, undefined, true) : config.basePreset === 'current-ten' ? { included: inds.map(() => true), basis: defaultBasisChoices(aligned), specs: defaultSpecs(aligned), weighting: 'equal' as const, integration: 'additive' as const, gradeCuts: [20,40,60,80], curve: 'linear' as const } : null
    const originalRules = config.basePreset ? defaultCompareConfigs(reference).find((item) => item.preset === config.basePreset)?.rules : undefined
    const weights = config.weighting === 'fixed' ? TEN_KEYS.map((key) => NIAS_WEIGHTS[key]) : TEN_KEYS.map(() => .1)
    for (const ind of inds) {
      const reason = invalidRule(ind, config.rules[ind.key]); if (reason) throw new Error(`${ind.displayName}: ${reason}`)
    }
    const baseline = base ? scoreMatrix(aligned, base) : null
    scores = aligned.rawValues.map((row, f) => row.map((v, j) => originalRules && JSON.stringify(config.rules[inds[j].key]) === JSON.stringify(originalRules[inds[j].key]) && baseline
      ? baseline[f][j] : ruleScore(inds[j], v, config.rules[inds[j].key], aligned.textures?.[f] ?? null, reference, steps[j])))
    indices = scores.map((row) => row.reduce((s, v, j) => s + v * weights[j] * 100, 0))
  }
  const grades = indices.map((v) => [20,40,60,80].filter((cut) => v >= cut - (settings?.preset?.startsWith('nias') || config.basePreset?.startsWith('nias') ? 1e-9 : 0)).length)
  const weak = (v: number) => config.weak === 'lte20' ? v <= .2 + 1e-12 : config.weak === 'lt40' ? v < .4 - 1e-12 : v <= .4 + 1e-12
  const counts = inds.map((_, j) => scores.filter((row) => weak(row[j])).length)
  const regional = [...new Set(data.regions)].map((name) => { const selected = indices.filter((_, i) => data.regions[i] === name); return { name, mean: selected.reduce((s, v) => s + v, 0) / selected.length } })
  return { config, settings, indices, grades, summary: summarizeIndices(indices, grades), scores,
    meanScores: inds.map((_, j) => scores.reduce((s, row) => s + row[j], 0) / scores.length * 100),
    weakRates: counts.map((n) => n / scores.length), weakPerPlot: counts.reduce((s, n) => s + n, 0) / scores.length,
    noWeakRate: scores.filter((row) => row.every((v) => !weak(v))).length / scores.length, regional }
}
export function compareAll(data: ShiFields, reference: ShiFields, configs: CompareConfig[]) {
  if (configs.length < 2 || configs.length > 4) throw new Error('구성은 2~4개를 비교합니다.')
  const rows = configs.map((c) => compareOne(data, reference, c))
  return { rows, correlations: rows.map((a) => rows.map((b) => spearman(a.indices, b.indices))), agreements: rows.map((a) => rows.map((b) => gradeAgreement(a.grades, b.grades).exact)) }
}
export function curveScoreAt(reference: ShiFields, config: CompareConfig, key: string, value: number): number {
  const index = reference.indicators.findIndex((ind) => ind.key === key)
  if (index < 0 || !TEN_KEYS.includes(key)) throw new Error('비교 지표가 아닙니다.')
  const ind = reference.indicators[index]
  const texture = reference.textures?.[0] ?? null
  if (config.preset) {
    const settings = config.preset === 'nias-v1' ? niasSettings(reference) : config.preset === 'nias-absolute' ? absoluteSettings(reference) : config.preset === 'cash-v2' ? cashSettings(reference) : { included: reference.indicators.map((i) => TEN_KEYS.includes(i.key)), basis: defaultBasisChoices(reference), specs: defaultSpecs(reference), weighting: 'equal' as const, integration: 'additive' as const, gradeCuts: [20,40,60,80], curve: 'linear' as const }
    const row = [...reference.rawValues[0]]; row[index] = value
    return scoreMatrix({ ...reference, rawValues: [row], textures: [texture] }, settings)[0][index]
  }
  if (!config.preset && config.basePreset) {
    const original = defaultCompareConfigs(reference).find((item) => item.preset === config.basePreset)
    if (original && JSON.stringify(original.rules[key]) === JSON.stringify(config.rules[key])) return curveScoreAt(reference, { ...config, preset: config.basePreset }, key, value)
  }
  const reason = invalidRule(ind, config.rules[key]); if (reason) throw new Error(reason)
  return ruleScore(ind, value, config.rules[key], texture, reference, niasSettings(reference).specs[index])
}

export function compareCsv(results: ReturnType<typeof compareAll>): string {
  const summary = gridToCsv(
    ['구성', '평균', '중앙값', '등급(낮음→높음)', '취약 지표/포장', '취약 0개 비율'],
    results.rows.map((r) => [r.config.name, String(r.summary.mean), String(r.summary.median), r.summary.grades.join('/'), String(r.weakPerPlot), String(r.noWeakRate)]),
  )
  const plots = gridToCsv(['포장', ...results.rows.map((r) => r.config.name)], results.rows[0].indices.map((_, i) => [String(i + 1), ...results.rows.map((r) => String(r.indices[i]))]))
  return '\uFEFF' + summary + plots
}
