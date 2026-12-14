import type {
  IndicatorCatalogItem,
  IndicatorDirection,
  IndicatorDomain,
  LocalDatasetRecord,
  LocalIndicatorExclusion,
  LocalIndicatorMeta,
  ProvidedDatasetDefinition,
} from './types'

const item = (key: string, displayName: string, aliases: string[] = []): IndicatorCatalogItem => ({
  key,
  displayName,
  aliases: [key, displayName, ...aliases],
})

const shared = {
  bulk_density: item('bulk_density', '용적밀도', ['bulk density', 'bd']),
  water_stable_aggregates: item('water_stable_aggregates', '내수성입단율', ['내수성 입단율', 'water stable aggregates', 'wsa']),
  water_holding_capacity: item('water_holding_capacity', '수분보유력', ['수분 보유력', 'water holding capacity', 'whc']),
  soil_hardness: item('soil_hardness', '경도', ['토양경도', 'soil hardness']),
  ph: item('ph', 'pH', ['soil ph', '산도']),
  organic_matter: item('organic_matter', '유기물', ['유기물함량', 'organic matter', 'om']),
  available_phosphorus: item('available_phosphorus', '유효인산', ['유효 인산', 'available phosphorus', 'avail p', 'av.p2o5', 'av p2o5', 'avail p2o5', 'available p2o5', 'p2o5']),
  total_nitrogen: item('total_nitrogen', '총질소', ['총 질소', 'total nitrogen', 'tn']),
  cation_exchange_capacity: item('cation_exchange_capacity', '양이온교환용량', ['양이온 교환용량', 'cation exchange capacity', 'cec']),
  exchangeable_ca: item('exchangeable_ca', '치환성 칼슘', ['치환성칼슘', 'exchangeable calcium', 'ex ca']),
  exchangeable_k: item('exchangeable_k', '치환성 칼륨', ['치환성칼륨', 'exchangeable potassium', 'ex k']),
  exchangeable_mg: item('exchangeable_mg', '치환성 마그네슘', ['치환성마그네슘', 'exchangeable magnesium', 'ex mg']),
  exchangeable_na: item('exchangeable_na', '치환성 나트륨', ['치환성나트륨', 'exchangeable sodium', 'ex na']),
  soil_respiration: item('soil_respiration', '토양호흡', ['토양 호흡', 'soil respiration']),
  microbial_biomass_carbon: item('microbial_biomass_carbon', '미생물체 탄소', ['미생물체탄소', 'microbial biomass carbon', 'mbc']),
  microbial_biomass_nitrogen: item('microbial_biomass_nitrogen', '미생물체 질소', ['미생물체질소', 'microbial biomass nitrogen', 'mbn']),
  dehydrogenase_activity: item('dehydrogenase_activity', '탈수소효소(DHA)', ['DHA', 'dehydrogenase', '탈수소효소']),
  beta_glucosidase_activity: item('beta_glucosidase_activity', 'β-글루코시다아제(β-Glu)', ['β-Glu', 'beta glucosidase', 'β-glucosidase', '베타글루코시다아제']),
  urease_activity: item('urease_activity', '우레아제(URE)', ['URE', 'urease', '우레아제']),
  ap_activity: item('ap_activity', 'AP', ['acid phosphatase', '인산가수분해효소']),
} as const

export const INDICATOR_CATALOGS = {
  upland: [
    shared.urease_activity,
    shared.microbial_biomass_nitrogen,
    shared.exchangeable_ca,
    shared.total_nitrogen,
    shared.exchangeable_na,
    shared.water_stable_aggregates,
    shared.bulk_density,
    shared.beta_glucosidase_activity,
    shared.dehydrogenase_activity,
    item('ec', 'EC', ['electrical conductivity', '전기전도도']),
    shared.ph,
    shared.organic_matter,
    shared.microbial_biomass_carbon,
    shared.ap_activity,
    shared.soil_respiration,
    shared.exchangeable_mg,
    shared.exchangeable_k,
    shared.available_phosphorus,
    shared.cation_exchange_capacity,
    shared.soil_hardness,
    shared.water_holding_capacity,
  ],
  paddy: [
    shared.bulk_density,
    shared.water_stable_aggregates,
    shared.water_holding_capacity,
    shared.soil_hardness,
    shared.ph,
    shared.organic_matter,
    shared.available_phosphorus,
    item('available_silicate', '유효규산', ['유효 규산', 'available silicate', 'avail si']),
    shared.total_nitrogen,
    shared.cation_exchange_capacity,
    shared.exchangeable_ca,
    shared.exchangeable_k,
    shared.exchangeable_mg,
    shared.exchangeable_na,
    shared.soil_respiration,
    shared.microbial_biomass_carbon,
    shared.microbial_biomass_nitrogen,
    shared.dehydrogenase_activity,
    shared.beta_glucosidase_activity,
    shared.urease_activity,
    shared.ap_activity,
  ],
} as const satisfies Record<'upland' | 'paddy', readonly IndicatorCatalogItem[]>

