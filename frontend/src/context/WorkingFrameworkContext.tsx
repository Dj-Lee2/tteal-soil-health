import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react'
import { useSoilSystem } from './SoilSystemContext'
import { useProjectDataset } from '../workspace/ProjectDatasetContext'
import {
  consensusMinKey,
  corrNetOptionsKey,
  eoSelectionKey,
  mdsHandoffKey,
  mdsInputModeKey,
  mdsMethodKey,
  naOptionsKey,
  pcaOptionsKey,
  rmdsOptionsKey,
  takeMdsHandoff,
  toConsensusPcaOptions,
  type AppliedMdsSelection,
  type MdsWeightOverrides,
} from '../observed/mds-selection'
import { DEFAULT_PCA_OPTIONS } from '../observed/mds-analysis'
import {
  frameworksKey,
  hasConsistentPcaWeighting,
  hasLegacyFrameworks,
  isCompatibleFramework,
  loadFrameworksWithNotice,
  makeFrameworkId,
  persistFrameworks,
  readFrameworkSnapshot,
  type SavedFramework,
} from '../observed/shi-frameworks'
import { listIncompatibleFrameworks, removeIncompatibleFramework, type IncompatibleFramework } from '../observed/incompatible-frameworks'
import { frameworkBinding } from '../observed/framework-storage-validation'
import { BUILTIN_FRAMEWORKS, repairPresetSettings } from '../observed/preset-registry'
import { activeAdoption, adoptionKey, makeAdoption, persistAdoption, readAdoption, type AdoptedFramework } from '../observed/framework-adoption'
import { persistWorkingEnvelope, restoreWorkingEnvelope } from '../observed/working-framework-storage'
import { prepKey, savePrep, type PrepMap } from '../observed/prep-selection'
import { displayMethodLabel } from '../observed/indicator-sets'
import { workingFrameworkKey } from '../workspace/project-storage'
import {
  computeShi,
  defaultBasisChoices,
  defaultSpecs,
  sanitizeCuts,
  type ShiFields,
  type ShiResult,
  type ShiSettings,
  type WeightOverrideMap,
} from '../observed/shi-recompute'

// "작업 중 평가체계" — ③점수화·④가중통합·⑤검증확정 페이지와 작업대가 공유하는 단일 설정.
// 페이지를 오가도, 새로고침해도 유지된다(localStorage). 저장된 평가체계 목록도 여기서 관리한다.

export type ShiResources =
  | { status: 'loading' }
  | { status: 'error'; error: Error }
  | { status: 'ready'; data: ShiFields }

export type AppliedMds = AppliedMdsSelection

// 저장·비교에 쓰는 유효 설정. 등급 구간 입력은 편집 중 일시적으로 순서가 어긋나거나 범위를 벗어날 수
// 있고, 계산(computeShi)은 이미 sanitizeCuts로 정돈한 구간을 쓴다. 저장본도 같은 구간을 담아
// '계산한 것 = 저장한 것'을 지키고, 편집 중 일시 상태가 저장 실패 알림으로 새지 않게 한다.
export function effectiveSettings(settings: ShiSettings): ShiSettings {
  return { ...settings, gradeCuts: sanitizeCuts(settings.gradeCuts) }
}

export function defaultSettings(data: ShiFields): ShiSettings {
  return {
    included: data.indicators.map(() => true),
    weighting: 'equal',
    integration: 'additive',
    gradeCuts: [...data.gradeCutsDefault],
    basis: defaultBasisChoices(data),
    specs: defaultSpecs(data),
    curve: 'linear',
    curveOverrides: data.indicators.map(() => null),
    weightingSemanticsVersion: 'selected-set-v2',
  }
}


function alignWeightOverrides(data: ShiFields, overrides?: MdsWeightOverrides): WeightOverrideMap | undefined {
  if (!overrides) return undefined
  const align = (items: { key: string; value: number }[] | undefined): number[] | undefined => {
    if (!items) return undefined
    const byKey = new Map(items.map((item) => [item.key, item.value]))
    return data.indicators.map((indicator) => byKey.get(indicator.key) ?? 0)
  }
  const commonality = align(overrides.commonality)
  const varianceRatio = align(overrides.variance_ratio)
  return commonality || varianceRatio
    ? { ...(commonality ? { commonality } : {}), ...(varianceRatio ? { variance_ratio: varianceRatio } : {}) }
    : undefined
}

