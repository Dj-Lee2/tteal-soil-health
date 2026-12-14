export function formatCount(value?: number): string {
  return value === undefined ? 'API 응답 없음' : new Intl.NumberFormat('ko-KR').format(value)
}

export function formatPercent(value?: number, digits = 1): string {
  if (value === undefined) return '—'
  const percent = Math.abs(value) <= 1 ? value * 100 : value
  return `${percent.toFixed(digits)}%`
}
