import { knownIndicator } from './catalog'
import { correlationMatrix, invertMatrix } from '../observed/mds-analysis'
import type { LocalIndicatorExclusion, LocalIndicatorMeta } from './types'

// 업로드 자료의 중복 지표 점검. 제공 데이터에서 공극률을 용적밀도와 함께 PCA에 넣지 않은 것과 같은
// 판단을 연구자 자료에서도 데이터로 찾는다. 자동으로 확정하지 않고 제안만 하며, 연구자가 고른다.

export const DEFAULT_REDUNDANCY_THRESHOLD = 0.95
export const REDUNDANCY_THRESHOLD_OPTIONS = [0.9, 0.95, 0.98] as const

export interface RedundantPair {
  a: string
  b: string
  r: number
  /** 자동 제안에서 빼는 쪽(쌍의 다른 쪽이 이미 빠졌으면 null). */
  suggested: string | null
}

/**
 * 셋 이상이 함께 겹치는 묶음 — 여러 지표의 합(또는 일차 조합)이 거의 일정해 한 지표가 나머지로 정해진다.
 * 예: 모래·미사·점토 함량(합 100). 둘씩은 |r|이 0.5 정도라 짝 점검에 걸리지 않는다.
 */
export interface RedundantGroup {
  members: string[]
  /** 멤버마다 나머지 묶음 지표로 설명되는 R²(members 순서). 기준 이상인 멤버만 뺄 수 있다. */
  memberR2: number[]
  /** 자동 제안에서 빼는 지표. */
  suggested: string
}

export interface RedundancyReport {
  threshold: number
  pairs: RedundantPair[]
  /** 묶음 겹침(10-06부터). 예전 보고에는 없을 수 있다. */
  groups?: RedundantGroup[]
  suggested: string[]
}

/** 묶음 겹침 기준: 한 지표를 같은 묶음의 나머지로 설명하는 R² ≥ 0.99(VIF ≥ 100). */
export const GROUP_R2_THRESHOLD = 0.99

function meanAbsOthers(corr: number[][], index: number): number {
  const row = corr[index]
  if (row.length <= 1) return 0
  let sum = 0
  for (let j = 0; j < row.length; j += 1) if (j !== index) sum += Math.abs(row[j])
  return sum / (row.length - 1)
}

/**
 * |Pearson r| ≥ threshold 인 지표 쌍을 강한 순서로 찾고, 쌍마다 하나를 빼자고 제안한다.
 * 규칙: (1) 사전에서 상대 지표의 파생 지표로 표시된 쪽(공극률 → 용적밀도), (2) 나머지 지표들과의
 * 평균 |r|가 더 큰 쪽, (3) 같으면 나중 열. 이미 빠진 지표가 낀 쌍은 새로 빼지 않는다.
 */
export function proposeRedundancy(
  rows: readonly (readonly number[])[],
  indicators: readonly LocalIndicatorMeta[],
  threshold: number = DEFAULT_REDUNDANCY_THRESHOLD,
): RedundancyReport {
  if (indicators.length < 2 || rows.length < 3) return { threshold, pairs: [], suggested: [] }
  const columns = indicators.map((_, column) => rows.map((row) => row[column]))
  const corr = correlationMatrix(columns, 'pearson')
  const raw: { i: number; j: number; r: number }[] = []
  for (let i = 0; i < indicators.length; i += 1) {
    for (let j = i + 1; j < indicators.length; j += 1) {
      if (Math.abs(corr[i][j]) >= threshold) raw.push({ i, j, r: corr[i][j] })
    }
  }
  raw.sort((x, y) => Math.abs(y.r) - Math.abs(x.r) || x.i - y.i || x.j - y.j)
  const excluded = new Set<number>()
  const pairs: RedundantPair[] = raw.map(({ i, j, r }) => {
    let drop: number | null = null
    if (!excluded.has(i) && !excluded.has(j)) {
      const derivedI = knownIndicator(indicators[i].key)?.derivedFrom === indicators[j].key
      const derivedJ = knownIndicator(indicators[j].key)?.derivedFrom === indicators[i].key
      if (derivedI !== derivedJ) drop = derivedI ? i : j
      else {
        const mi = meanAbsOthers(corr, i)
        const mj = meanAbsOthers(corr, j)
        drop = mi > mj ? i : j
      }
      excluded.add(drop)
    }
    return { a: indicators[i].key, b: indicators[j].key, r: Number(r.toFixed(4)), suggested: drop === null ? null : indicators[drop].key }
  })
  const groups = findGroups(corr, indicators, excluded, rows.length)
  return { threshold, pairs, groups, suggested: indicators.flatMap((indicator, index) => excluded.has(index) ? [indicator.key] : []) }
}

