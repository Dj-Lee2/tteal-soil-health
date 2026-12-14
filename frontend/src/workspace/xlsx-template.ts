import { strToU8, zipSync } from 'fflate'

function xmlEscape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function cellRef(columnIndex: number, rowIndex: number): string {
  let n = columnIndex + 1
  let letters = ''
  while (n > 0) {
    const mod = (n - 1) % 26
    letters = String.fromCharCode(65 + mod) + letters
    n = Math.floor((n - 1) / 26)
  }
  return `${letters}${rowIndex}`
}

function inlineStringCell(value: string, columnIndex: number, rowIndex: number, style = 0): string {
  const styleAttr = style > 0 ? ` s="${style}"` : ''
  return `<c r="${cellRef(columnIndex, rowIndex)}" t="inlineStr"${styleAttr}><is><t>${xmlEscape(value)}</t></is></c>`
}

function rowXml(values: readonly string[], rowIndex: number, style = 0): string {
  return `<row r="${rowIndex}">${values.map((value, index) => inlineStringCell(value, index, rowIndex, style)).join('')}</row>`
}

function columnWidthXml(count: number): string {
  return `<cols>${Array.from({ length: count }, (_, index) => {
    const width = index < 2 ? 14 : 16
    return `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`
  }).join('')}</cols>`
}

// 채우기 0·1번은 엑셀 예약 자리(none·gray125)다. 1번에 단색을 넣으면 엑셀이 회색 점무늬(gray125)로 그린다 → 머리 줄 연한 회색은 2번.
export function createDatasetTemplateXlsx(headers: readonly string[], options: { sheetName: string; landUseLabel: string }): Uint8Array {
  const blankRows = Array.from({ length: 30 }, (_, index) => {
    const values = headers.map((_, columnIndex) => (columnIndex === 0 ? options.landUseLabel : ''))
    return rowXml(values, index + 2)
  }).join('')
  const sheetName = xmlEscape(options.sheetName.slice(0, 31))
  const sheet = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    columnWidthXml(headers.length),
    '<sheetData>',
    rowXml(headers, 1, 1),
    blankRows,
    '</sheetData>',
    '</worksheet>',
  ].join('')

  return zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'),
    'xl/styles.xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="맑은 고딕"/><family val="2"/><charset val="129"/></font><font><b/><sz val="11"/><name val="맑은 고딕"/><family val="2"/><charset val="129"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF2F2F2"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'),
    'xl/worksheets/sheet1.xml': strToU8(sheet),
  })
}
