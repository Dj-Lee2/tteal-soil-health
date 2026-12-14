/**
 * 약어 풀이 — 화면에 약어가 처음 나오는 자리 바로 아래 한 줄로 보인다(마우스를 올려야 나오는 title 대신).
 * 11-11 impeccable critique: Norm 값·RMDS·NA·EO·CND·AICc·R²·TDS를 풀이 없이 썼다. AGENTS.md: 약어는 설명과 함께.
 */
const TERMS = {
  MDS: '최소자료군(minimum data set) — 전체 지표 가운데 대표지표만 남긴 묶음',
  'PCA-MDS': '주성분분석(PCA)으로 상관된 지표를 성분으로 묶고, 성분마다 대표지표를 고르는 방식',
  RMDS: '영역층화 MDS — 물리·화학·생물 영역마다 따로 대표지표를 고르는 방식',
  NA: '네트워크 분석 — 지표 간 상관 연결망에서 중심성이 큰 지표를 고르는 방식',
  EO: '전문가 의견(expert opinion) — 연구자가 대표지표를 직접 지정',
  'EO-MDS': '전문가 선정 최소자료군(EO-MDS) — 연구진이 합의한 물리 2·화학 6·생물 2개 대표지표 세트',
  CND: '누적정규분포(cumulative normal distribution) 점수 함수',
  AICc: '소표본 보정 아카이케 정보기준 — 값이 작을수록 관측 분포에 잘 맞는 함수',
  'R²': '결정계수 — 두 지수가 선형으로 함께 움직이는 정도(0–1)',
  TDS: '전체 자료군(total data set) — 지표 전체·선형 점수·균등 가중으로 낸 기준 지수',
  SI: '민감도 지수 — SHI가 가장 높은 권역과 가장 낮은 권역의 비(지수 척도에 따라 달라짐)',
  'ε²': '권역 판별력 — Kruskal–Wallis 효과크기, 포장 지수 순위의 차이 중 권역으로 설명되는 몫(0–1)',
} as const

export type TermKey = keyof typeof TERMS

export function TermList({ terms, className }: { terms: TermKey[]; className?: string }) {
  return (
    <dl className={`term-list${className ? ` ${className}` : ''}`} aria-label="약어 풀이">
      {terms.map((term) => (
        <div key={term} className="term-list__item">
          <dt>{term}</dt>
          <dd>{TERMS[term]}</dd>
        </div>
      ))}
    </dl>
  )
}
