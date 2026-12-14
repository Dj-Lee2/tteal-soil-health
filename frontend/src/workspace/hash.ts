import type { LocalDatasetRecord, LocalDatasetRecordV2, LocalDatasetRecordV3, LocalDatasetRecordV4 } from './types'

export async function sha256Bytes(bytes: BufferSource): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function sha256Text(text: string): Promise<string> {
  return sha256Bytes(new TextEncoder().encode(text))
}

export type LocalDatasetContent = Pick<
  LocalDatasetRecord,
  'landUse' | 'referenceContentSha256' | 'indicatorKeys' | 'values' | 'regions' | 'analysisUnit'
> & Partial<Pick<LocalDatasetRecordV2, 'indicators' | 'mdsExcluded'>> & Partial<Pick<LocalDatasetRecordV3, 'measurementMethodConfirmed'>> & Partial<Pick<LocalDatasetRecordV4, 'textures'>>

// v1/v2 자료는 기존 해시를 그대로 다시 계산해야 한다. v3만 측정법 확인값을 직렬화한다.
export function canonicalLocalDatasetContent(dataset: LocalDatasetContent): string {
  return JSON.stringify({
    landUse: dataset.landUse,
    referenceContentSha256: dataset.referenceContentSha256,
    indicatorKeys: dataset.indicatorKeys,
    values: dataset.values,
    regions: dataset.regions,
    analysisUnit: dataset.analysisUnit,
    ...(dataset.indicators ? {
      indicators: dataset.indicators.map((indicator) => [indicator.key, indicator.displayName, indicator.domain, indicator.direction, indicator.source]),
      // 짝 제외는 예전과 같은 [key, pairKey, r](해시가 바뀌지 않게), 묶음 제외는 [key, groupKeys, r2].
      mdsExcluded: (dataset.mdsExcluded ?? []).map((entry) => ('pairKey' in entry ? [entry.key, entry.pairKey, entry.r] : [entry.key, entry.groupKeys, entry.r2])),
    } : {}),
    ...(dataset.measurementMethodConfirmed !== undefined ? { measurementMethodConfirmed: dataset.measurementMethodConfirmed } : {}),
    ...(dataset.textures !== undefined ? { textures: dataset.textures.map((item) => item ? [item.texture, item.clay] : null) } : {}),
  })
}

export async function hasValidLocalDatasetContent(dataset: LocalDatasetRecord): Promise<boolean> {
  return (await sha256Text(canonicalLocalDatasetContent(dataset))) === dataset.contentSha256
}
