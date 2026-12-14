import { DatasetImportError } from './csv-import'

export type CsvTextEncoding = 'utf-8' | 'utf-16' | 'cp949'

/**
 * CSV·TXT 파일 바이트를 글자로 바꾼다. 한국어 엑셀은 저장 형식에 따라 인코딩이 다르다.
 * - 'CSV UTF-8(쉼표로 분리)' → UTF-8(BOM 있음)
 * - 'CSV(쉼표로 분리)' → CP949. 브라우저 표준 이름은 'euc-kr'이지만 실제로는 CP949(windows-949) 전체를 읽는다.
 * - '유니코드 텍스트' → UTF-16LE(BOM 있음, 탭 구분)
 * UTF-8로 깨짐 없이 읽히면 UTF-8로 보고, 아니면 CP949로 다시 읽는다. 둘 다 안 되면 오류.
 */
export function decodeCsvBytes(bytes: ArrayBuffer | Uint8Array): { text: string; encoding: CsvTextEncoding } {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  if (view.length >= 2 && ((view[0] === 0xff && view[1] === 0xfe) || (view[0] === 0xfe && view[1] === 0xff))) {
    const label = view[0] === 0xff ? 'utf-16le' : 'utf-16be'
    return { text: new TextDecoder(label).decode(view), encoding: 'utf-16' }
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(view), encoding: 'utf-8' }
  } catch {
    // UTF-8이 아니다 — 한국어 엑셀 기본 CSV(CP949)로 다시 읽는다.
  }
  try {
    return { text: new TextDecoder('euc-kr', { fatal: true }).decode(view), encoding: 'cp949' }
  } catch {
    throw new DatasetImportError(
      'invalid_encoding',
      'CSV 텍스트로 읽을 수 없는 파일입니다(이미지·PDF 등은 지원하지 않습니다). 엑셀 파일(.xlsx)을 그대로 올리거나, 엑셀에서 "CSV UTF-8(쉼표로 분리)"로 저장해 올려 주세요.',
    )
  }
}