interface WorkingFrameworkValue {
  resources: ShiResources
  reload: () => void
  data: ShiFields | null
  settings: ShiSettings | null
  setSettings: Dispatch<SetStateAction<ShiSettings | null>>
  result: ShiResult | null
  columns: number[][] | null
  appliedMds: AppliedMds | null
  consumeMdsHandoff: () => void
  clearMdsSelectionProvenance: () => void
  /** 바꾸기 직전 상태(설정 + 적용된 선발 기록)로 되돌린다 — 실수로 선택을 지웠을 때 한 번 되돌리기용. */
  restoreSelectionSnapshot: (snapshot: { settings: ShiSettings; appliedMds: AppliedMds | null }) => void
  restoreAllIndicators: () => void
  resetToDefault: () => void
  frameworks: SavedFramework[]
  legacyFrameworksDetected: boolean
  incompatibleFrameworksDetected: boolean
  incompatibleFrameworks: IncompatibleFramework[]
  deleteIncompatibleFramework: (index: number) => void
  saveFramework: () => { status: 'saved' | 'duplicate' | 'failed'; name: string }
  deleteFramework: (id: string) => void
  renameFramework: (id: string, name: string) => void
  loadFramework: (framework: SavedFramework) => void
  undoFrameworkLoad: () => void
  /** 프로젝트 기준안(F12): 지금 목록의 체계를 가리키고 같은 자료일 때만 값이 있다 */
  adoption: AdoptedFramework | null
  adoptFramework: (framework: SavedFramework, reason: string) => void
  clearAdoption: () => void
}

const WorkingFrameworkContext = createContext<WorkingFrameworkValue | null>(null)
const WorkingFrameworkNoticesContext = createContext<ReactNode>(null)

/** Mount within the research main, not above the viewport-sized project shell. */
export function WorkingFrameworkNotices() {
  return <>{useContext(WorkingFrameworkNoticesContext)}</>
}

