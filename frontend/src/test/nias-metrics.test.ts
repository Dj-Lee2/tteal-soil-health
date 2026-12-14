import { it, expect } from 'vitest'
import fields from '../../public/shi-fields-v0.1.json'
import { normalizeShiFields, computeShi } from '../observed/shi-recompute'
import { niasSettings, NIAS_DEFAULT, type NiasChoices } from '../observed/nias-preset'
const data = normalizeShiFields(fields)
const SNAPSHOTS: Record<string, [string, string]> = {
  'source.figure1': ['47.0200', '14/203/485/112/0'], 'source.recalculated': ['46.9600', '13/204/482/115/0'],
  'lower.figure1': ['47.0200', '14/203/485/112/0'], 'lower.symmetric': ['50.3500', '9/155/467/182/1'],
  'weak.lte40': ['47.0200', '14/203/485/112/0'], 'weak.lt40': ['47.0200', '14/203/485/112/0'], 'weak.lte20': ['47.0200', '14/203/485/112/0'],
  'potassium.figure1': ['47.0200', '14/203/485/112/0'], 'potassium.optimum': ['49.0100', '14/169/474/156/1'],
  'texture.off': ['47.0200', '14/203/485/112/0'], 'texture.nrcs': ['51.5200', '5/131/471/205/2'],
  'grades.document': ['47.0200', '14/203/485/112/0'], 'grades.site': ['47.0200', '14/203/485/112/0'],
}
it('locks all six choice metrics on 814 fields', () => {
  for (const [key, vals] of Object.entries({ source: ['figure1','recalculated'], lower: ['figure1','symmetric'], weak: ['lte40','lt40','lte20'], potassium: ['figure1','optimum'], texture: ['off','nrcs'], grades: ['document','site'] })) {
    for (const val of vals) {
      const choices = { ...NIAS_DEFAULT, [key]: val } as NiasChoices
      const r = computeShi(data, niasSettings(data, choices))
      expect([r.overall.mean.toFixed(4), r.grades.map((g) => g.count).join('/')], `${key}.${val}`).toEqual(SNAPSHOTS[`${key}.${val}`])
    }
  }
})
