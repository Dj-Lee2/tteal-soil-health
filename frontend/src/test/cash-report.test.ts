import { expect, it } from 'vitest'
import fields from '../../public/shi-fields-v0.1.json'
import { normalizeShiFields, computeShi } from '../observed/shi-recompute'
import { defaultSettings } from '../context/WorkingFrameworkContext'
import { niasSettings } from '../observed/nias-preset'
import { cashSettings, CASH_DEFAULT, type CashChoices } from '../observed/cash-preset'
import { gradeIndices, summarizeIndices, compareFrameworks, measurementStability, fixedVsEqualWeights } from '../observed/validation'

it('print aggregate v2 report from frozen 814', () => {
  const data = normalizeShiFields(fields)
  const choices = [
    { name: '현행', settings: defaultSettings(data) },
    { name: 'v1', settings: niasSettings(data) },
    ...(['on', 'off'] as const).flatMap((texture) => (['on', 'off'] as const).flatMap((log) => (['equal', 'fixed'] as const).map((weights) => ({
      name: `v2:${texture}/${log}/${weights}`,
      settings: cashSettings(data, { ...CASH_DEFAULT, texture, log, weights } as CashChoices),
    })))),
  ]
  const runs = choices.map(({ name, settings }) => {
    const indices = computeShi(data, settings).indices
    const grades = gradeIndices(indices, settings)
    const summary = summarizeIndices(indices, grades)
    return { name, settings, indices, grades, mean: summary.mean, median: summary.median, gradeCounts: summary.grades }
  })
  const v2 = runs[2]
  const output = runs.map((r, i) => ({ name: r.name, mean: r.mean, median: r.median, gradeCounts: r.gradeCounts,
    ...(i < 2 ? { rhoWithV2: compareFrameworks({ indices: v2.indices, grades: v2.grades }, { indices: r.indices, grades: r.grades }).rho,
      agreementWithV2: compareFrameworks({ indices: v2.indices, grades: v2.grades }, { indices: r.indices, grades: r.grades }).agreement.exact } : {}),
    ...(i < 3 ? { cv5: measurementStability(data, r.settings, 0.05).changeRate.mean, cv10: measurementStability(data, r.settings, 0.1).changeRate.mean } : {}),
  }))
  const weights = fixedVsEqualWeights(data, v2.settings)
  expect(output.slice(0, 3).map((entry) => [entry.mean.toFixed(2), entry.median.toFixed(2), entry.gradeCounts.join('/')])).toEqual([
    ['53.77','53.87','1/62/545/206/0'],
    ['47.02', '47.97', '14/203/485/112/0'],
    ['58.91','59.65','2/62/350/368/32'],
  ])
  expect([output[0].rhoWithV2?.toFixed(3), output[1].rhoWithV2?.toFixed(3)]).toEqual(['0.811', '0.835'])
  expect([output[0].agreementWithV2?.toFixed(3), output[1].agreementWithV2?.toFixed(3)]).toEqual(['0.652', '0.404'])
  expect(output.slice(0, 3).map((entry) => [((entry.cv5 ?? 0) * 100).toFixed(1), ((entry.cv10 ?? 0) * 100).toFixed(1)])).toEqual([
    ['4.1', '8.2'], ['9.0', '14.6'], ['9.0', '16.8'],
  ])
  expect(weights?.rho.toFixed(3)).toBe('0.982')
  expect(weights?.agreement.exact.toFixed(3)).toBe('0.919')
}, 120000)
