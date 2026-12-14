import {
  BookOpen,
  Compass,
  Library,
  Plus,
  ClipboardCheck,
  Rocket,
  type LucideIcon,
} from 'lucide-react'

// 사이드바·단계 줄 메뉴 정의. 화면 컴포넌트와 테스트가 같은 정의를 쓴다.
// 2026-10-03 연구자 결정(시안 C): 왼쪽은 언제나 홈 사이드바 하나, 프로젝트 단계는 본문 위 번호 단계 줄(ProjectStageBar).

export interface NavSubItem {
  to: string
  label: string
  /** 단계 번호처럼 이름 앞에 옅게 붙이는 글자 */
  prefix?: string
  /** 이름 앞 아이콘(ORFA 사이드바처럼 하위 항목마다) */
  icon?: LucideIcon
}

export interface NavGroup {
  key: string
  title: string
  icon: LucideIcon
  items: NavSubItem[]
}

/**
 * 홈 사이드바 메뉴. 프로젝트 목록(/home)으로 가는 길은 '프로젝트' 묶음의 '모든 프로젝트' 한 곳.
 * 프로젝트 안에서는 참고(계산 방법·문헌 근거)를 그 프로젝트 안 주소로 열어 단계 줄이 사라지지 않게 한다.
 */
export function globalNavigationGroups(projectBase?: string): NavGroup[] {
  return [
    {
      key: 'start',
      title: '시작하기',
      icon: Rocket,
      items: [
        { to: '/guide', label: '도구 안내', icon: Compass },
        { to: '/new', label: '새 분석', icon: Plus },
        { to: '/evaluate', label: '평가체계로 평가', icon: ClipboardCheck },
      ],
    },
    {
      key: 'reference',
      title: '참고',
      icon: BookOpen,
      items: [
        { to: projectBase ? `${projectBase}/methods` : '/methods', label: '계산 방법', icon: BookOpen },
        { to: projectBase ? `${projectBase}/evidence` : '/methods/evidence', label: '문헌 근거·Q&A', icon: Library },
      ],
    },
  ]
}

export interface ProjectStage {
  to: string
  label: string
  /** 0~6 단계 번호. 개요·결과·권역 자료는 번호 없음 */
  num?: string
}

/**
 * 프로젝트 단계 줄(본문 위). 개요 → 0~6 → 내 포장 진단 순서, 권역 자료는 권역 집계가 있는 제공 자료에만 덧붙인다.
 * 노드 흐름은 단계가 아니라 같은 절차를 한 화면에 보는 방법이라 줄 오른쪽 보기 전환으로 뺀다(projectFlowPath).
 */
export function projectStages(base: string, hasRegions: boolean): { steps: ProjectStage[]; extra: ProjectStage[] } {
  return {
    steps: [
      { to: `${base}/overview`, label: '개요' },
      { to: `${base}/data`, label: '자료 확인', num: '0' },
      { to: `${base}/distribution`, label: '분포·전처리', num: '1' },
      { to: `${base}/indicators`, label: '대표지표 선발', num: '2' },
      { to: `${base}/scoring`, label: '점수화', num: '3' },
      { to: `${base}/integration`, label: '가중·통합', num: '4' },
      { to: `${base}/validation`, label: '검증·저장', num: '5' },
      { to: `${base}/assessment`, label: '건강성 평가', num: '6' },
      { to: `${base}/diagnosis`, label: '내 포장 진단' },
    ],
    extra: hasRegions ? [{ to: `${base}/regions`, label: '권역 자료' }] : [],
  }
}

export function projectFlowPath(base: string): string {
  return `${base}/flow`
}


/** 주소가 하위 항목과 같은지(끝 슬래시 무시). */
export function isActivePath(pathname: string, to: string): boolean {
  return pathname.replace(/\/+$/, '') === to
}
