import { INDICATOR_CATALOGS, knownIndicator } from './catalog'
import { createDatasetTemplateXlsx } from './xlsx-template'
import type { SoilSystem } from '../context/SoilSystemContext'

// 올릴 파일 양식(첫 행 = 토지이용·권역·지표 이름). 새 분석과 도구 안내가 함께 쓴다.

export function landUseLabel(landUse: SoilSystem): string {
  return landUse === 'paddy' ? '논' : '밭'
}

function templateIndicators(landUse: SoilSystem) {
  // 제공 자료의 지표 순서는 영역 안에서 유지하고, 화면처럼 물리→화학→생물로 묶는다.
  // 업로드 파서는 열 이름으로 값을 연결하므로 사전의 내부 열 순서는 바꾸지 않는다.
  const catalog = INDICATOR_CATALOGS[landUse]
  const domains = ['physical', 'chemical', 'biological']
  return domains.flatMap((domain) => catalog.filter((ind) => knownIndicator(ind.key)?.domain === domain))
}

export function datasetTemplateIndicatorKeys(landUse: SoilSystem): string[] {
  return templateIndicators(landUse).map((ind) => ind.key)
}

export function datasetTemplateHeaders(landUse: SoilSystem): string[] {
  return ['토지이용', '권역', '토성', ...templateIndicators(landUse).map((ind) => {
    const unit = knownIndicator(ind.key, landUse)?.unit
    return unit ? `${ind.displayName} ${unit.startsWith('(') ? unit : `(${unit})`}` : ind.displayName
  })]
}

export function downloadDatasetTemplateXlsx(landUse: SoilSystem) {
  const label = landUseLabel(landUse)
  const bytes = createDatasetTemplateXlsx(datasetTemplateHeaders(landUse), { sheetName: `${label} 양식`, landUseLabel: label })
  const payload = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(payload).set(bytes)
  const blob = new Blob([payload], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `토양건강성-${label}-양식.xlsx`
  anchor.rel = 'noopener'
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}
