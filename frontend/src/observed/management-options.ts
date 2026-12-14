// 유기 관리옵션 레이어(논문 리뷰 3단계 b) — 지표군·제약 방향별 "다음 검토·관리 방향" 후보.
// 처방량·상품명·정확 투입량이 아니라 검토/점검/확인할 방향만 담는다. 각 후보는 반드시
// evidence-library-v0.1.json의 source id로 근거를 연결하며, 근거 없는 후보는 로드시 실패한다.

// 매칭 조건: 제약이 낮음(low)일 때, 높음(high)일 때, 방향 무관(any).
export type ManagementCondition = 'low' | 'high' | 'any'

export interface ManagementOption {
  id: string
  label: string
  indicatorKeys: string[]
  condition: ManagementCondition
  actions: string[] // 검토/점검/확인할 관리 방향
  followUp: string[] // 다음 검토(재측정·재확인)
  caveats: string[] // 과장 방지·범위 한계
  sourceIds: string[] // evidence-library source id (비어 있으면 실패)
}

// 근거 없는(또는 알맹이 없는) 관리옵션은 만들지 않는다. 빌드된 목록과 외부 입력 모두 이 문을 통과해야 한다.
export function assertManagementOption(option: ManagementOption): ManagementOption {
  if (!option.id) throw new Error('관리옵션 id가 없습니다.')
  if (option.sourceIds.length === 0) throw new Error(`관리옵션 '${option.id}'에 근거 source id가 없습니다.`)
  if (option.indicatorKeys.length === 0) throw new Error(`관리옵션 '${option.id}'에 대상 지표가 없습니다.`)
  if (option.actions.length === 0) throw new Error(`관리옵션 '${option.id}'에 관리 방향이 없습니다.`)
  return option
}

