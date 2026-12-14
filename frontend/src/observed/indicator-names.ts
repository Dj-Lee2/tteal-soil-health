// 효소 지표만 약어로 오던 이름에 한글 이름을 붙인다(10-13 UX 점검 U3). 자료 파일(JSON)은 그대로 두고 화면에서만 바꾼다.
// AP의 전체 명칭은 산성 인산가수분해효소로 연구진이 확인했다. 이 함수는 기존 표기만 보완한다.
const FULL_NAMES: Record<string, string> = {
  DHA: '탈수소효소(DHA)',
  URE: '우레아제(URE)',
  'β-Glu': 'β-글루코시다아제(β-Glu)',
}

export function indicatorDisplayName(raw: string): string {
  return FULL_NAMES[raw] ?? raw
}
