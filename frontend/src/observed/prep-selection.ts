import {
  OUTLIER_LABEL,
  OUTLIER_METHODS,
  PREP_ORDERS,
  TRANSFORM_LABEL,
  TRANSFORM_METHODS,
  preprocessPipeline,
  type DistIndicator,
  type OutlierMethod,
  type PrepOrder,
  type TransformMethod,
} from './distribution-stats'

// ①(분포·전처리)에서 고른 지표별 전처리를 ②(MDS 선발)가 소비하는 공유 스토어.
// localStorage에 지속되어 페이지 이동·새로고침에도 유지된다.
// ③ 점수화는 의도적으로 원값을 유지한다(점수 곡선 임계값이 원 단위·문헌 기준이므로).

export interface PrepChoice {
  outlier: OutlierMethod
  transform: TransformMethod
  /** 단계 순서. 없으면 '이상치 → 변환'(예전 저장값과 같다). */
  order?: PrepOrder
}

export type PrepMap = Record<string, PrepChoice>

const STORAGE_KEY = 'soil.prep.v1'

export function prepKey(system: string): string {
  return system === 'upland' ? STORAGE_KEY : `soil.prep.${system}.v1`
}

export const NO_PREP: PrepChoice = { outlier: 'none', transform: 'none' }

/** 두 단계를 모두 쓸 때만 순서가 의미 있다. 그 외에는 기본 순서로 본다. */
export function effectiveOrder(choice: PrepChoice): PrepOrder {
  return choice.order === 'transform_first' && choice.outlier !== 'none' && choice.transform !== 'none'
    ? 'transform_first'
    : 'outlier_first'
}

/** 저장 형식: 기본 순서는 order를 빼서 예전 저장값과 바이트까지 같게 둔다. */
function compactChoice(choice: PrepChoice): PrepChoice {
  return effectiveOrder(choice) === 'transform_first'
    ? { outlier: choice.outlier, transform: choice.transform, order: 'transform_first' }
    : { outlier: choice.outlier, transform: choice.transform }
}

function isValidChoice(value: unknown): value is PrepChoice {
  if (!value || typeof value !== 'object') return false
  const c = value as PrepChoice
  return OUTLIER_METHODS.includes(c.outlier)
    && TRANSFORM_METHODS.includes(c.transform)
    && (c.order === undefined || PREP_ORDERS.includes(c.order))
}

export function loadPrep(storageKey: string = STORAGE_KEY): PrepMap {
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object') return {}
    const map: PrepMap = {}
    for (const [key, choice] of Object.entries(parsed)) {
      if (isValidChoice(choice) && (choice.outlier !== 'none' || choice.transform !== 'none')) {
        map[key] = compactChoice(choice)
      }
    }
    return map
  } catch {
    return {}
  }
}

export function savePrep(map: PrepMap, storageKey: string = STORAGE_KEY): void {
  try {
    const compact: PrepMap = {}
    for (const [key, choice] of Object.entries(map)) {
      if (choice.outlier !== 'none' || choice.transform !== 'none') compact[key] = compactChoice(choice)
    }
    window.localStorage.setItem(storageKey, JSON.stringify(compact))
  } catch {
    /* storage unavailable */
  }
}

export function setPrepChoice(map: PrepMap, key: string, choice: PrepChoice): PrepMap {
  const next = { ...map }
  if (choice.outlier === 'none' && choice.transform === 'none') delete next[key]
  else next[key] = compactChoice(choice)
  return next
}

// 절사(trim)는 값 제거라 지표마다 n이 달라져 상관행렬에 그대로 넣을 수 없다.
// ② 적용 시에는 같은 분위수의 윈저(경계값 대체)로 자동 대체하고 그 사실을 표기한다.
export function mdsSafeOutlier(outlier: OutlierMethod): { method: OutlierMethod; substituted: boolean } {
  if (outlier === 'trim1') return { method: 'winsor1', substituted: true }
  if (outlier === 'trim5') return { method: 'winsor5', substituted: true }
  return { method: outlier, substituted: false }
}

export interface AppliedPrepEntry {
  key: string
  name: string
  outlier: OutlierMethod
  transform: TransformMethod
  order: PrepOrder
  substituted: boolean
}

export interface AppliedPrep {
  indicators: DistIndicator[]
  applied: AppliedPrepEntry[]
}

export function applyPrepToIndicators(indicators: DistIndicator[], prep: PrepMap): AppliedPrep {
  const applied: AppliedPrepEntry[] = []
  const out = indicators.map((ind) => {
    const choice = prep[ind.key]
    if (!choice || (choice.outlier === 'none' && choice.transform === 'none')) return ind
    const safe = mdsSafeOutlier(choice.outlier)
    const order = effectiveOrder({ ...choice, outlier: safe.method })
    const r = preprocessPipeline(ind.values, safe.method, choice.transform, order)
    applied.push({
      key: ind.key,
      name: ind.displayName,
      outlier: safe.method,
      transform: choice.transform,
      order,
      substituted: safe.substituted,
    })
    return { ...ind, values: r.values }
  })
  return { indicators: out, applied }
}

// "윈저 5% 2 · Box-Cox 3 · 변환 먼저 1" 식 방법별 집계 라벨.
export function prepSummaryLabel(applied: AppliedPrepEntry[]): string {
  const counts = new Map<string, number>()
  for (const entry of applied) {
    if (entry.outlier !== 'none') {
      const label = OUTLIER_LABEL[entry.outlier]
      counts.set(label, (counts.get(label) ?? 0) + 1)
    }
    if (entry.transform !== 'none') {
      const label = TRANSFORM_LABEL[entry.transform]
      counts.set(label, (counts.get(label) ?? 0) + 1)
    }
    if (entry.order === 'transform_first') counts.set('변환 먼저', (counts.get('변환 먼저') ?? 0) + 1)
  }
  return [...counts.entries()].map(([label, n]) => `${label} ${n}`).join(' · ')
}
