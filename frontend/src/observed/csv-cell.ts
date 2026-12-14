/** 스프레드시트 수식 시작 글자는 텍스트로 고정한다. 숫자(음수 포함)는 유지한다. */
export function escapeCsvCell(cell: string): string {
  const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(cell)
  const safe = !numeric && /^[=+\-@\t\r]/.test(cell) ? `'${cell}` : cell
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}
