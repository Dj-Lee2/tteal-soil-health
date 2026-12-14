import {
  ArrowUpRight,
  BarChart3,
  Database,
  FlaskConical,
  Layers,
  ListChecks,
  HeartPulse,
  Scale,
  SlidersHorizontal,
  type LucideIcon,
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { ErrorState, PageSkeleton } from '../components/States'
import { useSoilSystem } from '../context/SoilSystemContext'
import { ActiveFrameworkNotice } from '../observed/ActiveFrameworkNotice'
import { useWorkingFramework } from '../context/WorkingFrameworkContext'
import { type CentralityKind, type CorrMethod, type PcaOptions, type SelectionRule } from '../observed/mds-analysis'
import { useParallelThresholds } from '../observed/parallel-thresholds'
import {
  consensusMinKey,
  corrNetOptionsKey,
  loadInputMode,
  mdsHandoffKey,
  mdsInputModeKey,
  mdsMethodKey,
  naOptionsKey,
  pcaOptionsKey,
  readAppliedSelectionProvenance,
  rmdsOptionsKey,
  saveConsensusMin,
  saveCorrNetOptions,
  saveMdsHandoff,
  saveNaOptions,
  saveRmdsOptions,
  type CorrNetOptions,
  type MdsInputMode,
  type NaOptions,
} from '../observed/mds-selection'
import {
  assessmentNodeSummary,
  BASIS_MODE_OPTIONS,
  buildMethodSelection,
  currentBasisMode,
  currentSelectionMode,
  loadSelectionSettings,
  meanAbsSkewness,
  recommendedPrep,
  SELECTION_METHOD_OPTIONS,
  selectionInputFrom,
  settingsFromProvenance,
  withBasisMode,
  type BasisMode,
  type DistributionInput,
  type SelectionMethod,
  type SelectionMode,
  type SelectionSettings,
} from '../observed/node-flow'
import { savePcaOptions } from '../observed/pca-options-storage'
import { useSelectionReselect } from '../observed/use-reselect'
import { workingFrameworkKey } from '../workspace/project-storage'
import { applyPrepToIndicators, loadPrep, prepKey, savePrep, type PrepMap } from '../observed/prep-selection'
import { assessDataset } from '../observed/dataset-assessment'
import { regionExtremes, sensitivityIndex, tdsReference } from '../observed/shi-frameworks'
import { GradeBar, INTEGRATION_OPTIONS, WEIGHTING_OPTIONS } from '../observed/shi-view'
import type { CurveFamily, IntegrationKey, ShiSettings, WeightingKey } from '../observed/shi-recompute'
import { compareWithDefaultTds } from '../observed/tds-validation'
import { prefersReducedMotion, startFlowPacket } from '../observed/flow-edge-motion'
import { PageHeader, SegmentedControl } from '../ui'
import { TermList } from '../components/TermList'
import { useProjectDataset } from '../workspace/ProjectDatasetContext'

// 노드 흐름: 0~6단계를 n8n처럼 노드로 잇고, 노드마다 핵심 설정 한두 개만 두어 바꾸면 결과가 바로 나온다.
// 세부 조정(지표별 기준값·곡선, PCA 적재량 표 등)은 각 노드의 '단계 화면'에서. 설정은 단계 화면과 같은 저장소를 쓴다.

const CORR_NODE_OPTIONS: { key: CorrMethod; label: string }[] = [{ key: 'pearson', label: 'Pearson' }, { key: 'spearman', label: 'Spearman' }]

const CURVE_NODE_OPTIONS: { key: CurveFamily; label: string }[] = [
  { key: 'linear', label: '선형' },
  { key: 'nonlinear', label: '비선형' },
  { key: 'cnd', label: 'CND' },
]

const THRESHOLD_STEPS = [0.3, 0.35, 0.4, 0.45, 0.5, 0.6, 0.7]

const CENTRALITY_NODE_OPTIONS: { key: CentralityKind; label: string }[] = [
  { key: 'eigenvector', label: '고유벡터' },
  { key: 'degree', label: '연결 정도' },
  { key: 'betweenness', label: '매개' },
]

const FLOW_SELECTION_LABEL: Record<SelectionRule, string> = {
  top: '최대 적재',
  andrews: 'Andrews',
  andrews_sum: 'Andrews Σ|r|',
  norm: 'Norm 값',
  threshold: '적재 임계',
}

type DistributionState =
  | { status: 'loading' }
  | { status: 'error'; error: Error }
  | { status: 'ready'; input: DistributionInput }

function useDistributionInput(): DistributionState {
  const { loadDistribution } = useProjectDataset()
  const [state, setState] = useState<DistributionState>({ status: 'loading' })
  useEffect(() => {
    const controller = new AbortController()
    void loadDistribution(controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        setState({ status: 'ready', input: { indicators: data.indicators, artifactSha256: data.artifactSha256, sourceSha256: data.sourceSha256 } })
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return
        setState({ status: 'error', error: reason instanceof Error ? reason : new Error('지표 분포를 불러오지 못했습니다.') })
      })
    return () => controller.abort()
  }, [loadDistribution])
  return state
}

