import {
  DEFAULT_PCA_OPTIONS,
  RETENTION_RULES,
  ROTATION_RULES,
  SCREEN_DEFAULT_PCA_OPTIONS,
  SELECTION_RULES,
  type PcaOptions,
  type RetentionRule,
  type RotationRule,
  type SelectionRule,
} from './mds-analysis'
import { hasStoredValue, type MdsSelectionProvenance } from './mds-selection'

// PCA 설정 저장(2 대표지표 선발 화면과 노드 흐름이 같은 키를 쓴다). 예전 저장값(새 칸 없음)은 기본값으로 채운다.

export function loadPcaOptions(storageKey: string, maximum: number, defaultManual: number, defaults: PcaOptions = DEFAULT_PCA_OPTIONS): PcaOptions {
  // 저장값이 없을 때만 `defaults`를 쓴다. 저장값의 빠진 칸은 예전 기준(Kaiser 등)으로 채운다 — 예전 저장 설정의 뜻이 바뀌지 않게.
  const fallback = { ...defaults, manualComponents: defaultManual }
  try {
    const raw = globalThis.localStorage?.getItem(storageKey)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<Record<keyof PcaOptions, unknown>>
    const manual = Number(parsed.manualComponents)
    const loading = Number(parsed.loadingThreshold)
    const redundancy = Number(parsed.redundancyR)
    const cumulative = Number(parsed.cumulativeTarget)
    const legacy = { ...DEFAULT_PCA_OPTIONS, manualComponents: defaultManual }
    return {
      corr: parsed.corr === 'spearman' ? 'spearman' : 'pearson',
      retention: RETENTION_RULES.includes(parsed.retention as RetentionRule) ? parsed.retention as RetentionRule : 'kaiser',
      manualComponents: Number.isInteger(manual) && manual >= 1 && manual <= maximum ? manual : defaultManual,
      selection: SELECTION_RULES.includes(parsed.selection as SelectionRule) ? parsed.selection as SelectionRule : 'top',
      loadingThreshold: Number.isFinite(loading) && loading >= 0 && loading <= 1 ? loading : legacy.loadingThreshold,
      redundancyR: Number.isFinite(redundancy) && redundancy >= 0 && redundancy <= 1 ? redundancy : legacy.redundancyR,
      cumulativeTarget: Number.isFinite(cumulative) && cumulative > 0 && cumulative <= 1 ? cumulative : legacy.cumulativeTarget,
      rotation: ROTATION_RULES.includes(parsed.rotation as RotationRule) ? parsed.rotation as RotationRule : 'none',
    }
  } catch {
    return fallback
  }
}

export function savePcaOptions(storageKey: string, options: PcaOptions): void {
  try {
    globalThis.localStorage?.setItem(storageKey, JSON.stringify(options))
  } catch {
    // 옵션 저장 실패는 현재 분석을 막지 않는다. 다음 단계 hand-off 실패는 별도로 차단한다.
  }
}

/** 적용된 선발 기록에 담긴 PCA 설정(PCA-MDS·방법 비교). 그 밖의 방법이면 null. */
export function pcaOptionsFromProvenance(applied: MdsSelectionProvenance | null): PcaOptions | null {
  if (applied?.methodKey === 'pca') {
    const pca = applied.pca
    return {
      corr: pca.corr,
      retention: pca.retention,
      manualComponents: pca.manualComponents,
      selection: pca.selection,
      loadingThreshold: pca.loadingThreshold,
      redundancyR: pca.redundancyR,
      cumulativeTarget: pca.cumulativeTarget ?? DEFAULT_PCA_OPTIONS.cumulativeTarget,
      rotation: pca.rotation ?? 'none',
    }
  }
  if (applied?.methodKey === 'consensus') {
    const saved = applied.consensus?.pcaOptions
    // 설정이 빠진 방법 비교 기록은 그때 기본(Kaiser)으로 만든 것이다.
    if (!saved) return { ...DEFAULT_PCA_OPTIONS }
    return { ...saved, cumulativeTarget: saved.cumulativeTarget ?? DEFAULT_PCA_OPTIONS.cumulativeTarget }
  }
  return null
}

/**
 * 화면의 PCA 설정(2 대표지표 선발·노드 흐름). 저장값이 있으면 그대로 읽는다. 저장값이 없으면 지금 적용된 선발이
 * PCA-MDS·방법 비교일 때 그 기록의 설정을 이어 쓰고 — 예전에 노드 흐름에서만 적용해 설정 칸이 저장되지 않은
 * 프로젝트가 새 화면 기본(병렬분석)으로 바뀌어 다시 선발할 때 결과가 달라지지 않게 — 기록도 없으면 화면 기본.
 */
export function loadScreenPcaOptions(
  storageKey: string,
  maximum: number,
  defaultManual: number,
  applied: MdsSelectionProvenance | null,
): PcaOptions {
  const seeded = hasStoredValue(storageKey) ? null : pcaOptionsFromProvenance(applied)
  if (!seeded) return loadPcaOptions(storageKey, maximum, defaultManual, SCREEN_DEFAULT_PCA_OPTIONS)
  const manual = seeded.manualComponents
  return {
    ...seeded,
    manualComponents: Number.isInteger(manual) && manual >= 1 && manual <= maximum ? manual : defaultManual,
  }
}
