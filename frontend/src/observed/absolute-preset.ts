// Fixed candidate: v1 figure-1 for eight indicators, literature EC and NRCS BD.
import { NIAS_DEFAULT, niasSettings } from './nias-preset'
import type { ShiFields, ShiSettings } from './shi-recompute'

export function absoluteSettings(data: ShiFields, allowUploaded = false, previousSettings?: ShiSettings): ShiSettings {
  const base = niasSettings(data, { ...NIAS_DEFAULT, texture: 'nrcs' }, previousSettings, allowUploaded)
  const ec = data.indicators.findIndex((ind) => ind.key === 'ec')
  if (ec < 0 || !data.indicators[ec].literatureSpec || data.indicators[ec].literatureSpec.lower !== 2) {
    throw new Error('EC 2.0 dS/m 문헌 기준이 필요합니다.')
  }
  return {
    ...base, preset: 'nias-absolute',
    specs: base.specs.map((spec, i) => i === ec ? { ...data.indicators[ec].literatureSpec! } : spec),
    basis: base.basis.map((basis, i) => i === ec ? 'literature' : basis),
    curveOverrides: base.curveOverrides?.map((curve, i) => i === ec ? 'linear' : curve),
  }
}
