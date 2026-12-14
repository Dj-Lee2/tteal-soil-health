import { CURVE_FAMILIES, type PerIndicatorFit } from './curve-fitting'
import type { ShiFields } from './shi-recompute'

/** Storage identity, not a recalculated digest or a scientific model version. */
export interface FrameworkBinding {
  sourceSha256: string
  contentSha256: string
  referenceVersion: string | null
  indicatorKeys: string[]
}

export function frameworkBinding(data: ShiFields): FrameworkBinding {
  return {
    sourceSha256: data.sourceSha256,
    contentSha256: data.contentSha256,
    referenceVersion: data.referenceVersion,
    indicatorKeys: data.indicators.map((indicator) => indicator.key),
  }
}

export function isFrameworkBinding(value: unknown): value is FrameworkBinding {
  if (!isRecord(value)) return false
  return typeof value.sourceSha256 === 'string' && value.sourceSha256.length > 0
    && typeof value.contentSha256 === 'string' && value.contentSha256.length > 0
    && (value.referenceVersion === null || typeof value.referenceVersion === 'string')
    && Array.isArray(value.indicatorKeys) && value.indicatorKeys.length > 0
    && value.indicatorKeys.every((key) => typeof key === 'string' && key.length > 0)
    && new Set(value.indicatorKeys).size === value.indicatorKeys.length
}

export function matchesFrameworkBinding(value: unknown, data: ShiFields): boolean {
  if (!isFrameworkBinding(value)) return false
  const expected = frameworkBinding(data)
  return value.sourceSha256 === expected.sourceSha256
    && value.contentSha256 === expected.contentSha256
    && value.referenceVersion === expected.referenceVersion
    && value.indicatorKeys.length === expected.indicatorKeys.length
    && value.indicatorKeys.every((key, index) => key === expected.indicatorKeys[index])
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

const familyLengths = new Map(CURVE_FAMILIES.map((family) => [family.key, family.nparams]))
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** Validate every nested handle before any model/formula destructures its parameters.
 * The depth cap also rejects cyclic in-memory input without risking the call stack.
 * Null arms and absent arms retain the existing Gaussian-fallback contract.
 */
export function isStoredIndicatorFit(value: unknown, depth = 0): value is PerIndicatorFit | null {
  if (value === null) return true
  if (depth > 16 || !isRecord(value) || typeof value.key !== 'string') return false
  const length = familyLengths.get(value.key)
  // The production scorer can carry valid optimum arms without a whole-column fit.
  // This sentinel is not a CDF family and is valid only as the top-level arm holder.
  const armsOnly = value.key === 'none' && depth === 0 && isRecord(value.arms)
    && (value.arms.below !== null || value.arms.above !== null)
  if ((!armsOnly && length === undefined) || !Array.isArray(value.params) || value.params.length !== (armsOnly ? 0 : length)
    || !value.params.every(finite)) return false
  const stats = value.stats
  if (!isRecord(stats) || !['n', 'min', 'max', 'mean', 'std', 'median'].every((key) => finite(stats[key]))) return false
  const { n, min, max, mean, std, median } = stats as Record<string, number>
  if (!Number.isSafeInteger(n) || n < 1 || min > max || std < 0 || median < min || median > max) return false
  // Summation roundoff can place a constant-column mean just outside its exact range.
  const tolerance = Number.EPSILON * Math.max(1, Math.abs(min), Math.abs(max)) * n
  if (mean < min - tolerance || mean > max + tolerance) return false
  if (value.arms !== undefined) {
    if (!isRecord(value.arms) || !isStoredIndicatorFit(value.arms.below, depth + 1)
      || !isStoredIndicatorFit(value.arms.above, depth + 1)) return false
  }
  return true
}