function writeStorage(key: string, value: string) {
  try { window.localStorage.setItem(key, value) } catch { /* storage unavailable: the node still shows the live result */ }
}

/** 노드 사이 연결선(n8n식 베지어). 노드 위치가 바뀔 때마다(화면 폭·결과 높이) 다시 그린다. */
function FlowEdges({ containerRef, version }: { containerRef: React.RefObject<HTMLDivElement | null>; version: string }) {
  const [paths, setPaths] = useState<{ d: string; from: [number, number]; to: [number, number] }[]>([])
  const [size, setSize] = useState({ width: 0, height: 0 })
  const measure = useCallback(() => {
    const container = containerRef.current
    if (!container) return
    const box = container.getBoundingClientRect()
    const nodes = [...container.querySelectorAll<HTMLElement>('[data-flow-node]')].map((node) => {
      const r = node.getBoundingClientRect()
      return { left: r.left - box.left, right: r.right - box.left, top: r.top - box.top, bottom: r.bottom - box.top }
    })
    const next = []
    for (let i = 0; i < nodes.length - 1; i += 1) {
      const a = nodes[i]
      const b = nodes[i + 1]
      const sameRow = Math.abs(a.top - b.top) < 8 && b.left > a.right
      if (sameRow) {
        const y1 = a.top + 30
        const y2 = b.top + 30
        const dx = (b.left - a.right) / 2
        next.push({ d: `M ${a.right} ${y1} C ${a.right + dx} ${y1}, ${b.left - dx} ${y2}, ${b.left} ${y2}`, from: [a.right, y1] as [number, number], to: [b.left, y2] as [number, number] })
      } else {
        const x1 = (a.left + a.right) / 2
        const x2 = (b.left + b.right) / 2
        const midY = (a.bottom + b.top) / 2
        if (Math.abs(x1 - x2) < 2) {
          next.push({ d: `M ${x1} ${a.bottom} V ${b.top}`, from: [x1, a.bottom] as [number, number], to: [x2, b.top] as [number, number] })
        } else {
          // 다음 줄 첫 노드로: 아래로 내려가 가로로 건너간 뒤 다시 아래로(모서리 반지름 r)
          const r = Math.min(10, Math.abs(x1 - x2) / 2, (b.top - a.bottom) / 2)
          const dir = x2 < x1 ? -1 : 1
          next.push({
            d: `M ${x1} ${a.bottom} V ${midY - r} Q ${x1} ${midY} ${x1 + dir * r} ${midY} H ${x2 - dir * r} Q ${x2} ${midY} ${x2} ${midY + r} V ${b.top}`,
            from: [x1, a.bottom] as [number, number],
            to: [x2, b.top] as [number, number],
          })
        }
      }
    }
    setPaths(next)
    setSize({ width: box.width, height: box.height })
  }, [containerRef])
  useLayoutEffect(() => { measure() }, [measure, version])
  useEffect(() => {
    const container = containerRef.current
    if (!container || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => measure())
    observer.observe(container)
    container.querySelectorAll('[data-flow-node]').forEach((node) => observer.observe(node))
    return () => observer.disconnect()
  }, [containerRef, measure])
  // 점 하나가 0→6 연결선을 차례로 지나간다(움직임 줄이기면 그리지 않음)
  const svgRef = useRef<SVGSVGElement>(null)
  const [animate] = useState(() => !prefersReducedMotion())
  useEffect(() => {
    const svg = svgRef.current
    const container = containerRef.current
    if (!animate || !svg || !container) return undefined
    return startFlowPacket(svg, container)
  }, [animate, containerRef])
  return (
    <svg ref={svgRef} className="flow-edges" width={size.width} height={size.height} aria-hidden="true">
      {paths.map((path, index) => (
        <g key={index}>
          <path className="flow-edge" d={path.d} />
          <circle className="flow-handle" cx={path.from[0]} cy={path.from[1]} r={4} />
          <circle className="flow-handle" cx={path.to[0]} cy={path.to[1]} r={4} />
        </g>
      ))}
      {animate ? <circle className="flow-edge__dot" r={5} cx={-10} cy={-10} /> : null}
    </svg>
  )
}

