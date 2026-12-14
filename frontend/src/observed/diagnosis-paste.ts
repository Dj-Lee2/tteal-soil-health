// 내 포장 진단 입력칸에 엑셀에서 복사한 값을 한 번에 붙여 넣는다.
// - 두 줄(열 이름 줄 + 값 줄): 열 이름으로 지표를 찾아 채운다(업로드와 같은 이름 사전).
// - 양식 전체 행: 선택 상태로 화면 표시 순서가 달라도 양식 열 순서로 연결한다.
// - 그 밖의 한 줄(값만): 선택 칸에서는 선택 지표 순서, 미선택 칸에서는 전체 화면 순서.
// 숫자 이후의 읽을 수 없는 칸은 비워 두고 몇 칸인지 알린다. 새 계산·기준 없음.
import { KNOWN_INDICATORS } from '../workspace/catalog'
import { normalizeColumnName } from '../workspace/csv-import'

export interface PasteOutcome {
  /** 지표 key → 입력칸에 넣을 글자 */
  values: Record<string, string>
  filled: number
  skipped: number
  mode: 'by-name' | 'in-order' | 'template-order'
  /** 붙여 넣은 숫자 이후 대상 칸이 부족해 적용하지 못한 값 */
  remaining?: number
}

/** 한 줄을 칸으로 나눈다. 엑셀 복사는 탭, CSV 줄은 쉼표(따옴표로 감싼 "1,234"는 한 칸). */
function splitCells(line: string): string[] {
  const delimiter = line.includes('\t') ? '\t' : line.includes(';') && !line.includes(',') ? ';' : ','
  const cells: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i]
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        cell += '"'
        i += 1
      } else quoted = !quoted
    } else if (char === delimiter && !quoted) {
      cells.push(cell.trim())
      cell = ''
    } else cell += char
  }
  cells.push(cell.trim())
  return cells
}

function numericText(cell: string): string | null {
  const token = cell.replace(/,/g, '').replace(/%$/, '').trim()
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(token)) return null
  return token
}

/** 붙여 넣은 글자가 여러 칸(탭·쉼표 구분 또는 두 줄)이면 해석하고, 한 칸이면 null(보통 입력으로 둔다). */
export function parseDiagnosisPaste(
  text: string,
  indicators: readonly { key: string; displayName: string }[],
  order: readonly string[],
  startKey: string,
  templateOrder?: readonly string[],
  selectedOrder?: readonly string[],
): PasteOutcome | null {
  const lines = text.replace(/\r/g, '').split('\n').filter((line) => line.trim() !== '')
  if (lines.length === 0) return null
  const firstCells = splitCells(lines[0])
  if (lines.length === 1 && firstCells.length < 2) return null

  const values: Record<string, string> = {}
  let filled = 0
  let skipped = 0

  if (lines.length >= 2) {
    // 열 이름 줄: 이 화면 지표의 이름·별칭과 맞춘다
    const aliasToKey = new Map<string, string>()
    for (const indicator of indicators) {
      aliasToKey.set(normalizeColumnName(indicator.displayName), indicator.key)
      aliasToKey.set(normalizeColumnName(indicator.key), indicator.key)
    }
    for (const known of KNOWN_INDICATORS) {
      if (!indicators.some((indicator) => indicator.key === known.key)) continue
      for (const alias of known.aliases) aliasToKey.set(normalizeColumnName(alias), known.key)
    }
    const valueCells = splitCells(lines[1])
    firstCells.forEach((header, column) => {
      const key = aliasToKey.get(normalizeColumnName(header))
      if (!key) return
      const cell = valueCells[column] ?? ''
      if (cell === '') return
      const number = numericText(cell)
      if (number === null) skipped += 1
      else {
        values[key] = number
        filled += 1
      }
    })
    if (filled + skipped > 0) return { values, filled, skipped, mode: 'by-name' }
  }

  // 값만 한 줄: 토지이용·권역 같은 앞쪽 문자 칸(빈 칸 포함)은 위치를 차지하지 않는다.
  // 첫 숫자 뒤의 비숫자 칸은 해당 지표를 비워 두고 다음 지표로 진행한다.
  const start = Math.max(0, order.indexOf(startKey))
  const firstNumber = firstCells.findIndex((cell) => numericText(cell) !== null)
  if (firstNumber < 0) return { values, filled, skipped, mode: 'in-order' }
  // 양식 전체 행은 선택/미선택에 따른 화면 재배치와 무관하게 양식 열 이름에 연결한다.
  const templateRow = templateOrder && templateOrder.length > 0 && firstCells.length - firstNumber === templateOrder.length
  const targetOrder = templateRow ? templateOrder : selectedOrder?.includes(startKey) ? selectedOrder.slice(selectedOrder.indexOf(startKey)) : order.slice(start)
  const remaining = Math.max(0, firstCells.length - firstNumber - targetOrder.length)
  firstCells.slice(firstNumber).forEach((cell, offset) => {
    const key = targetOrder[offset]
    if (!key || cell === '') return
    const number = numericText(cell)
    if (number === null) skipped += 1
    else {
      values[key] = number
      filled += 1
    }
  })
  return { values, filled, skipped, mode: templateRow ? 'template-order' : 'in-order', ...(remaining ? { remaining } : {}) }
}
