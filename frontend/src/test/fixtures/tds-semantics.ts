import { DEFAULT_GRADE_CUTS, defaultBasisChoices, defaultSpecs, type ShiFields, type ShiSettings } from '../../observed/shi-recompute'

const spec = { lower: 0, upper: 1, optLow: 0.3, optHigh: 0.7 }
// Synthetic independent rows, unequal domain sizes and non-collinear indicators.
export const semanticsData: ShiFields = {
  fields: 5, regionsCount: 2, regions: ['A', 'A', 'B', 'B', 'B'],
  rawValues: [[0.1, 0.8, 0.3], [0.4, 0.5, 0.2], [0.8, 0.3, 0.9], [0.3, 0.2, 0.5], [0.9, 0.7, 0.4]],
  indicators: ['a', 'b', 'c'].map((key, i) => ({
    key, displayName: key, domain: i === 0 ? 'physical' : 'chemical', direction: 'more',
    defaultBasis: 'cohort', cohortSpec: spec, literatureSpec: null, literatureNote: null,
    evidence: [], cohortMin: 0, cohortMax: 1, cohortP5: 0, cohortP95: 1,
  })),
  weightingSchemes: { equal: [1, 1, 1] }, gradeCutsDefault: DEFAULT_GRADE_CUTS,
  referenceMean: 0, methodNote: 'synthetic semantic regression',
  contentSha256: '', sourceSha256: '', referenceVersion: null,
}

export function semanticsSettings(): ShiSettings {
  return {
    included: semanticsData.indicators.map(() => true), weighting: 'equal', integration: 'additive',
    gradeCuts: [...DEFAULT_GRADE_CUTS], basis: defaultBasisChoices(semanticsData),
    specs: defaultSpecs(semanticsData), weightingSemanticsVersion: 'selected-set-v2',
  }
}

export const alternativeCases: [string, (settings: ShiSettings) => ShiSettings][] = [
  ['nonlinear', (s) => ({ ...s, curve: 'nonlinear' })],
  ['custom threshold', (s) => ({ ...s, specs: s.specs.map((spec, i) => i === 0 ? { ...spec, upper: 0.6 } : spec) })],
  ['domain weights', (s) => ({ ...s, weighting: 'domain_balanced' })],
  ['PCA weights', (s) => ({ ...s, weighting: 'commonality', weightOverrides: { commonality: [1, 2, 4] } })],
  ['Nemerow integration', (s) => ({ ...s, integration: 'nemerow' })],
  ['area integration', (s) => ({ ...s, integration: 'area' })],
]