function FlowNode({ step, title, icon: Icon, to, children, result, busy }: {
  step: string
  title: string
  icon: LucideIcon
  to: string
  children?: ReactNode
  result: ReactNode
  busy?: boolean
}) {
  return (
    <section className="flow-node" data-flow-node aria-label={`${step} ${title}`} aria-busy={busy || undefined}>
      <header className="flow-node__head">
        <span className="flow-node__icon" aria-hidden="true"><Icon size={16} /></span>
        <span className="flow-node__title"><span className="flow-node__step">{step}</span>{title}</span>
        <Link className="flow-node__open" to={to} aria-label={`${title} 단계 화면 열기`} title="단계 화면 열기">
          <ArrowUpRight size={16} aria-hidden="true" />
        </Link>
      </header>
      {children ? <div className="flow-node__settings">{children}</div> : null}
      <div className="flow-node__result" role="status" aria-live="polite">{result}</div>
    </section>
  )
}

/** |r| 임계 고르기 — 저장값이 단계 화면 슬라이더로 정한 값이면 그 값도 보이게 한다. */
function ThresholdSelect({ label, value, onChange, disabled }: { label: string; value: number; onChange: (value: number) => void; disabled?: boolean }) {
  const steps = THRESHOLD_STEPS.some((step) => Math.abs(step - value) < 1e-9) ? THRESHOLD_STEPS : [...THRESHOLD_STEPS, value].sort((a, b) => a - b)
  return (
    <select className="flow-select" aria-label={label} value={String(value)} disabled={disabled} onChange={(event) => onChange(Number(event.target.value))}>
      {steps.map((step) => <option key={step} value={String(step)}>|r| ≥ {step.toFixed(2)}</option>)}
    </select>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flow-field">
      <span className="flow-field__label">{label}</span>
      {children}
    </div>
  )
}

// 내장 평가체계의 점수 기준 한 줄(3번 노드). 문헌·관측 기준 개수는 현행 방식에만 뜻이 있다.
const PRESET_SCORING_SUMMARY: Record<NonNullable<ShiSettings['preset']>, string> = {
  'nias-v1': '그림 1 고정 계단 점수',
  'nias-absolute': '그림 1 계단 8 · EC·BD 문헌 선형',
  'cash-v2': '토성 보정 CND 6 · 문헌 선형 4',
}

