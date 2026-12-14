import type { ReactNode } from 'react'
import { EvidenceLibraryPage } from './EvidenceLibraryPage'
import { MethodologyPage } from './MethodologyPage'
import { ObservedRegionsPage } from './ObservedRegionsPage'

// 참고 묶음 — 사이드바 '참고' 아래 하위 항목마다 화면 하나(문서 사이트식). 예전 '방법·근거' 탭 화면을 나눴다.
// 각 화면은 같은 머리(묶음 이름 + 제목 + 한 줄 설명) 아래 본문을 둔다.

function ReferencePage({ title, lead, children }: { title: string; lead: string; children: ReactNode }) {
  return (
    <div className="docs-page">
      <div className="docs-page__intro ui-page-header">
        <h1 className="sr-only">{title}</h1>
        <p className="docs-page__lead">{lead}</p>
      </div>
      {children}
    </div>
  )
}

export function MethodsPage() {
  return (
    <ReferencePage title="계산 방법" lead="1~6단계의 계산 정의와 근거입니다.">
      <MethodologyPage />
    </ReferencePage>
  )
}

export function EvidencePage() {
  return (
    <ReferencePage title="문헌 근거·Q&A" lead="지표별 점수 기준과 그 근거 문헌, 문헌 안에서만 답하는 질의응답입니다.">
      <EvidenceLibraryPage embedded />
    </ReferencePage>
  )
}

/** 권역 자료는 권역 집계가 있는 제공 자료 프로젝트 안에서만 연다(라우트가 막는다). */
export function RegionsPage() {
  return (
    <ReferencePage title="권역 자료" lead="권역 간 지표 값의 차이를 효과크기(ε²)로 봅니다. 효과크기가 클수록 권역 간 차이가 뚜렷합니다.">
      <ObservedRegionsPage embedded />
    </ReferencePage>
  )
}
