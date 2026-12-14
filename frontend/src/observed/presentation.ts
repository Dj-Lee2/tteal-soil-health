import type { MetadataLimitStatus, ObservedDomain } from './types'

export function domainLabel(domain: ObservedDomain): string {
  if (domain === 'physical') return '물리성'
  if (domain === 'chemical') return '화학성'
  return '생물성'
}

export function metadataFieldLabel(field: string): string {
  const labels: Record<string, string> = {
    sampling_year: '채취연도',
    sampling_depth: '채취 깊이',
    management_system: '관리체계',
    measurement_method_names: '측정법 명칭',
    external_validation_outcome: '외부 타당화 준거',
    ap_acronym_full_name: 'AP 전체 명칭',
  }
  return labels[field] ?? '메타데이터 항목'
}

export function metadataStatusLabel(status: MetadataLimitStatus): string {
  if (status === 'available') return '확인됨'
  if (status === 'partial_unharmonized') return '일부·미표준'
  if (status === 'partial_unreviewed') return '일부·미검토'
  if (status === 'not_available') return '자료 없음'
  if (status === 'provisional') return '잠정'
  return '미확인'
}

/**
 * 제공 자료 기록(스냅샷 JSON)의 개조식·내부 표기를 학술 문장으로 다듬는다(10-13 U2, 10-14 문체 기준: 표준 학술 용어 + 문장형).
 * 자료 파일과 그 해시는 그대로 두고 화면에서만 바꾼다. 내부 식별자(ec_partial_context 등)는 드러내지 않는다. 모르는 문장은 그대로 둔다.
 */
const NOTE_RULES: [RegExp, string | ((...groups: string[]) => string)][] = [
  [/^입도 합계 허용범위 밖 행을 표시했으며 원자료는 자동 수정·삭제하지 않음$/, '모래·미사·점토 함량 합계가 허용범위를 벗어난 행입니다. 표시만 하고 원자료는 수정·삭제하지 않았습니다.'],
  [/^결측을 대치하지 않고 (\d+)개 포장(\([^)]*\))?을 완전사례 PCA에서만 제외함$/, (n) => `결측값을 대치하지 않고, 결측이 있는 ${n}개 포장을 완전사례 분석에서 제외했습니다.`],
  [/^Pearson r=(-?[\d.]+); 두 변수를 PCA에 동시에 투입하지 않음$/, (r) => `두 지표의 Pearson 상관이 매우 높아(r = ${Number(r).toFixed(3)}) PCA에 동시에 투입하지 않습니다.`],
  [/^조사 계획을 중단한 항목으로 X\/O\/○는 관측값이 아님$/, '조사가 중단된 항목이며, X·O·○ 표기는 측정값이 아닙니다.'],
  [/^논 토양 공통 양식에서 남은 열로 밭 토양 연구변수가 아님$/, '논 토양 공통 양식에서 유래한 열로, 밭 토양 연구변수에 해당하지 않습니다.'],
  [/^전 행 미측정\((\d+) 결측\); 관측값이 아님$/, (n) => `전체 ${n}행이 측정되지 않은(결측) 열입니다.`],
  [/^(\d+)포장 중 (\d+)포장만 EC 측정 — 완전사례 붕괴 방지 위해 후보에서 제외, ec_partial_context로 보존$/, (a, b) => `${a}포장 중 ${b}포장만 EC를 측정했습니다. 후보에 포함하면 완전사례가 크게 감소하므로 후보에서 제외하고 참고 자료로만 보존합니다.`],
  [/^(\d+)행 중 (\d+)행만 측정 — 후보 포함 시 완전사례가 (\d+)→(\d+)로 붕괴해 후보에서 제외, ec_partial_context로 보존$/, (a, b, c, d) => `${a}행 중 ${b}행만 측정했습니다. 후보에 포함하면 완전사례가 ${c}→${d}개로 감소하므로 후보에서 제외하고 참고 자료로만 보존합니다.`],
  [/^현재 (?:workbook|워크북)에 채취 깊이가 없음$/, '원자료에 채취 깊이 정보가 없습니다.'],
  [/^현재 워크북에 관리체계 구분 열이 없음$/, '원자료에 관리체계 구분 정보가 없습니다.'],
  [/^워크북에 측정법 명칭이 없음; 균일 측정은 밭 v0\.1 준용 가정$/, '원자료에 측정법이 기재되어 있지 않아, 밭 자료(v0.1)와 동일한 측정법을 적용한 것으로 가정합니다.'],
  [/^경운·작물·관리방법·생산량이 일부 있으나 표준화·검토된 관리체계 그룹 변수가 없음$/, '경운·작물·관리방법·생산량 기록이 일부 있으나, 표준화·검토된 관리체계 구분 변수는 없습니다.'],
  [/^생산량은 수치형 (\d+)개와 비수치 기록 (\d+)개뿐이고 작물 구성이 이질적이어서 승인된 타당화 준거가 아님$/, (n, m) => `생산량은 수치 기록 ${n}개와 비수치 기록 ${m}개뿐이고 작물 구성이 이질적이어서, 타당도 검증의 외부 준거로 쓸 수 없습니다.`],
  [/^시트 표기 2023은 잠정이며 실제 채취연도로 확인되지 않음$/, "시트의 '2023' 표기는 잠정값이며, 실제 채취연도는 확인되지 않았습니다."],
]

export function plainResearchNote(text: string): string {
  const trimmed = text.trim()
  for (const [pattern, replacement] of NOTE_RULES) {
    const match = trimmed.match(pattern)
    if (match) return typeof replacement === 'string' ? replacement : replacement(...match.slice(1))
  }
  return text
}