export function NodeFlowPage() {
  const { base, storageScope: scope } = useSoilSystem()
  const distribution = useDistributionInput()
  const {
    resources, reload, data, settings, setSettings, result, appliedMds, consumeMdsHandoff, restoreAllIndicators,
  } = useWorkingFramework()
  const [prep, setPrep] = useState<PrepMap>(() => loadPrep(prepKey(scope)))
  const [inputMode, setInputMode] = useState<MdsInputMode>(() => loadInputMode(scope))
  const candidateCount = distribution.status === 'ready' ? distribution.input.indicators.filter((indicator) => indicator.mdsStatus === 'mds_candidate').length : 0
  // 설정 칸이 저장되지 않은 예전 프로젝트는 지금 적용된 선발의 설정으로 시작한다(2단계 화면과 같은 키·같은 규칙).
  const [selSettings, setSelSettings] = useState<SelectionSettings>(() => loadSelectionSettings(
    scope, readAppliedSelectionProvenance(workingFrameworkKey(scope)), candidateCount,
  ))
  const pcaOptions = selSettings.pca
  // 병렬분석 임계값을 화면 밖 스레드에서 미리 구해 둔다 — PCA-MDS·방법 비교를 고를 때 같은 크기면 캐시를 쓴다.
  const candidateRows = distribution.status === 'ready' ? distribution.input.indicators[0]?.values.length ?? 0 : 0
  useParallelThresholds(pcaOptions.retention === 'parallel' ? candidateRows : 0, candidateCount)
  const [selectionError, setSelectionError] = useState<string | null>(null)
  const tds = useMemo(() => (data ? tdsReference(data) : null), [data])

  const prepped = useMemo(
    () => (distribution.status === 'ready' ? applyPrepToIndicators(distribution.input.indicators, prep) : null),
    [distribution, prep],
  )
  const skew = useMemo(() => {
    if (distribution.status !== 'ready' || !prepped) return null
    const raw = meanAbsSkewness(distribution.input.indicators)
    const after = inputMode === 'preprocessed' && prepped.applied.length > 0 ? meanAbsSkewness(prepped.indicators) : raw
    return { raw, after }
  }, [distribution, inputMode, prepped])

  const selectionMode: SelectionMode = settings ? currentSelectionMode(settings, appliedMds?.provenance.methodKey ?? null) : 'all'
  const activeMethod: SelectionMethod | null = selectionMode === 'all' || selectionMode === 'custom' ? null : selectionMode
  const reselect = useSelectionReselect(Object.keys(prep).length + (inputMode === 'raw' ? 0 : 1000))

  /** 고른 방법으로 대표지표를 다시 뽑아 3·4단계 설정에 바로 넣는다(2단계 'SHI에 적용'과 같은 계산·같은 기록). */
  const applyMethod = useCallback((method: SelectionMethod, chosen: SelectionSettings, nextPrep: PrepMap, nextMode: MdsInputMode) => {
    if (distribution.status !== 'ready' || !settings) return
    setSelectionError(null)
    try {
      const handoff = buildMethodSelection(method, selectionInputFrom(distribution.input, nextPrep, nextMode), chosen, settings.weighting)
      if (handoff.indicators.length === 0) {
        setSelectionError('이 설정으로는 고른 지표가 없습니다. 단계 화면에서 설정을 바꿔 주세요.')
        return
      }
      if (!saveMdsHandoff(handoff, mdsHandoffKey(scope))) {
        setSelectionError('브라우저 저장소를 사용할 수 없어 대표지표를 적용하지 못했습니다.')
        return
      }
      writeStorage(mdsMethodKey(scope), method)
      consumeMdsHandoff()
    } catch (reason) {
      setSelectionError(reason instanceof Error ? reason.message : '대표지표를 선발하지 못했습니다.')
    }
  }, [consumeMdsHandoff, distribution, scope, settings])

  const setPrepMode = (mode: 'raw' | 'prep') => {
    if (distribution.status !== 'ready') return
    let nextPrep = prep
    if (mode === 'prep' && Object.keys(prep).length === 0) {
      nextPrep = recommendedPrep(distribution.input.indicators)
      savePrep(nextPrep, prepKey(scope))
      setPrep(nextPrep)
    }
    const nextMode: MdsInputMode = mode === 'prep' ? 'preprocessed' : 'raw'
    setInputMode(nextMode)
    writeStorage(mdsInputModeKey(scope), nextMode)
    // 지금 쓰는 선발을 바뀐 입력으로 다시 돌린다 — 같은 방법·적용 기록의 설정(3 점수화 '다시 선발'과 같은 규칙).
    // 전문가 지정은 값으로 고르지 않으므로 다시 돌리지 않는다(단계 화면에서 바꾸고 적용하지 않은 선택이 끼어들지 않게).
    if (activeMethod && activeMethod !== 'eo' && activeMethod !== 'eo_mds' && appliedMds) {
      applyMethod(activeMethod, settingsFromProvenance(appliedMds.provenance, selSettings), nextPrep, nextMode)
    }
  }

  const setSelectionMode = (mode: SelectionMode) => {
    if (mode === 'custom') return
    if (mode === 'all') {
      restoreAllIndicators()
      return
    }
    applyMethod(mode, selSettings, prep, inputMode)
  }

  /** 한 방법의 설정을 바꾸고 저장한다(2단계 화면과 같은 키). 그 방법(또는 그 설정을 쓰는 방법 비교)을 쓰는 중이면 다시 선발. */
  const updateSelection = (patch: Partial<SelectionSettings>, uses: SelectionMethod[]) => {
    const next = { ...selSettings, ...patch }
    setSelSettings(next)
    if (patch.pca) savePcaOptions(pcaOptionsKey(scope), patch.pca)
    if (patch.rmds) saveRmdsOptions(rmdsOptionsKey(scope), patch.rmds)
    if (patch.corrnet) saveCorrNetOptions(corrNetOptionsKey(scope), patch.corrnet)
    if (patch.na) saveNaOptions(naOptionsKey(scope), patch.na)
    if (patch.consensusMin !== undefined) saveConsensusMin(consensusMinKey(scope), patch.consensusMin)
    if (activeMethod && uses.includes(activeMethod)) applyMethod(activeMethod, next, prep, inputMode)
  }
  const setPca = (patch: Partial<PcaOptions>) => updateSelection({ pca: { ...selSettings.pca, ...patch } }, ['pca', 'consensus'])
  const setRmds = (patch: Partial<PcaOptions>) => updateSelection({ rmds: { ...selSettings.rmds, ...patch } }, ['rmds', 'consensus'])
  const setCorrNet = (patch: Partial<CorrNetOptions>) => updateSelection({ corrnet: { ...selSettings.corrnet, ...patch } }, ['corrnet', 'consensus'])
  const setNa = (patch: Partial<NaOptions>) => updateSelection({ na: { ...selSettings.na, ...patch } }, ['na', 'consensus'])

  const assessment = useMemo(() => data && settings && result ? assessDataset(data, settings, 1000) : null, [data, settings, result])
  const resultVersion = result ? `${result.overall.mean}:${result.includedCount}` : 'none'

  const canvasRef = useRef<HTMLDivElement>(null)

  if (resources.status === 'loading' || (data && !settings)) return <PageSkeleton label="노드 흐름을 불러오는 중입니다." />
  if (resources.status === 'error') {
    return <ErrorState pageTitle="노드 흐름" title="평가체계 자료를 불러올 수 없습니다" error={resources.error} onRetry={reload} />
  }
  if (!data || !settings) return null

  const basisMode = currentBasisMode(data, settings)
  const curve = settings.curve ?? 'linear'
  const overrideCount = settings.curveOverrides?.filter((value, index) => value !== null && settings.included[index]).length ?? 0
  const includedCount = settings.included.filter(Boolean).length
  const literatureCount = settings.basis.filter((basis, index) => basis === 'literature' && settings.included[index]).length
  const pcaWeightsReady = Boolean(settings.weightOverrides?.commonality && settings.weightOverrides?.variance_ratio)
  const additive = settings.integration === 'additive'
  // 내장 평가체계는 지표·점수·가중·통합이 고정이다 — 2~4번 노드의 조작을 숨기고 결과만 보인다(4 가중·통합 화면과 같은 규칙).
  const locked = Boolean(settings.preset)
  const meanScore = result
    ? result.indicators.filter((indicator) => indicator.included).reduce((sum, indicator) => sum + indicator.meanScore, 0) / Math.max(1, result.includedCount)
    : null
  const si = result ? sensitivityIndex(result) : null
  const r2 = result && tds ? compareWithDefaultTds(data, settings, result, tds) : null
  const prepCount = prepped?.applied.length ?? 0
  const prepOn = inputMode === 'preprocessed' && prepCount > 0

  return (
    <div className="observed-page flow-page">
      <PageHeader
        title="노드 흐름"
        description="노드에서 설정을 바꾸면 그 뒤 노드 결과가 바로 다시 계산됩니다."
      />
      <ActiveFrameworkNotice />

      <div className="flow-canvas" ref={canvasRef}>
        <FlowEdges containerRef={canvasRef} version={`${resultVersion}:${prepOn}:${selectionMode}:${distribution.status}`} />

        <FlowNode
          step="0"
          title="자료 확인"
          icon={Database}
          to={`${base}/data`}
          result={(
            <>
              <strong className="flow-value">완전사례 {data.fields.toLocaleString('ko-KR')}</strong>
              <span>지표 {data.indicators.length}개 · 권역 {data.regionsCount}</span>
            </>
          )}
        />

        <FlowNode
          step="1"
          title="분포·전처리"
          icon={SlidersHorizontal}
          to={`${base}/distribution`}
          busy={distribution.status === 'loading'}
          result={distribution.status === 'error'
            ? <span>지표 분포를 불러오지 못했습니다.</span>
            : skew ? (
              <>
                <strong className="flow-value">평균 |왜도| {skew.after.toFixed(2)}</strong>
                <span>{prepOn ? `전처리 ${prepCount}개 지표 · 원값 ${skew.raw.toFixed(2)}에서` : '원값 그대로'}</span>
              </>
            ) : <span>계산 중…</span>}
        >
          <Field label="입력">
            <SegmentedControl
              label="전처리"
              value={prepOn ? 'prep' : 'raw'}
              onChange={setPrepMode}
              disabled={distribution.status !== 'ready'}
              options={[{ key: 'raw', label: '원값' }, { key: 'prep', label: '추천 전처리' }]}
            />
          </Field>
        </FlowNode>

        <FlowNode
          step="2"
          title="대표지표 선발"
          icon={ListChecks}
          to={`${base}/indicators`}
          result={(
            <>
              <strong className="flow-value">지표 {includedCount}개</strong>
              <span>
                {locked ? '내장 평가체계 고정 지표'
                  : appliedMds ? appliedMds.method
                    : selectionMode === 'custom' ? '3 점수화에서 직접 고름'
                      : '선발 없이 전체 지표'}
              </span>
              {reselect.stale ? (
                <span className="flow-stale" role="alert">
                  선발 뒤 1단계 전처리가 바뀌었습니다.
                  <button type="button" className="button button--secondary flow-stale__btn" disabled={reselect.busy} onClick={() => { void reselect.reselect() }}>
                    {reselect.busy ? '다시 선발하는 중…' : '지금 전처리로 다시 선발'}
                  </button>
                </span>
              ) : null}
              {reselect.error ? <span className="flow-error" role="alert">{reselect.error}</span> : null}
              {selectionError ? <span className="flow-error" role="alert">{selectionError}</span> : null}
            </>
          )}
        >
          {locked ? null : (
            <>
              <Field label="방법">
                <select
                  className="flow-select"
                  aria-label="대표지표 방법"
                  value={selectionMode}
                  disabled={distribution.status !== 'ready'}
                  onChange={(event) => setSelectionMode(event.target.value as SelectionMode)}
                >
                  <option value="all">전체 지표(선발 없음)</option>
                  {SELECTION_METHOD_OPTIONS.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
                  {selectionMode === 'custom' ? <option value="custom" disabled>3 점수화에서 직접 고름</option> : null}
                </select>
              </Field>
              {selectionMode === 'pca' ? (
                <>
                  <Field label="상관">
                    <SegmentedControl<CorrMethod>
                      label="PCA 상관"
                      value={pcaOptions.corr}
                      onChange={(corr) => setPca({ corr })}
                      options={CORR_NODE_OPTIONS}
                    />
                  </Field>
                  <Field label="선발">
                    <SegmentedControl<SelectionRule>
                      label="PCA 선발 규칙"
                      value={pcaOptions.selection}
                      onChange={(selection) => setPca({ selection })}
                      options={[
                        { key: 'top', label: '최대 적재' },
                        { key: 'andrews', label: 'Andrews' },
                        // 2 대표지표 선발 화면에서 고른 다른 규칙도 지금 쓰는 값으로 보이게 한다.
                        ...(pcaOptions.selection === 'top' || pcaOptions.selection === 'andrews'
                          ? []
                          : [{ key: pcaOptions.selection, label: FLOW_SELECTION_LABEL[pcaOptions.selection] }]),
                      ]}
                    />
                  </Field>
                </>
              ) : null}
              {selectionMode === 'rmds' ? (
                <>
                  <Field label="상관">
                    <SegmentedControl<CorrMethod> label="영역층화 상관" value={selSettings.rmds.corr} onChange={(corr) => setRmds({ corr })} options={CORR_NODE_OPTIONS} />
                  </Field>
                  <Field label="선발">
                    <SegmentedControl<SelectionRule>
                      label="영역층화 선발 규칙"
                      value={selSettings.rmds.selection}
                      onChange={(selection) => setRmds({ selection })}
                      options={[
                        { key: 'top', label: '최대 적재' },
                        { key: 'andrews', label: 'Andrews' },
                        ...(selSettings.rmds.selection === 'top' || selSettings.rmds.selection === 'andrews'
                          ? []
                          : [{ key: selSettings.rmds.selection, label: FLOW_SELECTION_LABEL[selSettings.rmds.selection] }]),
                      ]}
                    />
                  </Field>
                </>
              ) : null}
              {selectionMode === 'corrnet' ? (
                <>
                  <Field label="상관">
                    <SegmentedControl<CorrMethod> label="상관 네트워크 상관" value={selSettings.corrnet.corr} onChange={(corr) => setCorrNet({ corr })} options={CORR_NODE_OPTIONS} />
                  </Field>
                  <Field label="임계">
                    <ThresholdSelect label="상관 네트워크 |r| 임계" value={selSettings.corrnet.threshold} onChange={(threshold) => setCorrNet({ threshold })} />
                  </Field>
                </>
              ) : null}
              {selectionMode === 'na' ? (
                <>
                  <Field label="중심성">
                    <SegmentedControl<CentralityKind> label="중심성" value={selSettings.na.centrality} onChange={(centrality) => setNa({ centrality })} options={CENTRALITY_NODE_OPTIONS} />
                  </Field>
                  <Field label="임계">
                    <ThresholdSelect label="네트워크 중심성 |r| 임계" value={selSettings.na.threshold} onChange={(threshold) => setNa({ threshold })} />
                  </Field>
                </>
              ) : null}
              {selectionMode === 'consensus' ? (
                <Field label="합의">
                  <SegmentedControl<string>
                    label="합의 기준"
                    value={String(Math.min(selSettings.consensusMin, 4))}
                    onChange={(value) => updateSelection({ consensusMin: Number(value) }, ['consensus'])}
                    options={[1, 2, 3, 4].map((count) => ({ key: String(count), label: `${count}개 이상` }))}
                  />
                </Field>
              ) : null}
              {selectionMode === 'eo' ? <p className="flow-hint">지표는 단계 화면에서 고릅니다.</p> : null}
              {selectionMode === 'eo_mds' ? <p className="flow-hint">전문가 선정 최소자료군(EO-MDS) · 대표지표만 정하고 가중은 아래에서 고릅니다.</p> : null}
            </>
          )}
        </FlowNode>

        <FlowNode
          step="3"
          title="점수화"
          icon={FlaskConical}
          to={`${base}/scoring`}
          result={meanScore === null ? <span>지표를 1개 이상 고르세요.</span> : (
            <>
              <strong className="flow-value">평균 점수 {(meanScore * 100).toFixed(0)}점</strong>
              <span>{settings.preset ? PRESET_SCORING_SUMMARY[settings.preset] : `문헌 기준 ${literatureCount} · 관측 기준 ${includedCount - literatureCount}${overrideCount > 0 ? ` · 지표별 함수 ${overrideCount}개` : ''}`}</span>
            </>
          )}
        >
          {locked ? null : (
            <>
              <Field label="기준">
                <span title={!data.indicators.some((indicator) => indicator.literatureSpec) ? '문헌 기준은 업로드 때 측정법을 확인한 경우에만 사용할 수 있습니다.' : undefined}>
                  <SegmentedControl<BasisMode | 'custom'>
                    label="점수 기준"
                    value={basisMode ?? 'custom'}
                    disabled={!data.indicators.some((indicator) => indicator.literatureSpec)}
                    onChange={(mode) => { if (mode !== 'custom') setSettings((s) => (s ? withBasisMode(data, s, mode) : s)) }}
                    options={basisMode ? BASIS_MODE_OPTIONS : [...BASIS_MODE_OPTIONS, { key: 'custom' as const, label: '직접 조정' }]}
                  />
                </span>
                {!data.indicators.some((indicator) => indicator.literatureSpec) ? <small className="mds-note">문헌 기준은 업로드 때 측정법 확인 시 사용합니다.</small> : null}
              </Field>
              <Field label="함수">
                <SegmentedControl<CurveFamily>
                  label="점수 함수"
                  value={curve === 'aicc' ? 'aicc' : curve}
                  onChange={(next) => setSettings((s) => (s ? { ...s, curve: next } : s))}
                  options={curve === 'aicc' ? [...CURVE_NODE_OPTIONS, { key: 'aicc' as const, label: 'AICc' }] : CURVE_NODE_OPTIONS}
                />
              </Field>
            </>
          )}
        </FlowNode>

        <FlowNode
          step="4"
          title="가중·통합"
          icon={Scale}
          to={`${base}/integration`}
          result={result ? (
            <>
              <strong className="flow-value">SHI {result.overall.mean.toFixed(1)}</strong>
              <GradeBar result={result} />
            </>
          ) : <span>지표를 1개 이상 고르세요.</span>}
        >
          {locked ? null : (
            <>
              <Field label="가중">
                <SegmentedControl<WeightingKey>
                  label="가중치"
                  value={settings.weighting}
                  onChange={(weighting) => setSettings((s) => (s ? { ...s, weighting } : s))}
                  disabled={!additive}
                  options={WEIGHTING_OPTIONS.map((option) => ({
                    ...option,
                    disabled: (option.key === 'commonality' || option.key === 'variance_ratio') && !pcaWeightsReady,
                  }))}
                />
              </Field>
              {!pcaWeightsReady ? <p className="flow-hint">공통성·분산비율은 PCA-MDS로 선발했을 때 고를 수 있습니다. PCA 가중은 어떤 선발에도 쓸 수 있습니다.</p> : null}
              <Field label="통합">
                <SegmentedControl<IntegrationKey>
                  label="통합 방법"
                  value={settings.integration}
                  onChange={(integration) => setSettings((s) => (s ? { ...s, integration } : s))}
                  options={INTEGRATION_OPTIONS}
                />
              </Field>
            </>
          )}
        </FlowNode>

        <FlowNode
          step="5"
          title="검증·저장"
          icon={BarChart3}
          to={`${base}/validation`}
          result={result ? (
            <>
              <dl className="flow-stats">
                <div><dt>SHI 평균</dt><dd>{result.overall.mean.toFixed(1)}</dd></div>
                <div><dt>중앙값</dt><dd>{result.overall.median.toFixed(1)}</dd></div>
                <div><dt>민감도 SI</dt><dd>{si === null || !Number.isFinite(si) ? '—' : si.toFixed(2)}</dd></div>
                <div><dt>R² vs TDS</dt><dd>{r2?.display ?? '—'}</dd></div>
              </dl>
              <span>권역 {regionExtremes(result)}</span>
              <Link className="flow-link" to={`${base}/validation`}><Layers size={14} aria-hidden="true" />검증·저장 화면에서 저장하기</Link>
            </>
          ) : <span>지표를 1개 이상 고르세요.</span>}
        />
        <FlowNode
          step="6" title="건강성 평가" icon={HeartPulse} to={`${base}/assessment`}
          result={assessment ? <><span>{assessmentNodeSummary(assessment)}</span><Link className="flow-link" to={`${base}/assessment`}>6 건강성 평가 화면 열기</Link></> : <span>지표를 1개 이상 고르세요.</span>}
        />
      </div>
      <TermList terms={['MDS', 'CND', 'AICc', 'SI', 'R²', 'TDS']} />
    </div>
  )
}
