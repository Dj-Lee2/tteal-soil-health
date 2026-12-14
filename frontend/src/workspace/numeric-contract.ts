/**
 * Calculation-safety ceiling for one persisted soil measurement.
 *
 * This is deliberately not a scientific reference range. It only rejects impossible-magnitude
 * values early enough that covariance, variance, and eigendecomposition remain finite. Every
 * current catalog unit is many orders of magnitude below this ceiling.
 */
export const MAX_ABS_MEASUREMENT_VALUE = 1_000_000_000_000

export function isSafeMeasurementValue(value: unknown): value is number {
  return typeof value === 'number'
    && Number.isFinite(value)
    && Math.abs(value) <= MAX_ABS_MEASUREMENT_VALUE
}

/** 파일·진단 입력에 공통으로 적용하는 물리적/계산 안전성 판정. 관측 범위와는 별개다. */
export function impossibleMeasurementReason(key: string, value: number): string | null {
  if (!isSafeMeasurementValue(value)) return `계산 안전 범위(절대값 ${MAX_ABS_MEASUREMENT_VALUE.toLocaleString('ko-KR')} 이하)를 벗어났습니다.`
  if (value < 0) return '측정값은 0 이상이어야 합니다.'
  if (key === 'ph' && value > 14) return 'pH는 14 이하이어야 합니다.'
  if (['water_stable_aggregates', 'water_holding_capacity', 'total_nitrogen', 'porosity'].includes(key) && value > 100) return '백분율은 100% 이하이어야 합니다.'
  if (key === 'bulk_density' && value === 0) return '용적밀도는 0 초과이어야 합니다.'
  return null
}
