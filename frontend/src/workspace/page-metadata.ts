/** Shared route names for document titles, navigation, and page-level errors. */
/** 브랜드 이름(2026-10-05 연구자 결정: '떼알' — 로고 기호와 같은 이름). 탭 제목 끝·사이드바·머리띠 첫 칸에 쓴다. */
export const SITE_NAME = '떼알'
/** 사이드바 브랜드 아래 한 줄(ORFA '유기농업 AI 어시스턴트'와 같은 자리, 2026-10-05 연구자 지정). */
export const SITE_SUBTITLE = '유기농 토양건강성 평가'

export const WORKSPACE_PAGE_TITLES: Record<string, string> = {
  '/guide': '도구 안내',
  '/home': '프로젝트',
  '/new': '새 분석',
  '/evaluate': '평가체계로 평가',
  '/methods': '계산 방법',
  '/methods/evidence': '문헌 근거·Q&A',
  '/design-system': '디자인 시스템',
}

/** 머리띠 위치 경로의 앞 묶음 이름(사이드바 묶음 제목과 같다). 프로젝트 목록(/home)은 어느 묶음에도 없고 브랜드가 그
 *  링크라서 앞 칸이 브랜드 이름이 된다(떼알 › 프로젝트). */
export const WORKSPACE_PAGE_GROUPS: Record<string, string> = {
  '/guide': '시작하기',
  '/new': '시작하기',
  '/evaluate': '시작하기',
  '/methods': '참고',
  '/methods/evidence': '참고',
  '/design-system': '내부',
}

export const PROJECT_PAGE_TITLES: Record<string, string> = {
  '': '개요',
  data: '0 자료 확인',
  distribution: '1 분포·전처리',
  indicators: '2 대표지표 선발',
  scoring: '3 점수화',
  integration: '4 가중·통합',
  validation: '5 검증·저장',
  assessment: '6 건강성 평가',
  compare: '점수화 함수 비교',
  flow: '노드 흐름',
  diagnosis: '내 포장 진단',
  overview: '개요',
  methods: '계산 방법',
  evidence: '문헌 근거·Q&A',
  regions: '권역 자료',
}

/** 프로젝트 화면의 사이드바 묶음(머리띠 경로 가운데 칸). */
export const PROJECT_PAGE_GROUPS: Record<string, string> = {
  overview: '시작하기',
  data: '시작하기',
  distribution: '평가체계 만들기',
  indicators: '평가체계 만들기',
  scoring: '평가체계 만들기',
  integration: '평가체계 만들기',
  validation: '평가체계 만들기',
  assessment: '평가체계 만들기',
  compare: '평가체계 만들기',
  flow: '평가체계 만들기',
  diagnosis: '결과',
  methods: '참고',
  evidence: '참고',
  regions: '참고',
}

export function projectPageTitle(pathname: string): string {
  const normalized = pathname.replace(/\/+$/, '')
  const remainder = normalized.match(/^\/projects\/[^/]+(?:\/(.*))?$/)?.[1] ?? ''
  return Object.hasOwn(PROJECT_PAGE_TITLES, remainder) ? PROJECT_PAGE_TITLES[remainder] : '프로젝트'
}
