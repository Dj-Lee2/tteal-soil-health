import type { CurveFamily, IntegrationKey, ShiResult, WeightingKey } from './shi-recompute'

// ③④⑤·작업대가 함께 쓰는 표시용 상수·소품.

export const GRADE_TONE: Record<string, string> = {
  '매우 낮음': 'shi-grade--vlow',
  '불량': 'shi-grade--vlow', '미흡': 'shi-grade--low', '양호': 'shi-grade--high', '매우 양호': 'shi-grade--vhigh',
  '낮음': 'shi-grade--low',
  '보통': 'shi-grade--mid',
  '높음': 'shi-grade--high',
  '매우 높음': 'shi-grade--vhigh',
}

export const WEIGHTING_OPTIONS: { key: WeightingKey; label: string }[] = [
  { key: 'equal', label: '균등' },
  { key: 'domain_balanced', label: '영역균형' },
  { key: 'commonality', label: '공통성' },
  { key: 'variance_ratio', label: '분산비율' },
  { key: 'repca', label: 'PCA 가중' },
  { key: 'entropy', label: '엔트로피' },
  { key: 'critic', label: 'CRITIC' },
]

export const INTEGRATION_OPTIONS: { key: IntegrationKey; label: string }[] = [
  { key: 'additive', label: '단순가법' },
  { key: 'nemerow', label: 'Nemerow' },
  { key: 'area', label: '면적법' },
]

export const CURVE_OPTIONS: { key: CurveFamily; label: string }[] = [
  { key: 'step', label: '계단형' },
  { key: 'linear', label: '선형' },
  { key: 'nonlinear', label: '비선형' },
  { key: 'cnd', label: 'CND' },
  { key: 'aicc', label: 'AICc 자동' },
]

export const curveShortLabel = (c: CurveFamily): string => CURVE_OPTIONS.find((o) => o.key === c)?.label ?? c

export function GradeBar({ result }: { result: ShiResult }) {
  const total = result.overall.n
  return (
    <div className="shi-grade-bar" role="img" aria-label="등급 분포">
      {result.grades.map((grade) => {
        if (grade.count === 0 || total === 0) return null
        return (
          <span
            key={grade.label}
            className={`shi-grade-bar__seg ${GRADE_TONE[grade.label] ?? ''}`}
            style={{ width: `${(grade.count / total) * 100}%` }}
            title={`${grade.label} ${grade.count}`}
          />
        )
      })}
    </div>
  )
}
