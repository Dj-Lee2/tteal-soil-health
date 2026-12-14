// 브라우저에서 만든 글을 파일로 내려받는다(서버로 보내지 않음).

export function downloadText(filename: string, mime: string, text: string): void {
  const blob = new Blob([text], { type: mime })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

/** 엑셀이 한글 열 이름을 바로 읽도록 UTF-8 BOM을 붙인 CSV를 내려받는다. */
export function downloadCsv(filename: string, csv: string): void {
  downloadText(filename, 'text/csv;charset=utf-8', `\uFEFF${csv}`)
}

export function todayStamp(): string {
  return new Date().toISOString().slice(0, 10)
}

/** 파일 이름에 쓸 수 없는 글자를 뺀 이름(프로젝트 이름 등). */
export function fileSafeName(name: string): string {
  const printable = [...name].filter((char) => char.charCodeAt(0) >= 0x20).join('')
  return printable.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || '토양건강성'
}
