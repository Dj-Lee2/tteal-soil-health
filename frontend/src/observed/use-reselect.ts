import { useCallback, useEffect, useRef, useState } from 'react'
import { useSoilSystem } from '../context/SoilSystemContext'
import { useWorkingFramework } from '../context/WorkingFrameworkContext'
import { useProjectDataset } from '../workspace/ProjectDatasetContext'
import { loadInputMode, mdsHandoffKey, mdsMethodKey, saveMdsHandoff, selectionPrepIsStale } from './mds-selection'
import {
  buildMethodSelection,
  loadSelectionSettings,
  mdsCandidates,
  selectionInputFrom,
  selectionMethodOf,
  settingsFromProvenance,
} from './node-flow'
import { requestParallelThresholds } from './parallel-thresholds'
import { loadPrep, prepKey } from './prep-selection'

/**
 * 적용된 대표지표 선발이 지금 1단계 전처리와 다른 입력으로 만들어졌는지와, 같은 방법·같은 설정으로 지금 전처리에 맞춰
 * 다시 선발하는 동작. 3 점수화와 노드 흐름이 함께 쓴다(계산은 2단계 화면과 같은 함수).
 */
export function useSelectionReselect(prepVersion = 0, providedKnownKeys?: ReadonlySet<string> | null) {
  const { storageScope: scope } = useSoilSystem()
  const { appliedMds, settings, consumeMdsHandoff } = useWorkingFramework()
  const { loadDistribution } = useProjectDataset()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const running = useRef(false)
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])
  // 지금 자료의 지표 키 — 다른 자료에서 남은 전처리 키는 적용되지 않으므로 비교에서 뺀다. 읽기 전에는 판단하지 않는다.
  const [knownKeys, setKnownKeys] = useState<ReadonlySet<string> | null>(null)
  useEffect(() => {
    if (providedKnownKeys !== undefined || typeof loadDistribution !== 'function') return undefined
    const controller = new AbortController()
    void loadDistribution(controller.signal)
      .then((data) => { if (!controller.signal.aborted) setKnownKeys(new Set(data.indicators.map((indicator) => indicator.key))) })
      .catch(() => undefined)
    return () => controller.abort()
  }, [loadDistribution, providedKnownKeys])
  // prepVersion은 같은 화면에서 전처리를 바꿨을 때 다시 읽게 하는 값(저장소를 매 렌더 읽으므로 값 자체는 쓰지 않는다).
  void prepVersion
  const known = providedKnownKeys === undefined ? knownKeys : providedKnownKeys
  const stale = appliedMds && known
    ? selectionPrepIsStale(appliedMds.provenance, loadPrep(prepKey(scope)), loadInputMode(scope), known)
    : false

  const reselect = useCallback(async () => {
    if (!appliedMds || !settings || running.current) return
    running.current = true
    setBusy(true)
    setError(null)
    try {
      const data = await loadDistribution(new AbortController().signal)
      const input = selectionInputFrom(
        { indicators: data.indicators, artifactSha256: data.artifactSha256, sourceSha256: data.sourceSha256 },
        loadPrep(prepKey(scope)),
        loadInputMode(scope),
      )
      const candidates = mdsCandidates(input.indicators)
      const provenance = appliedMds.provenance
      const method = selectionMethodOf(provenance)
      const chosen = settingsFromProvenance(provenance, loadSelectionSettings(scope, provenance, candidates.length))
      // 병렬분석 1,000회 모의는 화면 밖 스레드에서 먼저 구해 둔다(같은 크기면 캐시).
      if ((method === 'pca' || method === 'consensus') && chosen.pca.retention === 'parallel' && candidates.length > 0 && candidates[0].values.length >= 3) {
        await new Promise<void>((resolve, reject) => {
          try { requestParallelThresholds(candidates[0].values.length, candidates.length, () => resolve()) } catch (reason) { reject(reason) }
        })
      }
      const handoff = buildMethodSelection(method, input, chosen, settings.weighting)
      if (!saveMdsHandoff(handoff, mdsHandoffKey(scope))) {
        setError('브라우저 저장소를 사용할 수 없어 다시 선발하지 못했습니다.')
        return
      }
      try { globalThis.localStorage?.setItem(mdsMethodKey(scope), method) } catch { /* storage unavailable */ }
      consumeMdsHandoff()
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : '다시 선발하지 못했습니다.')
    } finally {
      running.current = false
      if (mounted.current) setBusy(false)
    }
  }, [appliedMds, consumeMdsHandoff, loadDistribution, scope, settings])

  return { stale, reselect, busy, error }
}
