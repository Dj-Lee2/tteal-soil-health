// 진단의 설명·관리 후보 표시만 결정한다. 점수·SHI·등급은 여기서 계산하지 않는다.
import type { IndicatorDiagnosis } from './diagnosis'
import type { CurveDirection, FieldIndicator, IndicatorSpec, ShiSettings } from './shi-recompute'
import type { TextureRecord } from './soil-texture'
import { bulkDensitySpec } from './soil-texture'

export function diagnosisWeakLabel(settings: ShiSettings): string {
  if (!settings.preset) return `${settings.gradeCuts[1]}점 미만`
  if (settings.preset === 'cash-v2') return '40점 미만'
  return settings.niasChoices?.weak === 'lte20' ? '20점 이하' : settings.niasChoices?.weak === 'lt40' ? '40점 미만' : '40점 이하'
}

const compact = (value: number): string => String(Number(value.toFixed(Math.abs(value) >= 100 ? 0 : Math.abs(value) >= 10 ? 1 : Math.abs(value) >= 1 ? 2 : 3)))

function literatureRange(value: number, direction: CurveDirection, spec: IndicatorSpec, unit: string): { relation: '안' | '미만' | '초과'; label: string } {
  const u = unit ? ` ${unit}` : ''
  if (direction === 'more') return { relation: value >= spec.upper ? '안' : '미만', label: `${compact(spec.upper)}${u} 이상` }
  if (direction === 'less') return { relation: value <= spec.lower ? '안' : '초과', label: `${compact(spec.lower)}${u} 이하` }
  return { relation: value < spec.optLow ? '미만' : value > spec.optHigh ? '초과' : '안', label: `${compact(spec.optLow)}–${compact(spec.optHigh)}${u}` }
}

function applicableLiterature(ind: FieldIndicator, texture: TextureRecord | null): IndicatorSpec | null {
  if (!ind.literatureSpec) return null
  // BD는 포장 토성이 있어야 문헌 경계를 결정할 수 있다. 논에는 유효한 문헌 기준이 없을 수 있다.
  if (ind.key === 'bulk_density' && ind.textureGroups) {
    if (!texture || (texture.texture === 'clay' && texture.clay === null)) return null
    return bulkDensitySpec(texture.texture, texture.clay)
  }
  return ind.literatureSpec
}

/** 상대 점수와 문헌값이 어긋날 때에만 참고 꼬리표. 절대기준 점수는 이 꼬리표를 달지 않는다. */
export function diagnosisLiteratureNote(ind: FieldIndicator, diag: IndicatorDiagnosis, unit: string, settings: ShiSettings, texture: TextureRecord | null = null): string | null {
  const spec = applicableLiterature(ind, texture)
  if (!spec) return null
  const { relation, label } = literatureRange(diag.value, ind.direction, spec, unit)
  const weak = diag.weak
  if (relation === '안' && weak) {
    const stepPreset = (settings.preset === 'nias-v1' || settings.preset === 'nias-absolute') && Boolean(diag.spec.steps) && !(diag.key === 'exchangeable_k' && settings.niasChoices?.potassium === 'optimum') && !(diag.key === 'bulk_density' && settings.niasChoices?.texture === 'nrcs' && texture)
    const source = stepPreset ? '그림 1 구간 기준 낮은 쪽' : diag.basis === 'cohort' ? '관측 분포 기준 낮은 쪽' : '점수 기준 낮은 쪽'
    return `${source} · 문헌 적정범위(${label}) 안`
  }
  if (relation !== '안' && !weak) return `문헌 적정범위(${label}) ${relation}`
  return null
}

/** 문헌 적정값을 상대 점수만으로 관리 대상으로 단정하지 않는다. */
export function mayShowManagement(ind: FieldIndicator, diag: IndicatorDiagnosis, texture: TextureRecord | null = null): boolean {
  if (!diag.weak) return false
  const spec = applicableLiterature(ind, texture)
  return !spec || literatureRange(diag.value, ind.direction, spec, '').relation !== '안'
}