/** 정확히 종속인 묶음에서도 역행렬이 있도록 대각에 더하는 아주 작은 값. 종속이 아닌 지표의 R²는 거의 바뀌지 않는다. */
const RIDGE = 1e-9

/** idx 지표 각각을 나머지 idx 지표로 설명하는 R²와 표준화 회귀계수(역상관행렬에서). 뒤집지 못하면 null. */
function regressAll(corr: number[][], idx: readonly number[]): { r2: number[]; beta: (j: number, k: number) => number } | null {
  const sub = idx.map((i, a) => idx.map((j, b) => corr[i][j] + (a === b ? RIDGE : 0)))
  const inv = invertMatrix(sub)?.inverse
  if (!inv) return null
  return {
    r2: idx.map((_, a) => Math.min(1, Math.max(0, 1 - 1 / inv[a][a]))),
    // 지표 a를 나머지로 회귀할 때 b의 표준화 계수 = −inv[a][b] / inv[a][a]
    beta: (a, b) => -inv[a][b] / inv[a][a],
  }
}

/**
 * 짝 점검 뒤 남은 지표에서 묶음 겹침을 찾는다. 남은 지표 모두를 함께 보아 각 지표를 나머지로 설명하는 R²를 구하고,
 * R² ≥ 기준(0.99)인 지표가 있으면 그중 하나를 빼자고 제안한다(파생 표시 → 다른 지표들과 평균 |r| 큰 쪽 → 나중 열).
 * 그 지표를 설명하는 회귀계수가 큰 지표들이 근거 묶음이다(묶음 안에서 다시 R²를 확인). 하나 빼고 다시 구한다.
 * 행 수가 남은 지표 수 이하이면(중심화한 자료가 늘 특이해 가짜 묶음이 생긴다) 찾지 않는다.
 */
function findGroups(corr: number[][], indicators: readonly LocalIndicatorMeta[], excluded: Set<number>, rows: number): RedundantGroup[] {
  const groups: RedundantGroup[] = []
  // 묶음 근거를 못 세운 지표(두 지표만으로 설명 — 짝 기준에 못 미친 경우)는 다시 고르지 않고 다음 후보로 넘어간다.
  const skipped = new Set<number>()
  for (let round = 0; round < 2 * indicators.length; round += 1) {
    const kept = indicators.map((_, index) => index).filter((index) => !excluded.has(index))
    if (kept.length < 3 || rows <= kept.length) break
    const fit = regressAll(corr, kept)
    if (!fit) break
    const eligible = kept.filter((m, a) => fit.r2[a] >= GROUP_R2_THRESHOLD && !skipped.has(m))
    if (eligible.length === 0) break
    const derived = eligible.filter((m) => {
      const from = knownIndicator(indicators[m].key)?.derivedFrom
      return from !== undefined && kept.some((other) => indicators[other].key === from)
    })
    const pool = derived.length > 0 ? derived : eligible
    let drop = pool[0]
    for (const m of pool) {
      const diff = meanAbsOthers(corr, m) - meanAbsOthers(corr, drop)
      if (diff > 1e-12 || (Math.abs(diff) <= 1e-12 && m > drop)) drop = m
    }
    // 근거: drop을 나머지로 회귀한 표준화 계수가 최대의 5% 이상인 지표. 그 묶음만으로 다시 R²를 확인하고, 모자라면 계수 순으로 더한다.
    const at = kept.indexOf(drop)
    const others = kept.map((k, b) => ({ k, w: Math.abs(fit.beta(at, b)) })).filter((entry) => entry.k !== drop).sort((x, y) => y.w - x.w)
    const peak = others[0]?.w ?? 0
    let support = others.filter((entry) => entry.w >= 0.05 * peak).map((entry) => entry.k)
    const r2Of = (members: number[]) => regressAll(corr, members)?.r2 ?? members.map(() => 0)
    let memberR2 = r2Of([drop, ...support])
    for (let extra = support.length; memberR2[0] < GROUP_R2_THRESHOLD && extra < others.length; extra += 1) {
      support = others.slice(0, extra + 1).map((entry) => entry.k)
      memberR2 = r2Of([drop, ...support])
    }
    if (support.length < 2 || memberR2[0] < GROUP_R2_THRESHOLD) {
      // 두 지표만으로 설명되면 짝 점검(|r|)이 맡는다(연구자가 고른 짝 기준에 못 미친 경우) — 이 지표는 묶음으로 빼지 않는다.
      skipped.add(drop)
      continue
    }
    excluded.add(drop)
    const members = [drop, ...support].sort((x, y) => x - y)
    const r2ByMember = new Map([drop, ...support].map((m, i) => [m, memberR2[i]]))
    groups.push({
      members: members.map((m) => indicators[m].key),
      memberR2: members.map((m) => Number((r2ByMember.get(m) ?? 0).toFixed(4))),
      suggested: indicators[drop].key,
    })
  }
  return groups
}