// data-driven 후보 정의. 각 항목의 sourceIds는 evidence-library-v0.1.json에 존재하는 id다.
const RAW_OPTIONS: ManagementOption[] = [
  {
    id: 'organic-matter-biology-low',
    label: '유기물 공급·검정 이력 확인',
    indicatorKeys: ['organic_matter'],
    condition: 'low',
    actions: [
      '작물별 검정 결과와 최근 유기물 투입·잔사 환원 이력을 대조합니다.',
      '퇴비·녹비·피복 등 유기물 공급 방법은 토양 검정과 포장 조건을 확인한 뒤 검토합니다.',
    ],
    followUp: ['다음 토양 검정에서 유기물 값을 재확인합니다.'],
    caveats: [
      '정확한 자재·시용량은 작물별 비료사용처방과 현장 조건을 확인합니다.',
      '유기물 함량의 변화만으로 관리 효과나 수량 변화를 단정하지 않습니다.',
    ],
    sourceIds: ['naas-organic-soil-2017', 'karlen-1997', 'bunemann-2018', 'smaf-wienhold-2009'],
  },
  {
    id: 'total-nitrogen-low',
    label: '총질소 검정·관리 이력 확인',
    indicatorKeys: ['total_nitrogen'],
    condition: 'low',
    actions: ['작물별 비료사용처방과 총질소 검정·유기물 투입 이력을 대조합니다.'],
    followUp: ['같은 분석 방법으로 총질소를 다시 측정합니다.'],
    caveats: ['관측 분포 점수만으로 작물의 질소 부족이나 시용량을 판정하지 않습니다.'],
    sourceIds: ['naas-organic-soil-2017', 'karlen-1997', 'bunemann-2018'],
  },
  {
    id: 'biology-low',
    label: '생물 지표 측정 조건 확인',
    indicatorKeys: [
      'microbial_biomass_carbon', 'microbial_biomass_nitrogen',
      'urease_activity', 'beta_glucosidase_activity', 'dehydrogenase_activity', 'ap_activity', 'soil_respiration',
    ],
    condition: 'low',
    actions: [
      '시료 채취 시기·수분·분석 방법과 지난 검정 결과를 대조합니다.',
      '유기물 공급·피복·윤작 등 관리 이력을 함께 확인합니다.',
    ],
    followUp: ['같은 측정 조건에서 해당 지표를 다시 비교합니다.'],
    caveats: ['관측 분포 기준의 낮은 점수만으로 유기물 부족이나 특정 관리 효과를 단정하지 않습니다.'],
    sourceIds: ['naas-organic-soil-2017', 'karlen-1997', 'bunemann-2018', 'smaf-wienhold-2009'],
  },
  {
    id: 'physical-compaction',
    label: '압밀 여부 현장 확인',
    indicatorKeys: ['bulk_density', 'soil_hardness'],
    condition: 'high',
    actions: [
      '토층·수분 상태와 농기계 통행 이력을 확인해 압밀 여부를 점검합니다.',
      '답압 관리와 심토 상태 개선은 현장 관찰 뒤 검토합니다.',
    ],
    followUp: ['같은 깊이·수분 조건에서 용적밀도 또는 경도를 다시 측정합니다.'],
    caveats: [
      '높은 측정값만으로 압밀 원인이나 심경 필요성을 확정하지 않습니다.',
      '심경은 토층·작물에 따라 역효과가 있을 수 있어 현장 판단이 필요합니다.',
    ],
    sourceIds: ['smaf-andrews-2004', 'karlen-1997', 'bunemann-2018', 'naas-organic-soil-2017'],
  },
  {
    id: 'physical-water-structure',
    label: '입단·수분 보유 조건 확인',
    indicatorKeys: ['water_stable_aggregates', 'water_holding_capacity'],
    condition: 'low',
    actions: [
      '시료의 토성·수분 상태와 채취·측정 조건을 대조합니다.',
      '피복·유기물 투입 이력을 함께 살피고 포장 조건에 맞는 관리 방향을 검토합니다.',
    ],
    followUp: ['같은 조건에서 해당 지표를 다시 측정합니다.'],
    caveats: ['관측 분포 점수만으로 답압이나 수분 부족의 원인을 판정하지 않습니다.'],
    sourceIds: ['smaf-andrews-2004', 'karlen-1997', 'bunemann-2018', 'naas-organic-soil-2017'],
  },
  {
    id: 'ph-nutrient-balance',
    label: 'pH·양분 균형 확인',
    indicatorKeys: [
      'ph', 'available_phosphorus', 'exchangeable_k', 'exchangeable_ca', 'exchangeable_mg', 'cation_exchange_capacity',
    ],
    condition: 'any',
    actions: [
      '흙토람·작물별 비료사용처방과 pH·양분 측정값을 대조합니다.',
      '기준 범위의 낮은 쪽·높은 쪽을 확인하고 자재 투입 이력을 점검합니다.',
      '자재 조정은 작물·포장별 처방과 유기농 허용 물질을 확인한 뒤 검토합니다.',
    ],
    followUp: ['다음 검정에서 해당 지표의 변화를 확인합니다.'],
    caveats: [
      '정확한 자재·시용량은 흙토람 처방과 작물 기준을 따르며 여기서는 방향만 제시합니다.',
      '유기농 인증 포장은 허용 물질 목록을 먼저 확인해야 합니다.',
    ],
    sourceIds: ['heuktoram', 'rda-fertilizer-prescription-2022', 'naas-organic-soil-2017'],
  },
  {
    id: 'salinity-sodium-high',
    label: '염류·나트륨 원인 점검',
    indicatorKeys: ['ec', 'exchangeable_na'],
    condition: 'high',
    actions: [
      '염류 상승 요인(퇴비·관개수 수질·시비 이력)을 확인합니다.',
      '배수·용탈 조건과 관개 관리로 염류를 낮출 여지를 점검합니다.',
      '나트륨 과다 시 칼슘 균형과 관개수 수질을 확인합니다.',
    ],
    followUp: ['원인 확인 뒤 해당 지표를 다시 측정합니다.'],
    caveats: [
      '염류 관리는 원인별로 달라 정확한 처치는 현장 진단이 필요합니다.',
      '과도한 용탈은 양분 손실·환경 부하를 부를 수 있어 함께 점검합니다.',
    ],
    sourceIds: ['naas-organic-soil-2017', 'rda-fertilizer-prescription-2022', 'heuktoram'],
  },
]

// 로드 시점에 전부 검증 — 근거·대상·방향이 빠진 후보가 하나라도 있으면 즉시 실패한다.
export const MANAGEMENT_OPTIONS: ManagementOption[] = RAW_OPTIONS.map(assertManagementOption)

// 제약요인(지표 + 낮음/높음)에 맞는 관리 후보만 고른다: 대상 지표에 포함되고 조건이 맞아야 한다.
export function matchManagementOptions(
  indicatorKey: string,
  diagnosis: 'low' | 'high',
  options: ManagementOption[] = MANAGEMENT_OPTIONS,
): ManagementOption[] {
  return options.filter(
    (option) => option.indicatorKeys.includes(indicatorKey)
      && (option.condition === 'any' || option.condition === diagnosis),
  )
}
