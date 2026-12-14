# ADR 0009 — shadcn sidebar-07 사이드바와 new-york(neutral) 디자인 시스템

- 상태: 승인·구현
- 날짜: 2026-10-02

## 맥락

ADR 0008(문서 사이트식 대시보드)을 배포한 뒤 연구자이 `npx shadcn@latest add sidebar-07`을 참고해 바꾸라고 했다.
디자인 시스템도 바꿔도 된다고 했다. sidebar-07은 아이콘 줄로 접히는 사이드바다. 구성은 아래와 같다.

- 작업공간 전환(TeamSwitcher)
- 펼치는 메뉴 묶음(NavMain + Collapsible)
- 프로젝트 목록(NavProjects, 항목마다 ⋯ 메뉴)
- 바닥 사용자 메뉴(NavUser)
- 가장자리 막대(SidebarRail)

본문 쪽은 SidebarInset 머리띠에 SidebarTrigger와 Breadcrumb를 둔다.

이 저장소는 Tailwind나 Radix를 쓰지 않는 순수 CSS + React다. 그래서 shadcn CLI로 컴포넌트를 바로 들일 수 없다.

## 결정

- **구조는 sidebar-07을 그대로 옮긴다.** 의존성은 새로 들이지 않는다(lucide-react만 기존대로 쓴다).
  - `AppSidebar.tsx`의 구성은 아래와 같다.
    - WorkspaceSwitcher: TeamSwitcher 자리. 프로젝트 안팎을 같은 자리에서 보여 준다.
    - NavMain: 아이콘, 이름, 펼침 화살표, 하위 항목.
    - NavProjects: 최근 5개 프로젝트, ⋯ 메뉴, 프로젝트 목록.
    - SidebarFooter: NavUser 자리. 계정이 없으므로 화면 테마를 둔다.
    - SidebarRail.
  - 메뉴 정의는 `sidebar-nav.ts` 한 곳에 둔다. 사이드바는 주소에서 현재 프로젝트를 찾아 직접 그린다. 이전처럼 프로젝트 화면이 portal로 넣는 방식은 없앴다.
  - `collapsible="icon"`: 펼치면 16rem, 접으면 3rem이다. 접으면 묶음 아이콘이 그 묶음 첫 화면으로 가는 링크가 되고, 이름은 툴팁으로 보여 준다.
    - 접기 방법: 머리띠 단추, ⌘B / Ctrl+B, Rail 막대.
    - 접은 상태는 저장해 두고 다음에도 그대로 연다.
  - DropdownMenu는 직접 만든 작은 메뉴다.
    - 화면 기준 고정 좌표로 띄운다. side=right이면 오른쪽 4px에 뜬다.
    - 키보드: ↑↓·Home·End로 움직이고, Esc로 닫으면 초점이 단추로 돌아간다. 바깥을 누르면 닫힌다.
- **디자인 토큰은 shadcn new-york v4 neutral 값(oklch)을 쓴다.**
  - 기존 시맨틱 이름(`--canvas`, `--ink`, `--line`, `--surface-*`, `--green`, `--action-fill` …)은 새 값에 다시 잇는다. 그래서 각 화면 CSS를 하나하나 고치지 않아도 색, 모서리, 그림자가 함께 바뀐다.
  - 주 동작색은 파랑에서 primary(거의 검정)로 바뀐다. 다크 모드에서는 거의 흰색이다.
  - 등급, 경고, 차트 2~5처럼 의미가 있는 색은 그대로 둔다.
- **크기는 shadcn을 따르되 손가락 입력은 예외로 둔다.**
  - 메뉴 32px, 하위 항목 28px, 머리 48px, 머리띠 64px(접으면 48px).
  - 전역 44px 최소 높이는 데스크톱 사이드바와 메뉴에서만 푼다. `pointer: coarse`와 드로어는 44px를 유지한다.
  - 1100px 이하에서는 접기 단추를 숨기고 메뉴 단추(드로어)만 둔다.
- 메뉴 이름, 주소, 단계 화면, 계산, 저장 형식은 바꾸지 않는다. 단계 상태 글자도 계속 붙이지 않는다.

## 검증

- Vitest 417개:
  - 밖/안 묶음과 하위 항목, Collapsible 접고 펴기.
  - 작업공간 전환 메뉴: 키보드, Esc 초점 복귀.
  - 아이콘 줄: 툴팁 링크, 프로젝트 묶음 숨김, 상태 기억, Ctrl+B.
- Chromium 스모크:
  - 크기: 256/48px, 머리 48px, 메뉴 32px, 머리띠 64px.
  - 하위 항목 왼쪽 선 1px, 전환 메뉴가 단추 오른쪽 4px에 뜨는지.
  - 아이콘 줄에서 글자 0개, 툴팁 4개.
  - 다크 토큰을 sRGB 화소로 비교.
  - 390px 화면에서 가로 넘침 0, 손가락 대상 44px.
  - Axe 54건 위반 0.
