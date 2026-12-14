// Presentation semantics for R² against the fixed default TDS. The SHI engine,
// Pearson calculation and persisted settings remain unchanged.
import { buildCompareGrid, rSquared, tdsReference, type FrameworkResult } from './shi-frameworks'
import { defaultSpecs, effectiveCurve, normalizedIncludedWeights, settingsIncludedWeights, type ShiFields, type ShiResult, type ShiSettings } from './shi-recompute'

export const TDS_REFERENCE_DESCRIPTION = '기본 TDS: 전체지표·기본 선형 점수·균등 가중·단순가법.'
export const TDS_R2_LABEL = '5 R² vs TDS'
export const TDS_R2_INTERPRETATION_LABEL = '5 R² 해석'

export interface TdsComparison {
  kind: 'identity' | 'reduced' | 'alternative'
  value: number | null // null for identity or an undefined correlation; never fabricated zero
  display: string
  explanation: string
}

/**
 * Identity of the index-generating configuration, not equality of sampled scores
 * or rounded R². Grade cuts and basis/provenance labels do not generate indices.
 * Effective curves, their active thresholds, the normalized weight vector and
 * integration must match the default TDS. Inactive overrides do not change it.
 * Exact comparisons deliberately avoid hiding small intentional setting changes.
 */
export function isDefaultTdsIndex(data: ShiFields, settings: ShiSettings): boolean {
  const n = data.indicators.length
  if (n === 0 || settings.included.length !== n || !settings.included.every(Boolean)
    || settings.integration !== 'additive') return false
  const specs = defaultSpecs(data)
  if (!data.indicators.every((indicator, i) => {
    if (effectiveCurve(settings, i) !== 'linear') return false
    const actual = settings.specs[i]
    const expected = specs[i]
    return actual?.lower === expected.lower && actual?.upper === expected.upper
      && (indicator.direction !== 'optimum'
        || (actual.optLow === expected.optLow && actual.optHigh === expected.optHigh))
  })) return false

  const actualWeights = settingsIncludedWeights(data, settings)
  const defaultWeights = normalizedIncludedWeights(data, data.indicators.map(() => true), 'equal')
  return actualWeights.length === defaultWeights.length
    && actualWeights.every((weight, i) => Number.isFinite(weight) && weight === defaultWeights[i])
}

export function compareWithDefaultTds(
  data: ShiFields,
  settings: ShiSettings,
  result: ShiResult,
  reference: ShiResult = tdsReference(data),
): TdsComparison {
  if (isDefaultTdsIndex(data, settings)) {
    return {
      kind: 'identity', value: null, display: '해당 없음',
      explanation: '전체지표의 점수·가중·통합 설정이 기본 TDS와 같아 동일 지수의 자기 비교입니다.',
    }
  }
  const used = settings.included.filter(Boolean).length
  const kind = used < data.indicators.length ? 'reduced' : 'alternative'
  const raw = rSquared(result.indices, reference.indices)
  const value = Number.isFinite(raw) ? raw : null
  const subject = kind === 'reduced' ? `축약 지표 ${used}/${data.indicators.length}개 설정` : '전체지표 대안 설정'
  return {
    kind, value, display: value === null ? '—' : value.toFixed(3),
    explanation: `${subject}과 기본 TDS의 같은 포장별 지수 간 선형 연관(피어슨 상관의 제곱).${value === null ? ' 표본 수 또는 지수 변동 부족으로 계산할 수 없습니다.' : ''}`,
  }
}

export function bestFiniteIndex(values: (number | null)[]): number | null {
  let best: number | null = null
  values.forEach((value, i) => {
    if (value !== null && Number.isFinite(value) && (best === null || value > values[best]!)) best = i
  })
  return best
}

// Keep the existing stage/SI export contract; R² cells and interpretation use the
// exact same objects as the current card and saved comparison table.
export function buildTdsCompareGrid(columns: FrameworkResult[], si: number[], comparisons: TdsComparison[], epsilon?: number[]) {
  const grid = buildCompareGrid(columns, si, comparisons.map((comparison) => comparison.value ?? NaN), epsilon)
  grid.rows = grid.rows.map((row) => row[0] === TDS_R2_LABEL
    ? [TDS_R2_LABEL, ...comparisons.map((comparison) => comparison.display)] : row)
  grid.rows.push([TDS_R2_INTERPRETATION_LABEL, ...comparisons.map((comparison) => comparison.explanation)])
  return grid
}
