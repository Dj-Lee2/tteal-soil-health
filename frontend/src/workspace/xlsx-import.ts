import { strFromU8, unzipSync } from 'fflate'
import { DatasetImportError, hasRecognizedIndicatorHeaders, inspectLocalDatasetCsv, inspectEvaluationTable, type EvaluationImport, type LocalImportOptions, type LocalImportResult } from './csv-import'
import type { SoilSystem } from '../context/SoilSystemContext'
import type { ParsedLocalDataset } from './types'

function parseXml(text: string): Document {
  const parser = new DOMParser()
  const doc = parser.parseFromString(text, 'application/xml')
  const error = doc.getElementsByTagName('parsererror')[0]
  if (error) throw new DatasetImportError('invalid_spreadsheet', '엑셀 파일 구조를 읽지 못했습니다. 파일을 다시 저장한 뒤 올려 주세요.')
  return doc
}

function nodesByLocalName(root: ParentNode, name: string): Element[] {
  return Array.from(root.querySelectorAll('*')).filter((node) => node.localName === name) as Element[]
}

function firstChildText(node: Element, name: string): string {
  return nodesByLocalName(node, name)[0]?.textContent ?? ''
}

function columnIndex(ref: string): number {
  const letters = ref.match(/^[A-Za-z]+/)?.[0] ?? ''
  let index = 0
  for (const letter of letters.toUpperCase()) {
    index = index * 26 + letter.charCodeAt(0) - 64
  }
  return Math.max(0, index - 1)
}

function csvEscape(value: string): string {
  const normalized = value.replace(/\r\n?/g, '\n')
  return /[",\n]/.test(normalized) ? `"${normalized.replace(/"/g, '""')}"` : normalized
}

function tableToCsv(table: readonly (readonly string[])[]): string {
  return table.map((row) => row.map(csvEscape).join(',')).join('\n')
}

function normalizeTarget(target: string): string {
  const clean = target.replace(/^\/+/, '')
  return clean.startsWith('xl/') ? clean : `xl/${clean}`
}

function readString(zip: Record<string, Uint8Array>, path: string): string | null {
  const bytes = zip[path]
  return bytes ? strFromU8(bytes) : null
}

function sharedStrings(zip: Record<string, Uint8Array>): string[] {
  const xml = readString(zip, 'xl/sharedStrings.xml')
  if (!xml) return []
  const doc = parseXml(xml)
  return nodesByLocalName(doc, 'si').map((item) => (
    nodesByLocalName(item, 't').map((text) => text.textContent ?? '').join('')
  ))
}

function worksheets(zip: Record<string, Uint8Array>): { name: string; path: string }[] {
  const workbook = readString(zip, 'xl/workbook.xml')
  const rels = readString(zip, 'xl/_rels/workbook.xml.rels')
  if (!workbook || !rels) return [{ name: '첫 시트', path: 'xl/worksheets/sheet1.xml' }]

  const relDoc = parseXml(rels)
  const relationshipTarget = new Map<string, string>()
  for (const rel of nodesByLocalName(relDoc, 'Relationship')) {
    const id = rel.getAttribute('Id')
    const target = rel.getAttribute('Target')
    if (id && target) relationshipTarget.set(id, normalizeTarget(target))
  }
  return nodesByLocalName(parseXml(workbook), 'sheet')
    .filter((sheet) => sheet.getAttribute('state') !== 'hidden')
    .flatMap((sheet) => {
      const relId = sheet.getAttribute('r:id') ?? sheet.getAttribute('id')
      const path = relId ? relationshipTarget.get(relId) : undefined
      return path ? [{ name: sheet.getAttribute('name') ?? '시트', path }] : []
    })
}

function sheetTable(zip: Record<string, Uint8Array>, path: string): string[][] {
  const xml = readString(zip, path)
  if (!xml) throw new DatasetImportError('invalid_spreadsheet', '엑셀 파일에서 첫 번째 시트를 찾지 못했습니다.')
  const strings = sharedStrings(zip)
  const doc = parseXml(xml)
  const rows: string[][] = []
  for (const row of nodesByLocalName(doc, 'row')) {
    const values: string[] = []
    for (const cell of nodesByLocalName(row, 'c')) {
      const ref = cell.getAttribute('r') ?? ''
      const index = ref ? columnIndex(ref) : values.length
      const type = cell.getAttribute('t') ?? ''
      const raw = firstChildText(cell, 'v')
      let value = raw
      if (type === 's') value = strings[Number(raw)] ?? ''
      else if (type === 'inlineStr') value = nodesByLocalName(cell, 't').map((text) => text.textContent ?? '').join('')
      else if (type === 'b') value = raw === '1' ? 'TRUE' : 'FALSE'
      else if (type === 'e') value = ''
      values[index] = value
    }
    const trimmed = values.map((value) => (value ?? '').trim())
    if (trimmed.some((value) => value !== '')) rows.push(trimmed)
  }
  return rows
}

function limitedUnzip(bytes: ArrayBuffer | Uint8Array): Record<string, Uint8Array> {
  let total = 0
  const limit = 50 * 1024 * 1024
  return unzipSync(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), {
    filter: (entry) => {
      total += entry.originalSize
      if (total > limit) throw new DatasetImportError('value_out_of_range', '파일이 너무 큽니다. 압축을 푼 크기는 50MB 이하만 처리할 수 있습니다.')
      return true
    },
  })
}

export function inspectEvaluationXlsx(bytes: ArrayBuffer | Uint8Array, landUse: SoilSystem): EvaluationImport {
  const zip = limitedUnzip(bytes)
  for (const sheet of worksheets(zip)) {
    const table = sheetTable(zip, sheet.path)
    if (hasRecognizedIndicatorHeaders(table)) return inspectEvaluationTable(table, landUse)
  }
  throw new DatasetImportError('no_indicators', '엑셀에서 알아볼 수 있는 지표 열이 있는 시트를 찾지 못했습니다.')
}

export function inspectLocalDatasetXlsx(bytes: ArrayBuffer | Uint8Array, options: LocalImportOptions): LocalImportResult {
  const zip = limitedUnzip(bytes)
  const sheets = worksheets(zip)
  let recognizedEmptySheet = false
  let emptyIndicatorError: DatasetImportError | null = null
  for (const sheet of sheets) {
    const table = sheetTable(zip, sheet.path)
    if (!hasRecognizedIndicatorHeaders(table)) continue
    if (table.length < 2) { recognizedEmptySheet = true; continue }
    try {
      const result = inspectLocalDatasetCsv(tableToCsv(table), options)
      return { ...result, preview: { ...result.preview, sheetName: sheet.name } }
    } catch (error) {
      // Only a sheet without recognizable indicator columns is skipped. A malformed data sheet must still report its error.
      if (!(error instanceof DatasetImportError) || error.code !== 'no_indicators') throw error
      emptyIndicatorError ??= error
    }
  }
  if (emptyIndicatorError) throw emptyIndicatorError
  if (recognizedEmptySheet) throw new DatasetImportError('empty_file', '열 이름 아래에 측정값 행이 없습니다. 포장마다 한 행씩 값을 넣어 올려 주세요.')
  throw new DatasetImportError('no_indicators', '엑셀에서 알아볼 수 있는 지표 열이 있는 시트를 찾지 못했습니다. 모든 시트를 확인했습니다.')
}

export function parseLocalDatasetXlsx(bytes: ArrayBuffer | Uint8Array, options: LocalImportOptions): ParsedLocalDataset {
  return inspectLocalDatasetXlsx(bytes, options).dataset
}