export function WorkingFrameworkProvider({ children }: { children: ReactNode }) {
  const { storageScope: system } = useSoilSystem()
  const { loadShiFields } = useProjectDataset()
  const workingKey = workingFrameworkKey(system)
  const fwKey = frameworksKey(system)
  const handoffKey = mdsHandoffKey(system)
  const [resources, setResources] = useState<ShiResources>({ status: 'loading' })
  const [nonce, setNonce] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setResources({ status: 'loading' })
    void loadShiFields(controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        setResources({ status: 'ready', data })
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return
        setResources({ status: 'error', error: reason instanceof Error ? reason : new Error('SHI 로드 실패') })
      })
    return () => controller.abort()
  }, [nonce, loadShiFields])
  const data = resources.status === 'ready' ? resources.data : null

  const identity = data ? JSON.stringify([workingKey, frameworkBinding(data)]) : null
  const [working, setWorking] = useState<{ identity: string; settings: ShiSettings | null; appliedMds: AppliedMds | null } | null>(null)
  // Gate during render, before effects: no old positional settings may be computed or
  // auto-saved against a freshly delivered source/reference/indicator order.
  const settings = working?.identity === identity ? working?.settings ?? null : null
  const storedAppliedMds = working?.identity === identity ? working?.appliedMds ?? null : null
  // 예전 '전문가 지정(EO)' 기록은 화면에서 '직접 고르기'로 읽는다(계산·저장 형식은 같음).
  const appliedMds = useMemo(() => (storedAppliedMds && displayMethodLabel(storedAppliedMds.method) !== storedAppliedMds.method
    ? { ...storedAppliedMds, method: displayMethodLabel(storedAppliedMds.method) }
    : storedAppliedMds), [storedAppliedMds])
  const setSettings: Dispatch<SetStateAction<ShiSettings | null>> = useCallback((action) => {
    setWorking((previous) => {
      if (!previous || previous.identity !== identity) return previous
      const next = typeof action === 'function' ? action(previous.settings) : action
      // Preserve useState's identity bailout through the storage envelope. A stale
      // scoring updater returning its input must not enqueue another wrapper render.
      return Object.is(next, previous.settings) ? previous : { ...previous, settings: next }
    })
  }, [identity])
  const setAppliedMds = (selection: AppliedMds | null) => {
    setWorking((previous) => !previous || previous.identity !== identity ? previous : { ...previous, appliedMds: selection })
  }
  const [restoreNotice, setRestoreNotice] = useState<string | null>(null)
  const loadUndoRef = useRef<{ settings: ShiSettings; appliedMds: AppliedMds | null; keys: [string, string | null][] } | null>(null)
  const [workingWriteFailed, setWorkingWriteFailed] = useState(false)
  const [failedMutation, setFailedMutation] = useState<{ identity: string | null; retry: () => void } | null>(null)
  const [frameworkSnapshot, setFrameworkSnapshot] = useState(() => loadFrameworksWithNotice(fwKey))
  const { frameworks } = frameworkSnapshot
  const adoptKey = adoptionKey(system)
  const [storedAdoption, setStoredAdoption] = useState<AdoptedFramework | null>(() => readAdoption(adoptKey))
  useEffect(() => { setStoredAdoption(readAdoption(adoptKey)) }, [adoptKey])
  const legacyFrameworksDetected = hasLegacyFrameworks(system)
  const compatibleFrameworks = useMemo(
    () => (data ? frameworks.filter((framework) => isCompatibleFramework(framework, data)) : []),
    [data, frameworks],
  )
  const incompatibleFrameworks = (() => {
    if (!data) return []
    try { return listIncompatibleFrameworks(fwKey, data) } catch { return [] }
  })()
  const incompatibleFrameworksDetected = incompatibleFrameworks.length > 0
  const initRef = useRef<string | null>(null)

  // MDS 핸드오프(②→③): 선발 지표로 included를 시드하고 나머지 손잡이는 유지한다.
  // 프로바이더는 셸에 상주하므로, ③ 페이지가 진입 시 consumeMdsHandoff()로 소비를 트리거한다.
  const applyHandoff = (d: ShiFields): boolean => {
    const handoff = takeMdsHandoff(handoffKey)
    if (!handoff || !handoff.indicators.length) return false
    if (!d.sourceSha256 || handoff.provenance.sourceSha256 !== d.sourceSha256) return false
    const keys = new Set(handoff.indicators.map((i) => i.key))
    const included = d.indicators.map((ind) => keys.has(ind.key))
    if (!included.some(Boolean)) return false
    const dropped = handoff.indicators
      .filter((i) => !d.indicators.some((ind) => ind.key === i.key))
      .map((i) => i.name)
    const weightOverrides = alignWeightOverrides(d, handoff.weightOverrides)
    const targetIdentity = JSON.stringify([workingKey, frameworkBinding(d)])
    // 내장 평가체계는 지표가 고정이다. 선발 결과를 덮어쓰지 않는다(화면에서도 적용 단추를 끈다).
    setWorking((previous) => (previous?.identity === targetIdentity && previous.settings?.preset ? previous : {
      identity: targetIdentity,
      settings: {
        ...((previous?.identity === targetIdentity ? previous.settings : null) ?? defaultSettings(d)),
        included,
        ...(handoff.weighting ? { weighting: handoff.weighting } : {}),
        weightOverrides,
        weightingSemanticsVersion: 'selected-set-v2',
      },
      appliedMds: {
        method: handoff.method,
        matched: included.filter(Boolean).length,
        dropped,
        weighting: handoff.weighting,
        provenance: handoff.provenance,
      },
    }))
    return true
  }

  const ensureInitialized = (d: ShiFields) => {
    const targetIdentity = JSON.stringify([workingKey, frameworkBinding(d)])
    if (initRef.current === targetIdentity) return
    initRef.current = targetIdentity
    const { saved, notice } = restoreWorkingEnvelope(d, workingKey)
    setRestoreNotice(notice)
    setFailedMutation(null)
    const restored = saved ? repairPresetSettings(d, saved.settings) : defaultSettings(d)
    const restoredMds = saved?.appliedMds ?? null
    setWorking({ identity: targetIdentity, settings: restored, appliedMds: hasConsistentPcaWeighting(restored, restoredMds) ? restoredMds : null })
    applyHandoff(d)
  }

  useEffect(() => {
    if (!data) return
    ensureInitialized(data)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, workingKey])

  const consumeMdsHandoff = () => {
    if (!data) return
    if (initRef.current !== identity) {
      ensureInitialized(data)
      return
    }
    applyHandoff(data)
  }

  // 다른 탭이 같은 작업을 바꾸면 그 값을 받아 화면을 맞춘다. 받지 않으면 이 탭의 옛 설정이 다음 자동 저장에서
  // 다른 탭의 변경을 통째로 덮어쓴다(마지막에 쓴 탭이 이김).
  const adoptedFromOtherTab = useRef(false)
  useEffect(() => {
    if (!data) return
    const onStorage = (event: StorageEvent) => {
      if (event.storageArea !== window.localStorage) return
      if (event.key === fwKey) {
        setFrameworkSnapshot(loadFrameworksWithNotice(fwKey))
        return
      }
      if (event.key === adoptKey) {
        setStoredAdoption(readAdoption(adoptKey))
        return
      }
      if (event.key !== workingKey || !event.newValue) return
      const { saved } = restoreWorkingEnvelope(data, workingKey)
      if (!saved) return
      const targetIdentity = JSON.stringify([workingKey, frameworkBinding(data)])
      adoptedFromOtherTab.current = true
      setWorking({ identity: targetIdentity, settings: saved.settings, appliedMds: saved.appliedMds ?? null })
      setRestoreNotice('다른 탭에서 바꾼 설정을 불러왔습니다.')
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [data, workingKey, fwKey, adoptKey])

  const saveWorking = () => {
    if (!data || !settings) return
    try {
      persistWorkingEnvelope(data, effectiveSettings(settings), appliedMds, workingKey)
      if (workingWriteFailed) setWorkingWriteFailed(false)
    } catch {
      if (!workingWriteFailed) setWorkingWriteFailed(true)
    }
  }
  useEffect(() => {
    // 다른 탭에서 받은 값은 이미 저장소에 있다 — 다시 쓰지 않는다(탭끼리 주고받기 방지).
    if (adoptedFromOtherTab.current) {
      adoptedFromOtherTab.current = false
      return
    }
    saveWorking()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, settings, appliedMds, workingKey])

  const result = useMemo(() => {
    if (!data || !settings || settings.included.every((v) => !v)) return null
    return computeShi(data, settings)
  }, [data, settings])

  // 열 우선 원값 행렬: 곡선 카드의 러그와 AICc 적합이 재사용한다.
  const columns = useMemo(
    () => (data ? data.indicators.map((_, i) => data.rawValues.map((row) => row[i])) : null),
    [data],
  )

  const updateFrameworks = (mutation: (current: SavedFramework[]) => SavedFramework[]): boolean => {
    try {
      const current = readFrameworkSnapshot(fwKey)
      const next = mutation(current.frameworks)
      persistFrameworks(next, fwKey)
      setFrameworkSnapshot({ ...current, frameworks: next })
      setFailedMutation(null)
      return true
    } catch {
      setFailedMutation({ identity, retry: () => { updateFrameworks(mutation) } })
      return false
    }
  }

  const value = useMemo<WorkingFrameworkValue>(() => {
    const saveFramework = () => {
      if (!settings || !data) return { status: 'failed' as const, name: '' }
      // 내장 평가체계 저장본은 그 체계만 담는다(돌아갈 현행 설정·선발 기록은 작업 상태에만 둔다).
      const clone = JSON.parse(JSON.stringify(effectiveSettings(settings.preset ? { ...settings, previousSettings: undefined } : settings))) as ShiSettings
      const appliedClone = appliedMds && !settings.preset ? JSON.parse(JSON.stringify(appliedMds)) as AppliedMds : null
      const duplicate = frameworks.find((fw) => JSON.stringify(fw.settings) === JSON.stringify(clone)
        && JSON.stringify(fw.appliedMds ?? null) === JSON.stringify(appliedClone))
      if (duplicate) return { status: 'duplicate' as const, name: duplicate.name }
      const seed = frameworks.reduce((max, fw) => Math.max(max, /^fw-[0-9a-z]+$/.test(fw.id) ? parseInt(fw.id.slice(3), 36) : 0), Date.now())
      const usedNames = new Set(frameworks.map((fw) => fw.name.trim()))
      const number = Math.max(0, ...frameworks.map((fw) => Number(/^평가체계 (\d+)$/.exec(fw.name)?.[1]) || 0)) + 1
      const baseName = settings.preset ? BUILTIN_FRAMEWORKS[settings.preset].name
        : appliedMds ? `${appliedMds.method} (${settings.included.filter(Boolean).length}개)`
          : `평가체계 ${number}`
      let name = baseName
      for (let suffix = 2; usedNames.has(name); suffix += 1) name = `${baseName} (${suffix})`
      const record: SavedFramework = {
        schemaVersion: 'shi-framework-v2',
        calculationVersion: 'selected-set-weighting-v2',
        sourceSha256: data.sourceSha256,
        binding: frameworkBinding(data),
        id: makeFrameworkId(seed + 1),
        savedAt: new Date().toISOString(),
        name,
        settings: clone,
        appliedMds: appliedClone,
      }
      const saved = updateFrameworks((current) => {
        const existing = current.find((entry) => entry.id === record.id)
        // setItem can succeed while read-back is denied. Retry the same save without
        // duplicating it; never overwrite a genuinely different record on an ID clash.
        if (existing) {
          if (JSON.stringify(existing) !== JSON.stringify(record)) throw new Error('저장 식별자가 중복되었습니다.')
          return current
        }
        return [...current, record]
      })
      return { status: saved ? 'saved' as const : 'failed' as const, name }
    }
    const clearMdsSelectionProvenance = () => {
      setSettings((s) => {
        if (!s) return s
        const usesSelectionOverride = !!s.weightOverrides
          && (s.weighting === 'commonality' || s.weighting === 'variance_ratio')
        return {
          ...s,
          weighting: usesSelectionOverride ? 'equal' : s.weighting,
          weightOverrides: undefined,
        }
      })
      setAppliedMds(null)
    }
    const loadFramework = (fw: SavedFramework) => {
      if (!data || !isCompatibleFramework(fw, data)) {
        setRestoreNotice('현재 자료·기준·지표 순서와 맞지 않는 평가체계는 불러오지 않았습니다.')
        return
      }
      const restoredMds = fw.appliedMds ? JSON.parse(JSON.stringify(fw.appliedMds)) as AppliedMds : null
      if (restoredMds && data && restoredMds.provenance.sourceSha256 !== data.sourceSha256) return
      if (settings) {
        const keys = [mdsMethodKey(system), mdsInputModeKey(system), prepKey(system), naOptionsKey(system),
          rmdsOptionsKey(system), corrNetOptionsKey(system), eoSelectionKey(system), pcaOptionsKey(system), consensusMinKey(system)]
        loadUndoRef.current = {
          settings: JSON.parse(JSON.stringify(settings)) as ShiSettings,
          appliedMds: appliedMds ? JSON.parse(JSON.stringify(appliedMds)) as AppliedMds : null,
          keys: keys.map((key) => [key, globalThis.localStorage.getItem(key)]),
        }
      }
      setSettings(JSON.parse(JSON.stringify(fw.settings)) as ShiSettings)
      setAppliedMds(restoredMds)
      if (restoredMds) {
        const provenance = restoredMds.provenance
        const method = provenance.methodKey === 'network' ? 'na' : provenance.methodKey
        try {
          window.localStorage.setItem(mdsMethodKey(system), method)
          window.localStorage.setItem(mdsInputModeKey(system), provenance.inputMode)
        } catch {
          /* storage unavailable */
        }
        if (provenance.inputMode === 'preprocessed') {
          const prep: PrepMap = Object.fromEntries(provenance.preprocessing.map((entry) => [entry.key, {
            outlier: entry.requestedOutlier,
            transform: entry.transform,
            ...(entry.order === 'transform_first' ? { order: entry.order } : {}),
          }]))
          savePrep(prep, prepKey(system))
        }
        if (provenance.methodKey === 'na' && provenance.network) {
          try {
            window.localStorage.setItem(naOptionsKey(system), JSON.stringify({
              corr: provenance.network.corr,
              threshold: provenance.network.threshold,
              centrality: provenance.network.centrality,
            }))
          } catch {
            /* storage unavailable */
          }
        }
        try {
          // 10-06 전 기록에는 영역층화 설정이 없다 — 그때 쓰던 함수 기본(Kaiser)을 써 넣어 이전 작업의 저장값이 남지 않게.
          const legacyRmds = toConsensusPcaOptions(DEFAULT_PCA_OPTIONS)
          if (provenance.methodKey === 'rmds') window.localStorage.setItem(rmdsOptionsKey(system), JSON.stringify(provenance.rmds ?? legacyRmds))
          if (provenance.methodKey === 'corrnet' && provenance.correlation) {
            window.localStorage.setItem(corrNetOptionsKey(system), JSON.stringify({ corr: provenance.correlation.corr, threshold: provenance.correlation.threshold }))
          }
          if (provenance.methodKey === 'eo') {
            // 예전 기록에는 끈 지표가 없다 — 불러온 지표 선택에서 끈 지표를 계산한다.
            const excluded = provenance.expert?.excluded
              ?? (data ? data.indicators.filter((_, index) => !fw.settings.included[index]).map((indicator) => indicator.key) : [])
            window.localStorage.setItem(eoSelectionKey(system), JSON.stringify({ excluded }))
          }
          if (provenance.methodKey === 'consensus' && provenance.consensus) {
            const { rmdsOptions, correlation, minMethods } = provenance.consensus
            window.localStorage.setItem(rmdsOptionsKey(system), JSON.stringify(rmdsOptions ?? legacyRmds))
            if (correlation) window.localStorage.setItem(corrNetOptionsKey(system), JSON.stringify({ corr: correlation.corr, threshold: correlation.threshold }))
            window.localStorage.setItem(consensusMinKey(system), JSON.stringify({ minMethods }))
          }
        } catch {
          /* storage unavailable */
        }
        if (provenance.methodKey === 'consensus' && provenance.consensus) {
          const { pcaOptions, network } = provenance.consensus
          try {
            if (pcaOptions) window.localStorage.setItem(pcaOptionsKey(system), JSON.stringify(pcaOptions))
            if (network) {
              window.localStorage.setItem(naOptionsKey(system), JSON.stringify({
                corr: network.corr,
                threshold: network.threshold,
                centrality: network.centrality,
              }))
            }
          } catch {
            /* storage unavailable */
          }
        }
        if (provenance.methodKey === 'pca') {
          const pca = provenance.pca
          try {
            window.localStorage.setItem(pcaOptionsKey(system), JSON.stringify({
              corr: pca.corr,
              retention: pca.retention,
              manualComponents: pca.manualComponents,
              selection: pca.selection,
              loadingThreshold: pca.loadingThreshold,
              redundancyR: pca.redundancyR,
              ...(pca.cumulativeTarget !== undefined ? { cumulativeTarget: pca.cumulativeTarget } : {}),
              rotation: pca.rotation ?? 'none',
            }))
          } catch {
            /* storage unavailable */
          }
        }
      }
    }
    return {
      resources,
      reload: () => setNonce((v) => v + 1),
      data,
      settings,
      setSettings,
      result,
      columns,
      // 내장 평가체계를 쓰는 동안 선발 기록은 쉬고 있다(현행 방식으로 돌아가면 다시 쓰인다).
      appliedMds: settings?.preset ? null : appliedMds,
      consumeMdsHandoff,
      clearMdsSelectionProvenance,
      restoreSelectionSnapshot: (snapshot) => {
        setSettings(snapshot.settings)
        setAppliedMds(snapshot.appliedMds)
      },
      restoreAllIndicators: () => {
        setSettings((s) => (s ? {
          ...s,
          included: s.included.map(() => true),
          weightOverrides: undefined,
          weighting: s.weightOverrides && (s.weighting === 'commonality' || s.weighting === 'variance_ratio')
            ? 'equal'
            : s.weighting,
        } : s))
        setAppliedMds(null)
      },
      resetToDefault: () => {
        if (!data) return
        setSettings(defaultSettings(data))
        setAppliedMds(null)
      },
      frameworks: compatibleFrameworks,
      legacyFrameworksDetected,
      incompatibleFrameworksDetected,
      incompatibleFrameworks,
      deleteIncompatibleFramework: (index) => {
        if (!data) return
        const expected = incompatibleFrameworks.find((fw) => fw.index === index)
        if (!expected) return
        try {
          removeIncompatibleFramework(fwKey, data, index, expected.json)
          setFrameworkSnapshot(readFrameworkSnapshot(fwKey))
        } catch {
          setRestoreNotice('분리된 평가체계를 삭제하지 못했습니다. 목록을 다시 확인해 주세요.')
        }
      },
      saveFramework,
      deleteFramework: (id) => updateFrameworks((current) => current.filter((fw) => fw.id !== id)),
      renameFramework: (id, name) => { if (name.trim()) updateFrameworks((current) => current.map((fw) => (fw.id === id ? { ...fw, name: name.trim() } : fw))) },
      loadFramework,
      undoFrameworkLoad: () => {
        const snapshot = loadUndoRef.current
        if (!snapshot) return
        loadUndoRef.current = null
        setSettings(snapshot.settings)
        setAppliedMds(snapshot.appliedMds)
        try {
          for (const [key, raw] of snapshot.keys) {
            if (raw === null) globalThis.localStorage.removeItem(key)
            else globalThis.localStorage.setItem(key, raw)
          }
        } catch {
          setRestoreNotice('선발 부가 설정의 저장소 복원을 확인하지 못했습니다.')
        }
      },
      adoption: activeAdoption(storedAdoption, compatibleFrameworks, data?.sourceSha256),
      adoptFramework: (framework, reason) => {
        if (!data?.sourceSha256 || !reason.trim()) return
        const record = makeAdoption(framework, data.sourceSha256, reason)
        try {
          persistAdoption(adoptKey, record)
          setStoredAdoption(record)
        } catch {
          setRestoreNotice('프로젝트 기준안을 저장하지 못했습니다.')
        }
      },
      clearAdoption: () => {
        try {
          persistAdoption(adoptKey, null)
        } catch {
          /* storage unavailable — 화면에서만 해제 */
        }
        setStoredAdoption(null)
      },
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resources, data, settings, result, columns, appliedMds, frameworks, setSettings, storedAdoption, adoptKey])

  const notices = <>
    {frameworkSnapshot.notice && <div className="mds-applied" role="alert" aria-label="저장 평가체계 읽기 안내">
      <span className="mds-applied__text">{frameworkSnapshot.notice}</span>
      <button type="button" className="button button--quiet" aria-label="저장 평가체계 안내 닫기" onClick={() => setFrameworkSnapshot((current) => ({ ...current, notice: null }))}>닫기</button>
    </div>}
    {restoreNotice && <div className="mds-applied" role="status">
      <span className="mds-applied__text">{restoreNotice}</span>
      <button type="button" className="button button--quiet" onClick={() => setRestoreNotice(null)}>닫기</button>
    </div>}
    {workingWriteFailed && <div className="mds-applied" role="alert">
      <span className="mds-applied__text">작업 자동 저장에 실패했습니다. 현재 편집은 유지되지만 새로고침하면 사라질 수 있습니다.</span>
      <button type="button" className="button button--secondary" onClick={saveWorking}>자동 저장 다시 시도</button>
    </div>}
    {failedMutation && failedMutation.identity === identity && <div className="mds-applied" role="alert" aria-label="평가체계 저장 안내">
      <span className="mds-applied__text">평가체계 저장 확인에 실패했습니다. 현재 목록은 변경하지 않았습니다.</span>
      <button type="button" className="button button--secondary" onClick={failedMutation.retry}>다시 시도</button>
    </div>}
  </>
  return <WorkingFrameworkContext.Provider value={value}>
    <WorkingFrameworkNoticesContext.Provider value={notices}>{children}</WorkingFrameworkNoticesContext.Provider>
  </WorkingFrameworkContext.Provider>
}

export function useWorkingFramework(): WorkingFrameworkValue {
  const value = useContext(WorkingFrameworkContext)
  if (!value) throw new Error('WorkingFrameworkProvider가 필요합니다.')
  return value
}