export interface KnownIndicator extends IndicatorCatalogItem {
  /** 제공 자료의 근거 라이브러리에 명시된 단위. 없으면 단위를 추정하지 않는다. */
  unit?: string
  domain: IndicatorDomain
  direction: IndicatorDirection
  /** 다른 지표에서 계산되는 파생 지표(예: 공극률 ≈ 1 − 용적밀도/입자밀도). 중복 제안 때 먼저 뺀다. */
  derivedFrom?: string
}

const CATALOG_UNITS: Record<string, string> = {
  urease_activity: 'NH₄-N μg/g/2h', microbial_biomass_nitrogen: 'mg/kg', microbial_biomass_carbon: 'mg/kg',
  exchangeable_ca: 'cmol⁺/kg', exchangeable_na: 'cmol⁺/kg', exchangeable_mg: 'cmol⁺/kg', exchangeable_k: 'cmol⁺/kg',
  cation_exchange_capacity: 'cmol⁺/kg', total_nitrogen: '%', water_stable_aggregates: '%', porosity: '%',
  bulk_density: 'Mg/m³', beta_glucosidase_activity: 'PNP μg/g/h', ap_activity: 'PNP μg/g/h',
  dehydrogenase_activity: 'TPF μg/g/d', ec: 'dS/m', ph: '1:5 H₂O', organic_matter: 'g/kg',
  soil_respiration: 'CO₂ mg/kg/d', available_phosphorus: 'mg/kg', soil_hardness: 'kg/cm²', water_holding_capacity: '%',
}
// 논·밭 원자료의 단위가 같다. EC·공극률은 논 제공 자료의 21개 지표 밖이지만 업로드 사전에 남긴다.
const PADDY_UNITS: Record<string, string> = { ...CATALOG_UNITS, available_silicate: 'mg/kg' }

const known = (
  base: IndicatorCatalogItem,
  domain: IndicatorDomain,
  direction: IndicatorDirection,
  derivedFrom?: string,
): KnownIndicator => ({ ...base, domain, direction, ...(CATALOG_UNITS[base.key] ? { unit: CATALOG_UNITS[base.key] } : {}), ...(derivedFrom ? { derivedFrom } : {}) })

// 업로드 열 이름을 알아보는 지표 사전. 방향·영역은 제공 데이터 SHI 아티팩트와 같다.
// 연구자는 이 중 일부만 올려도 되고, 사전에 없는 숫자 열은 영역·방향을 지정해 추가한다.
export const KNOWN_INDICATORS: readonly KnownIndicator[] = [
  known(shared.bulk_density, 'physical', 'less'),
  known(item('porosity', '공극률', ['공극율', 'porosity', '총공극률']), 'physical', 'more', 'bulk_density'),
  known(shared.water_stable_aggregates, 'physical', 'more'),
  known(shared.water_holding_capacity, 'physical', 'more'),
  known(shared.soil_hardness, 'physical', 'less'),
  known(shared.ph, 'chemical', 'optimum'),
  known(item('ec', 'EC', ['electrical conductivity', '전기전도도']), 'chemical', 'less'),
  known(shared.organic_matter, 'chemical', 'more'),
  known(shared.available_phosphorus, 'chemical', 'optimum'),
  known(item('available_silicate', '유효규산', ['유효 규산', 'available silicate', 'avail si']), 'chemical', 'more'),
  known(shared.total_nitrogen, 'chemical', 'more'),
  known(shared.cation_exchange_capacity, 'chemical', 'more'),
  known(shared.exchangeable_ca, 'chemical', 'optimum'),
  known(shared.exchangeable_k, 'chemical', 'optimum'),
  known(shared.exchangeable_mg, 'chemical', 'optimum'),
  known(shared.exchangeable_na, 'chemical', 'less'),
  known(shared.soil_respiration, 'biological', 'more'),
  known(shared.microbial_biomass_carbon, 'biological', 'more'),
  known(shared.microbial_biomass_nitrogen, 'biological', 'more'),
  known(shared.dehydrogenase_activity, 'biological', 'more'),
  known(shared.beta_glucosidase_activity, 'biological', 'more'),
  known(shared.urease_activity, 'biological', 'more'),
  known(shared.ap_activity, 'biological', 'more'),
]

