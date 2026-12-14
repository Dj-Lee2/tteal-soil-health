import { useLayoutEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import type { ScoringFitRow } from './ScoringAutoTools'
import { runnerUpGap, selectOptimumArms, selectScoringCurve, selectionStability, type CurveSelection, type PerIndicatorFit, type StabilityResult } from '../../observed/curve-fitting'
import { effectiveCurve, usesLiteratureThreshold, type CurveFamily, type ShiFields, type ShiSettings } from '../../observed/shi-recompute'

// Keep the original bootstrap budget, index seed and numerical implementation.
export const SCORING_STABILITY_B = 25

type Fits = (PerIndicatorFit | null)[]
type SettingsSetter = Dispatch<SetStateAction<ShiSettings | null>>
interface Snapshot {
  key: string
  rows: ScoringFitRow[] | null
  stability: Record<string, StabilityResult> | null
  progress: { done: number; total: number } | null
  fitting: boolean
}
const empty = (key: string): Snapshot => ({ key, rows: null, stability: null, progress: null, fitting: false })

/** Exact in-memory identity, not a persistence schema or a lossy sample-count hash. */
export function scoringFitKey(data: ShiFields, columns: number[][], settings: ShiSettings): string {
  return JSON.stringify([
    data.sourceSha256, data.contentSha256, data.referenceVersion,
    data.indicators.map((ind) => [ind.key, ind.direction]), columns,
    settings.specs, settings.basis, settings.curve ?? 'linear', settings.curveOverrides,
  ])
}
function fitRow(data: ShiFields, columns: number[][], settings: ShiSettings, i: number): ScoringFitRow {
  const ind = data.indicators[i]
  const values = columns[i]
  const sel = selectScoringCurve(values)
  const { optLow, optHigh } = settings.specs[i]
  const arms = ind.direction === 'optimum' ? selectOptimumArms(values, optLow, optHigh) : null
  return {
    key: ind.key, name: ind.displayName, direction: ind.direction,
    literature: usesLiteratureThreshold(ind, settings.basis[i]),
    sel,
    arms,
    gap: arms ? null : runnerUpGap(sel, values),
    armGaps: arms ? {
      below: runnerUpGap(arms.below, values.filter((v) => v < optLow).map((v) => optLow - v), 'arm'),
      above: runnerUpGap(arms.above, values.filter((v) => v > optHigh).map((v) => v - optHigh), 'arm'),
    } : null,
  }
}
function armFit(sel: CurveSelection | null): PerIndicatorFit | null {
  return sel?.best ? { key: sel.best.key, params: sel.best.params, stats: sel.stats } : null
}
function rowFit(row: ScoringFitRow): PerIndicatorFit | null {
  const base = armFit(row.sel)
  if (!row.arms) return base
  const arms = { below: armFit(row.arms.below), above: armFit(row.arms.above) }
  if (base) return { ...base, arms }
  return arms.below || arms.above ? { key: 'none', params: [], stats: row.sel.stats, arms } : null
}

/** Page-owned work survives disclosure changes, but never navigation/input replacement. */
export function useScoringFits(
  data: ShiFields | null, columns: number[][] | null, settings: ShiSettings | null, setSettings: SettingsSetter,
) {
  const key = useMemo(() => data && columns && settings ? scoringFitKey(data, columns, settings) : '', [data, columns, settings])
  const [snapshot, setSnapshot] = useState<Snapshot>(() => empty(key))
  const committedSnapshot = useRef(snapshot)
  useLayoutEffect(() => { committedSnapshot.current = snapshot }, [snapshot])
  const current = useRef<{ data: ShiFields | null; settings: ShiSettings | null; key: string } | null>(null)
  const ownedFits = useRef<{ key: string; fits: ShiSettings['aiccFits'] } | null>(null)
  const generation = useRef(0)
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())

  const cancel = () => {
    generation.current += 1
    timers.current.forEach(clearTimeout)
    timers.current.clear()
  }
  const schedule = (job: () => void, delay: number) => {
    const timer = setTimeout(() => { timers.current.delete(timer); job() }, delay)
    timers.current.add(timer)
  }

  useLayoutEffect(() => {
    current.current = { data, settings, key }
    // A loaded fit has no raw-column/bounds lineage in the legacy schema. Never
    // bless it merely because it has arms or its sample count happens to match.
    const trusted = ownedFits.current?.key === key && ownedFits.current.fits === settings?.aiccFits
    const old = committedSnapshot.current
    // Even an identity updater can schedule another root pass while a lower-lane
    // settings transition is pending. Do not enqueue a no-op layout update.
    if (old.key !== key || (!trusted && settings?.aiccFits !== undefined)) setSnapshot(empty(key))
    else if (old.fitting || old.progress) setSnapshot({ ...old, fitting: false, progress: null, stability: null })
    if (data && columns && settings && !trusted) {
      const active = data.indicators.map((_, i) => effectiveCurve(settings, i) === 'aicc')
      const fits = active.some(Boolean)
        ? active.map((on, i) => on ? rowFit(fitRow(data, columns, settings, i)) : null)
        : undefined
      ownedFits.current = { key, fits }
      if (fits !== settings.aiccFits) {
        // Reconcile active AICc synchronously before paint: never expose the old
        // fit with new bounds, nor leave fallback scores pending on navigation.
        setSettings((s) => {
          if (s !== settings) return s
          const next = { ...s }
          if (fits) next.aiccFits = fits
          else delete next.aiccFits
          return next
        })
      }
    }
    const pendingTimers = timers.current
    return () => {
      current.current = null
      generation.current += 1
      pendingTimers.forEach(clearTimeout)
      pendingTimers.clear()
    }
  }, [data, columns, settings, key, setSettings])

  const state = snapshot.key === key ? snapshot : empty(key)
  const start = () => {
    cancel()
    const token = generation.current
    const expected = current.current
    return () => expected !== null && current.current === expected && generation.current === token
  }
  const commit = (apply: (s: ShiSettings) => ShiSettings, fits: Fits, rows: ScoringFitRow[] | null, valid: () => boolean) => {
    if (!data || !columns || !settings || !valid()) return
    const nextKey = scoringFitKey(data, columns, apply(settings))
    ownedFits.current = { key: nextKey, fits }
    setSnapshot({ ...empty(nextKey), rows })
    // Decide task ownership once. React can replay an already accepted updater
    // after an older transition: mutable lifetime refs must not undo that action.
    // A newer replacement queued before the first application is still rejected.
    let accepted: boolean | undefined
    setSettings((s) => {
      accepted ??= s === settings && valid()
      if (!s || !accepted) return s
      const next = apply(s)
      if (scoringFitKey(data, columns, next) === nextKey) return { ...next, aiccFits: fits }
      // A rebase may include an older input edit. Keep it, but do not attach the
      // captured fits to it; the layout reconciliation refits before paint.
      const rebased = { ...next }
      delete rebased.aiccFits
      return rebased
    })
  }
  const setCurve = (curve: CurveFamily) => {
    if (!data || !columns || !settings) return
    if (curve !== 'aicc') {
      cancel()
      setSettings((s) => s ? { ...s, curve } : s)
      return
    }
    const valid = start()
    const apply = () => {
      if (!valid()) return
      const rows = state.rows ?? data.indicators.map((_, i) => fitRow(data, columns, settings, i))
      const next = { ...settings, curve }
      const fits = rows.map((row, i) => effectiveCurve(next, i) === 'aicc' ? rowFit(row) : null)
      commit((s) => ({ ...s, curve }), fits, rows, valid)
    }
    if (state.rows) apply()
    else { setSnapshot({ ...empty(key), fitting: true }); schedule(apply, 30) }
  }
  const setCurveOverride = (index: number, value: CurveFamily | 'global') => {
    if (!data || !columns || !settings) return
    const curveOverrides = data.indicators.map((_, i) => settings.curveOverrides?.[i] ?? null)
    curveOverrides[index] = value === 'global' ? null : value
    if (value !== 'aicc') {
      cancel()
      setSettings((s) => s ? {
        ...s,
        curveOverrides: data.indicators.map((_, i) => i === index ? (value === 'global' ? null : value) : s.curveOverrides?.[i] ?? null),
      } : s)
      return
    }
    const valid = start()
    const apply = () => {
      if (!valid()) return
      const next = { ...settings, curveOverrides }
      const fits = data.indicators.map((_, i) => effectiveCurve(next, i) === 'aicc'
        ? rowFit(state.rows?.[i] ?? fitRow(data, columns, settings, i)) : null)
      commit((s) => ({ ...s, curveOverrides: data.indicators.map((_, i) => i === index ? 'aicc' : s.curveOverrides?.[i] ?? null) }), fits, null, valid)
    }
    if (state.rows) apply()
    else { setSnapshot({ ...empty(key), fitting: true }); schedule(apply, 30) }
  }
  const runCurveSelection = () => {
    if (!data || !columns || !settings) return
    const valid = start()
    setSnapshot({ ...empty(key), fitting: true })
    schedule(() => {
      if (!valid()) return
      const rows = data.indicators.map((_, i) => fitRow(data, columns, settings, i))
      if (valid()) setSnapshot({ ...empty(key), rows })
    }, 30)
  }
  const runSelectionStability = () => {
    if (!data || !columns || !settings || !state.rows) return
    const valid = start()
    const acc: Record<string, StabilityResult> = {}
    setSnapshot({ ...state, stability: {}, progress: { done: 0, total: data.indicators.length } })
    const step = (i: number) => {
      if (!valid()) return
      if (i >= data.indicators.length) {
        setSnapshot((old) => ({ ...old, progress: null }))
        return
      }
      const ind = data.indicators[i]
      const arms = ind.direction === 'optimum'
        ? { optLow: settings.specs[i].optLow, optHigh: settings.specs[i].optHigh }
        : undefined
      acc[ind.key] = selectionStability(columns[i], SCORING_STABILITY_B, i, arms)
      if (!valid()) return
      setSnapshot((old) => ({ ...old, stability: { ...acc }, progress: { done: i + 1, total: data.indicators.length } }))
      schedule(() => step(i + 1), 0)
    }
    schedule(() => step(0), 30)
  }
  return {
    curveRows: state.rows, stability: state.stability, stabProgress: state.progress, fitting: state.fitting,
    setCurve, setCurveOverride, runCurveSelection, runSelectionStability,
  }
}
