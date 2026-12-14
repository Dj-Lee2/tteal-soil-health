import { BookOpen } from 'lucide-react'
import { Link } from 'react-router'
import { useSoilSystem } from '../context/SoilSystemContext'

// 단계 화면 맨 아래 한 줄: 이 단계의 계산 방법·근거는 '계산 방법' 문서의 그 절로 간다.
// 2026-10-02 중복 정리 — 단계마다 있던 접이 패널 '방법 설명·근거' 5개를 '계산 방법' 문서 하나로 모았다
// (내용: pages/MethodologyPage.tsx, 각 절 본문은 method-reference-content.tsx).

export type MethodReferenceStage = 'candidates' | 'selection' | 'scoring' | 'integration' | 'validation' | 'assessment'
type LinkedStage = MethodReferenceStage

export const METHOD_SECTION_ID: Record<LinkedStage, string> = {
  candidates: 'method-distribution',
  selection: 'method-selection',
  scoring: 'method-scoring',
  integration: 'method-integration',
  validation: 'method-validation',
  assessment: 'method-assessment',
}

export const METHOD_STAGE_LABEL: Record<LinkedStage, string> = {
  candidates: '1 분포·전처리',
  selection: '2 대표지표 선발',
  scoring: '3 점수화',
  integration: '4 가중·통합',
  validation: '5 검증·저장',
  assessment: '6 건강성 평가',
}

export function MethodReferenceLink({ stage }: { stage: LinkedStage }) {
  const { base } = useSoilSystem()
  return (
    <p className="method-link">
      <BookOpen size={16} aria-hidden="true" />
      <Link to={`${base}/methods#${METHOD_SECTION_ID[stage]}`}>{METHOD_STAGE_LABEL[stage]} 계산 방법·근거</Link>
    </p>
  )
}