const KNOWN_BY_KEY = new Map(KNOWN_INDICATORS.map((indicator) => [indicator.key, indicator]))

export function knownIndicator(key: string, landUse: 'upland' | 'paddy' = 'upland'): KnownIndicator | undefined {
  const indicator = KNOWN_BY_KEY.get(key)
  if (!indicator || landUse !== 'paddy') return indicator
  const { unit: _uplandUnit, ...rest } = indicator
  return { ...rest, ...(PADDY_UNITS[key] ? { unit: PADDY_UNITS[key] } : {}) }
}

/** 논·밭 기본 지표 순서를 먼저, 나머지 사전 지표를 뒤에 둔 인식 순서. */
export function recognitionOrder(landUse: 'upland' | 'paddy'): KnownIndicator[] {
  const primary = INDICATOR_CATALOGS[landUse].map((indicator) => knownIndicator(indicator.key, landUse)!)
  const primaryKeys = new Set(primary.map((indicator) => indicator.key))
  const rest = KNOWN_INDICATORS.filter((indicator) => !primaryKeys.has(indicator.key)).map((indicator) => knownIndicator(indicator.key, landUse)!)
  return [...primary, ...rest]
}

export const PROVIDED_DATASETS: readonly ProvidedDatasetDefinition[] = [
  {
    id: 'provided-upland-v1',
    kind: 'provided',
    name: '전국 유기농 밭 연구자료',
    description: '전국 8개 권역의 독립 포장시료로 구성한 유기농 밭 토양 자료입니다.',
    landUse: 'upland',
    totalRows: 824,
    completeRows: 814,
    regions: 8,
    indicatorCount: 21,
    sourceSha256: '30a2d6a9d672dea9d3fd6f7aefe73ae73d29e3d3b98421c65767b9d539c183e4',
    referenceContentSha256: '58b4e581dba633daa0eb2b7310bec9706ef7edc70bff279a1fea10d1ac59719e',
    artifacts: {
      snapshot: '/observed-snapshot-public-v0.1.json',
      shi: '/shi-fields-v0.1.json',
      distribution: '/distribution-fields-v0.1.json',
      evidence: '/evidence-library-v0.1.json',
    },
  },
  {
    id: 'provided-paddy-v1',
    kind: 'provided',
    name: '전국 유기농 논 연구자료',
    description: '전국 8개 권역의 독립 포장시료로 구성한 유기농 논 토양 자료입니다.',
    landUse: 'paddy',
    totalRows: 800,
    completeRows: 799,
    regions: 8,
    indicatorCount: 21,
    sourceSha256: '6147812abaa94f21f101e627d3eaefb2739dedc99527ee5604e20b986b228ae0',
    referenceContentSha256: 'c9abd7ccd92f9f65135b6b365a15c55d9c448fabe7289af4075f659ee893c764',
    artifacts: {
      snapshot: '/observed-snapshot-paddy-v0.1.json',
      shi: '/shi-fields-paddy-v0.1.json',
      distribution: '/distribution-fields-paddy-v0.1.json',
      evidence: '/evidence-library-v0.1.json',
    },
  },
]

export function providedDatasetById(id: string): ProvidedDatasetDefinition | undefined {
  return PROVIDED_DATASETS.find((dataset) => dataset.id === id)
}

/** 저장 형식과 무관하게 업로드 자료의 지표 구성을 돌려준다(v1은 논·밭 기본 21지표). */
export function localDatasetIndicators(record: LocalDatasetRecord): LocalIndicatorMeta[] {
  if (record.schemaVersion !== 'local-dataset-v1') return record.indicators
  return record.indicatorKeys.map((key) => {
    const indicator = KNOWN_BY_KEY.get(key)
    if (!indicator) throw new Error(`알 수 없는 지표 키입니다: ${key}`)
    return { key, displayName: indicator.displayName, domain: indicator.domain, direction: indicator.direction, source: 'catalog' }
  })
}

export function localDatasetExclusions(record: LocalDatasetRecord): LocalIndicatorExclusion[] {
  return record.schemaVersion !== 'local-dataset-v1' ? record.mdsExcluded : []
}