/**
 * 연구자가 고른 제외 목록을 검증된 제외 기록으로 바꾼다. 점검 쌍에 들지 않은 키는 무시하고,
 * 쌍 양쪽을 모두 빼는 선택은 허용하지 않는다(그 쌍의 근거가 사라지므로).
 */
export function resolveExclusions(report: RedundancyReport, excludedKeys: readonly string[]): LocalIndicatorExclusion[] {
  const requested = new Set(excludedKeys)
  const out: LocalIndicatorExclusion[] = []
  const pairResolved = new Set<string>()
  for (const key of requested) {
    const partners = report.pairs
      .filter((pair) => pair.a === key || pair.b === key)
      .map((pair) => ({ partner: pair.a === key ? pair.b : pair.a, r: pair.r }))
      .filter((candidate) => !requested.has(candidate.partner))
      .sort((x, y) => Math.abs(y.r) - Math.abs(x.r))
    if (partners.length > 0) {
      out.push({ key, pairKey: partners[0].partner, r: partners[0].r })
      pairResolved.add(key)
    }
  }
  // 묶음: 한 묶음에서는 하나만 뺄 수 있다(둘 이상 고르면 그 묶음에서는 빼지 않는다 — 짝 둘 다 빼기와 같은 규칙).
  // 한 지표가 여러 묶음에 들면 R² 기준을 넘는 묶음 중 고른 지표가 그 하나뿐인 첫 묶음을 근거로 쓴다.
  const groups = report.groups ?? []
  const groupResolved = new Map<string, { groupKeys: string[]; r2: number }>()
  for (const key of requested) {
    if (pairResolved.has(key)) continue
    for (const group of groups) {
      const index = group.members.indexOf(key)
      if (index < 0 || !(group.memberR2[index] >= GROUP_R2_THRESHOLD)) continue
      if (group.members.some((member) => member !== key && requested.has(member) && !pairResolved.has(member))) continue
      groupResolved.set(key, { groupKeys: group.members.filter((member) => member !== key), r2: group.memberR2[index] })
      break
    }
  }
  // 뺀 근거가 남아 있는지 끝까지 확인한다(근거 묶음에 빼지 않은 지표가 둘 이상) — 저장 검사와 같은 규칙.
  let changed = true
  while (changed) {
    changed = false
    const excludedNow = new Set([...pairResolved, ...groupResolved.keys()])
    for (const [key, entry] of groupResolved) {
      if (entry.groupKeys.filter((member) => !excludedNow.has(member)).length < 2) {
        groupResolved.delete(key)
        changed = true
      }
    }
  }
  for (const [key, entry] of groupResolved) out.push({ key, groupKeys: entry.groupKeys, r2: entry.r2 })
  const order = new Map([...report.pairs.flatMap((pair) => [pair.a, pair.b]), ...groups.flatMap((group) => group.members)].map((key, index) => [key, index]))
  return out.sort((x, y) => (order.get(x.key) ?? 0) - (order.get(y.key) ?? 0))
}
