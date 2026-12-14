// USDA 12-class textural triangle and NRCS 2022 surface-soil bulk density table.
// CASH (Moebius-Clune et al., 2016, p. 29) texture grouping.
export const TEXTURES = [
  ['sand', '사토', 'Sand'], ['loamy_sand', '양질사토', 'Loamy sand'],
  ['sandy_loam', '사양토', 'Sandy loam'], ['loam', '양토', 'Loam'],
  ['silt_loam', '미사질양토', 'Silt loam'], ['silt', '미사토', 'Silt'],
  ['sandy_clay_loam', '사질식양토', 'Sandy clay loam'], ['clay_loam', '식양토', 'Clay loam'],
  ['silty_clay_loam', '미사질식양토', 'Silty clay loam'], ['sandy_clay', '사질식토', 'Sandy clay'],
  ['silty_clay', '미사질식토', 'Silty clay'], ['clay', '식토', 'Clay'],
] as const
export type SoilTexture = typeof TEXTURES[number][0]
export type TextureGroup = 'coarse' | 'medium' | 'fine'
export interface TextureRecord { texture: SoilTexture; clay: number | null }
export interface BulkSpec { lower: number; upper: number; optLow: number; optHigh: number }

export function normalizeTexture(value: unknown): SoilTexture | null {
  if (typeof value !== 'string') return null
  const key = value.trim().toLowerCase().replace(/[\s-]+/g, '_')
  return TEXTURES.find(([id, ko]) => key === id || value.trim() === ko)?.[0] ?? null
}

export function textureGroup(texture: SoilTexture): TextureGroup {
  if (['sand', 'loamy_sand', 'sandy_loam'].includes(texture)) return 'coarse'
  if (['loam', 'silt_loam', 'silt', 'sandy_clay_loam'].includes(texture)) return 'medium'
  return 'fine'
}

/** NRCS ideal upper bound (full score) and root-restricting bound (zero for linear). Mg/m³ = g/cm³. */
export function bulkDensitySpec(texture: SoilTexture, clay: number | null = null): BulkSpec {
  let full: number
  let zero: number
  if (texture === 'sand' || texture === 'loamy_sand') [full, zero] = [1.6, 1.8]
  else if (texture === 'sandy_loam' || texture === 'loam') [full, zero] = [1.4, 1.8]
  else if (texture === 'sandy_clay_loam' || texture === 'clay_loam' || texture === 'silt' || texture === 'silt_loam') [full, zero] = [1.4, 1.75]
  else if (texture === 'silty_clay_loam') [full, zero] = [1.4, 1.65]
  else if (texture === 'clay' && clay !== null && clay > 45) [full, zero] = [1.1, 1.47]
  else [full, zero] = [1.1, 1.58]
  return { lower: full, upper: zero, optLow: full, optHigh: zero }
}

/** USDA textural triangle (NRCS), returning null for invalid/non-compositional input. */
export function textureClass(sand: number, silt: number, clay: number): SoilTexture | null {
  if (![sand, silt, clay].every((v) => Number.isFinite(v) && v >= 0 && v <= 100) || Math.abs(sand + silt + clay - 100) > 1) return null
  if (silt >= 80 && clay < 12) return 'silt'
  if (clay >= 40 && silt >= 40) return 'silty_clay'
  if (clay >= 35 && sand >= 45) return 'sandy_clay'
  if (clay >= 40) return 'clay'
  if (clay >= 27 && clay < 40 && sand > 20 && sand <= 45) return 'clay_loam'
  if (clay >= 27 && clay < 40 && sand <= 20) return 'silty_clay_loam'
  if (clay >= 20 && clay < 35 && sand > 45) return 'sandy_clay_loam'
  if (silt >= 50 && clay < 27) return 'silt_loam'
  if (clay >= 7 && clay < 27 && silt >= 28 && silt < 50 && sand <= 52) return 'loam'
  if (sand >= 85 && silt + 1.5 * clay < 15) return 'sand'
  if (sand >= 70 && silt + 2 * clay < 30) return 'loamy_sand'
  if (clay < 20 && sand >= 43 && (silt + 2 * clay) >= 30) return 'sandy_loam'
  if (clay < 7 && sand >= 43 && sand < 85) return 'sandy_loam'
  return null
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  const at = (sorted.length - 1) * p
  const lo = Math.floor(at)
  return sorted[lo] + (sorted[Math.ceil(at)] - sorted[lo]) * (at - lo)
}

export interface BulkGroupReference { n: number; fallback: boolean; spec: BulkSpec; median: number; mean: number; sd: number }
export function groupedBulkDensityReferences(values: number[], textures: readonly (SoilTexture | null)[], minN = 30): Record<TextureGroup, BulkGroupReference> {
  const groups = ['coarse', 'medium', 'fine'] as const
  return Object.fromEntries(groups.map((group) => {
    const subset = values.filter((_, i) => textures[i] && textureGroup(textures[i]) === group)
    const used = subset.length >= minN ? subset : values
    const mean = used.reduce((sum, v) => sum + v, 0) / used.length
    const sd = Math.sqrt(used.reduce((sum, v) => sum + (v - mean) ** 2, 0) / Math.max(1, used.length - 1))
    const p5 = percentile(used, 0.05)
    const p95 = percentile(used, 0.95)
    return [group, { n: subset.length, fallback: subset.length < minN, spec: { lower: p5, upper: p95, optLow: p5, optHigh: p95 }, median: percentile(used, 0.5), mean, sd }]
  })) as Record<TextureGroup, BulkGroupReference>
}
