import { ArrowRight, Download, RotateCcw } from 'lucide-react'
import { PageHeader } from '../ui'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { computeMdsStability, type MdsStability } from '../api/client'
import { useSelectionReselect } from '../observed/use-reselect'
import { ErrorState, PageSkeleton, SectionHeader, StatusBadge } from '../components/States'
import { domainLabel } from '../observed/shi-provisional'
import { mdsCandidateIndicators, type DistIndicator } from '../observed/distribution-stats'
import { useSoilSystem } from '../context/SoilSystemContext'
import { useWorkingFramework } from '../context/WorkingFrameworkContext'
import { ShiSelectionStatus } from '../observed/ShiSelectionStatus'
import { DisclosureChevron } from '../components/DisclosureChevron'
import { TermList } from '../components/TermList'
import {
  consensusMinKey,
  corrNetOptionsKey,
  eoSelectionKey,
  loadConsensusMin,
  loadScreenCorrNetOptions,
  loadScreenEoExcluded,
  loadScreenNaOptions,
  loadScreenRmdsOptions,
  mdsHandoffKey,
  mdsInputModeKey,
  mdsMethodKey,
  naOptionsKey,
  pcaOptionsKey,
  readAppliedSelectionProvenance,
  rmdsOptionsKey,
  saveConsensusMin,
  saveCorrNetOptions,
  saveEoExcluded,
  saveMdsHandoff,
  saveNaOptions,
  saveRmdsOptions,
  toConsensusPcaOptions,
  type CorrNetOptions,
  type MdsInputMode,
  type MdsSelectionProvenance,
  type MdsWeightOverrides,
  type NaOptions,
} from '../observed/mds-selection'
import { applyPrepToIndicators, loadPrep, prepKey, prepSummaryLabel, type PrepMap } from '../observed/prep-selection'
import { MethodReferenceLink } from '../observed/MethodReference'
import { useMeasuredWidth } from '../observed/use-measured-width'
import { loadScreenPcaOptions, savePcaOptions } from '../observed/pca-options-storage'
import { StageFlowFooter } from '../observed/stage-flow'
import type { WeightingKey } from '../observed/shi-recompute'
import { useProjectDataset, type DistributionDataset } from '../workspace/ProjectDatasetContext'
import { workingFrameworkKey } from '../workspace/project-storage'
import {
  correlationMatrix,
  correlationNetworkSelection,
  componentLabel,
  consensusSelection,
  DEFAULT_PCA_OPTIONS,
  SCREEN_DEFAULT_PCA_OPTIONS,
  EDGE_ALPHA,
  kmoLabel,
  parallelAnalysisThresholds,
  pcaAdequacy,
  pcaAdequacyWarning,
  pcaMethodLabel,
  runNetworkMds,
  runPca,
  runRmds,
  runSelectionStability,
  selectedPcaWeightSources,
  selectionDiagnostics,
  type CentralityKind,
  type CorrMethod,
  type PcaOptions,
  type RetentionRule,
  type RotationRule,
  type SelectionRule,
} from '../observed/mds-analysis'
import { consensusMethods, corrNetMethodLabel, naMethodLabel, pcaProvenance } from '../observed/node-flow'
import { EO_MDS, eoMethodLabel, presetCoverage, presetMethodLabel, selectionMatchesPreset } from '../observed/indicator-sets'
import { useParallelThresholds } from '../observed/parallel-thresholds'
import { downloadCsv, todayStamp } from '../observed/download'
import { pcaLoadingsCsv } from '../observed/result-export'
import { chartTipPosition, chartTipStyle } from '../components/chartTip'

type Resources =
  | { status: 'loading' }
  | { status: 'error'; error: Error }
  | { status: 'ready'; indicators: DistIndicator[]; clusterIndex: number[]; artifactSha256: string; sourceSha256: string }
  | { status: 'misaligned' }

type Method = 'pca' | 'rmds' | 'corrnet' | 'na' | 'eo_mds' | 'eo' | 'consensus'

const METHOD_OPTS: { key: Method; label: string }[] = [
  { key: 'pca', label: 'PCA-MDS' },
  { key: 'rmds', label: '영역층화(RMDS)' },
  { key: 'corrnet', label: '상관 네트워크' },
  { key: 'na', label: '네트워크 중심성(NA)' },
  { key: 'eo_mds', label: 'EO-MDS' },
  { key: 'eo', label: '직접 고르기' },
  { key: 'consensus', label: '방법 비교' },
]

function loadMdsMethod(system: string): Method {
  try {
    const stored = window.localStorage.getItem(mdsMethodKey(system))
    // 예전 저장값 'network'는 상관 네트워크 탭이었다.
    const saved = stored === 'network' ? 'corrnet' : stored
    return METHOD_OPTS.some((option) => option.key === saved) ? saved as Method : 'pca'
  } catch {
    return 'pca'
  }
}

function loadApplyPrep(system: string): boolean {
  try {
    return window.localStorage.getItem(mdsInputModeKey(system)) !== 'raw'
  } catch {
    return true
  }
}

function useIndicatorMatrix(
  loader: (signal?: AbortSignal) => Promise<DistributionDataset>,
  cacheKey: string,
): { resources: Resources; reload: () => void } {
  const [resources, setResources] = useState<Resources>({ status: 'loading' })
  const [nonce, setNonce] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setResources({ status: 'loading' })
    void loader(controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        const indicators = data.indicators
        const n = indicators[0]?.values.length ?? 0
        if (!indicators.every((d) => d.values.length === n) || n === 0) {
          setResources({ status: 'misaligned' })
          return
        }
        // 군집 번호(시군)는 서버 재표집에만 쓴다. 지역명은 산출물에 들어 있지 않다.
        const { clusterIndex, artifactSha256, sourceSha256 } = data
        if (!artifactSha256 || !sourceSha256) {
          setResources({ status: 'error', error: new Error('지표 선발 정보를 확인할 수 없습니다.') })
          return
        }
        setResources({ status: 'ready', indicators, clusterIndex, artifactSha256, sourceSha256 })
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return
        setResources({ status: 'error', error: reason instanceof Error ? reason : new Error('지표 행렬 로드 실패') })
      })
    return () => controller.abort()
  }, [nonce, loader, cacheKey])
  return { resources, reload: () => setNonce((v) => v + 1) }
}

function Seg<T extends string>({ label, value, options, onChange, disabledKeys, hints }: {
  label: string
  value: T
  options: { key: T; label: string }[]
  onChange: (v: T) => void
  disabledKeys?: ReadonlySet<T>
  hints?: Partial<Record<T, string>>
}) {
  return (
    <div className="opt">
      <span className="opt__label">{label}</span>
      <div className="seg seg--sm" role="group" aria-label={label}>
        {options.map((o) => (
          <button key={o.key} type="button" disabled={disabledKeys?.has(o.key)} title={hints?.[o.key]}
            className={`seg__btn ${value === o.key ? 'seg__btn--active' : ''}`}
            aria-pressed={value === o.key} onClick={() => onChange(o.key)}>{o.label}</button>
        ))}
      </div>
      {hints?.[value] ? <p className="opt__hint">{hints[value]}</p> : null}
    </div>
  )
}

function Slider({ label, value, min, max, step, onChange, display }: {
  label: string
  value: number
  min: number
  max: number
  step: number
  onChange: (v: number) => void
  display: string
}) {
  return (
    <div className="opt">
      <span className="opt__label">{label} <strong>{display}</strong></span>
      <input type="range" min={min} max={max} step={step} value={value} aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  )
}

const PCA_ONLY_WEIGHTINGS = new Set<WeightingKey>(['commonality', 'variance_ratio'])

/**
 * 선발한 대표지표를 3·4단계로 넘긴다. 가중치는 4 가중·통합에서만 고른다(2026-10-02 중복 정리) —
 * 여기서는 지금 고른 가중치를 그대로 넘기고, PCA가 아닌 선발로 바꿨는데 PCA 기반 가중(공통성·분산비율)이
 * 골라져 있으면 근거가 없으므로 균등으로 돌린다.
 */
function jaccardOf(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  const union = new Set([...a, ...b]).size
  if (union === 0) return 0
  let both = 0
  for (const key of a) if (b.has(key)) both += 1
  return both / union
}

function ApplyToShi({ method, picks, provenance, weightOverrides }: {
  method: string
  picks: { key: string; name: string }[]
  provenance: MdsSelectionProvenance
  weightOverrides?: MdsWeightOverrides
}) {
  const navigate = useNavigate()
  const { base, storageScope: system } = useSoilSystem()
  const { data, resources, settings } = useWorkingFramework()
  const isPca = provenance.methodKey === 'pca'
  const current = settings?.weighting ?? 'equal'
  const weighting: WeightingKey = !isPca && PCA_ONLY_WEIGHTINGS.has(current) ? 'equal' : current
  const [applyError, setApplyError] = useState<string | null>(null)
  const unmatchedPicks = useMemo(() => {
    if (!data) return []
    const shiKeys = new Set(data.indicators.map((indicator) => indicator.key))
    return picks.filter((pick) => !shiKeys.has(pick.key))
  }, [data, picks])
  const applicableCount = data ? picks.length - unmatchedPicks.length : picks.length
  const ready = resources.status === 'ready' && data !== null
  // 내장 평가체계는 지표가 고정이다. 선발 결과는 볼 수 있지만 SHI에는 넣지 않는다.
  const locked = Boolean(settings?.preset)
  const apply = () => {
    setApplyError(null)
    if (locked) return
    if (!ready) {
      setApplyError('평가체계 자료가 준비되지 않아 다음 단계로 전달할 수 없습니다.')
      return
    }
    const saved = saveMdsHandoff({
      schemaVersion: 'mds-handoff-v2',
      method,
      indicators: picks,
      weighting,
      provenance,
      ...(weightOverrides ? { weightOverrides } : {}),
    }, mdsHandoffKey(system))
    if (!saved) {
      setApplyError('브라우저 저장소를 사용할 수 없어 다음 단계로 전달하지 못했습니다. 저장소 허용 여부를 확인해 주세요.')
      return
    }
    navigate(`${base}/scoring`)
  }
  return (
    <div className="mds-weighting">
      {resources.status === 'error' && <p className="mds-apply-error" role="alert">평가체계 자료를 불러오지 못해 적용할 수 없습니다.</p>}
      {unmatchedPicks.length > 0 && (
        <p className="mds-weighting__notice">
          {unmatchedPicks.map((pick) => pick.name).join('·')}은 SHI 후보군에 없어 다음 단계에서 제외됩니다.
        </p>
      )}
      <div className="mds-apply-row" id="mds-apply">
        <button type="button" className="button button--primary" onClick={apply} disabled={!ready || applicableCount === 0 || locked} aria-describedby={locked ? 'mds-apply-locked' : undefined}>
          이 대표지표를 SHI에 적용 ({applicableCount}개) <ArrowRight size={16} aria-hidden="true" />
        </button>
      </div>
      {locked ? <p className="mds-note" id="mds-apply-locked">내장 평가체계는 지표가 고정이라 선발 결과를 적용하지 않습니다. 개요에서 현행 방식으로 바꾸면 적용할 수 있습니다.</p> : null}
      {applyError && <p className="mds-apply-error" role="alert">{applyError}</p>}
    </div>
  )
}

function Scree({ eigenvalues, retained, thresholds }: { eigenvalues: number[]; retained: number; thresholds?: number[] | null }) {
  const shown = eigenvalues.slice(0, Math.max(12, retained))
  // 직접 지정한 성분까지 모두 보이도록 좁은 화면에서는 차트 안에서만 가로 스크롤한다.
  const { ref: wrapRef, width: measuredWidth } = useMeasuredWidth<HTMLDivElement>(520)
  const W = Math.max(measuredWidth, shown.length * 44)
  const H = Math.round(Math.min(190, Math.max(140, measuredWidth * 0.2)))
  const padB = 22
  const padL = 6
  const max = Math.max(...shown, 1, ...(thresholds ? thresholds.slice(0, shown.length) : []))
  const bw = (W - padL) / shown.length
  const yFor = (v: number) => (H - padB) - (v / max) * (H - padB - 6)
  const total = eigenvalues.reduce((a, b) => a + b, 0) || 1
  const [tip, setTip] = useState<{ px: number; py: number; dx: number; pc: number; lambda: number; pct: number; cum: number; pa: number | null } | null>(null)
  const paLine = thresholds
    ? shown.map((_, i) => `${(padL + i * bw + bw / 2).toFixed(1)},${yFor(thresholds[i]).toFixed(1)}`).join(' ')
    : null
  return (
    <div className="chart-wrap scree-wrap" ref={wrapRef} role="region" aria-label="스크리 도표 가로 스크롤" tabIndex={0}>
      <svg
        className="scree" style={{ minWidth: W }} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="스크리 도표 (고유값)"
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect()
          const vx = ((e.clientX - rect.left) / rect.width) * W
          const i = Math.min(shown.length - 1, Math.max(0, Math.floor((vx - padL) / bw)))
          const cum = shown.slice(0, i + 1).reduce((a, b) => a + b, 0) / total
          setTip({
            ...chartTipPosition(e.clientX - rect.left, Math.max(e.clientY - rect.top, 40), rect.width, 70),
            pc: i + 1,
            lambda: shown[i],
            pct: (shown[i] / total) * 100,
            cum: cum * 100,
            pa: thresholds ? thresholds[i] : null,
          })
        }}
        onMouseLeave={() => setTip(null)}
      >
        <line className="scree__kaiser" x1={padL} y1={yFor(1)} x2={W} y2={yFor(1)} />
        <text className="scree__klabel" x={W - 2} y={yFor(1) - 3} textAnchor="end">λ=1</text>
        {shown.map((v, i) => {
          const h = (H - padB) - yFor(v)
          return (
            <g key={i}>
              <rect className={`scree__bar ${i < retained ? 'scree__bar--retain' : ''}`} x={padL + i * bw + 2} y={yFor(v)} width={bw - 4} height={h} />
              <text className="scree__x" x={padL + i * bw + bw / 2} y={H - 5} textAnchor="middle">PC{i + 1}</text>
            </g>
          )
        })}
        {paLine ? <polyline className="scree__pa" points={paLine} /> : null}
      </svg>
      {thresholds ? <p className="scree__legend"><span className="scree__legend-pa" aria-hidden="true" /> 병렬분석 95% 기준 · <span className="scree__legend-k" aria-hidden="true" /> λ=1</p> : null}
      {tip ? (
        <div className="chart-tip" aria-hidden="true" style={chartTipStyle(tip)}>
          PC{tip.pc} · λ={tip.lambda.toFixed(2)}
          <small>설명분산 {tip.pct.toFixed(1)}% · 누적 {tip.cum.toFixed(1)}%{tip.pa !== null ? ` · 병렬분석 ${tip.pa.toFixed(2)}` : ''}</small>
        </div>
      ) : null}
    </div>
  )
}

const CORR_OPTS: { key: CorrMethod; label: string }[] = [{ key: 'pearson', label: 'Pearson' }, { key: 'spearman', label: 'Spearman' }]
const RETENTION_OPTS: { key: RetentionRule; label: string }[] = [
  { key: 'kaiser', label: 'Kaiser 자동' },
  { key: 'kaiser5', label: 'Kaiser+5%' },
  { key: 'parallel', label: '병렬분석' },
  { key: 'cumulative', label: '누적 설명분산' },
  { key: 'manual', label: '직접 지정' },
]
const SELECTION_OPTS: { key: SelectionRule; label: string }[] = [
  { key: 'top', label: '최대 적재' },
  { key: 'andrews', label: 'Andrews' },
  { key: 'andrews_sum', label: 'Andrews Σ|r|' },
  { key: 'norm', label: 'Norm 값' },
  { key: 'threshold', label: '적재 임계' },
]
const ROTATION_OPTS: { key: RotationRule; label: string }[] = [
  { key: 'none', label: '회전 없음' },
  { key: 'varimax', label: 'Varimax' },
]
const CENTRALITY_OPTS: { key: CentralityKind; label: string }[] = [
  { key: 'eigenvector', label: '고유벡터' },
  { key: 'degree', label: '연결 정도' },
  { key: 'betweenness', label: '매개' },
]
const CENTRALITY_LABEL: Record<CentralityKind, string> = { eigenvector: '고유벡터 중심성', degree: '연결 정도 중심성', betweenness: '매개 중심성' }

const RETENTION_DESCRIPTION: Record<RetentionRule, string> = {
  kaiser: '고유값이 1을 넘는 성분을 유지합니다(Kaiser 1960).',
  kaiser5: '고유값이 1을 넘고 설명분산이 5% 이상인 성분을 유지합니다(Andrews 등 토양질 MDS 연구에서 흔한 조합).',
  parallel: '같은 크기의 무작위 자료 1,000개에서 얻은 고유값 95백분위보다 큰 성분만 PC1부터 연속으로 유지합니다(Horn 1965·Glorfeld 1995).',
  cumulative: '누적 설명분산이 목표에 처음 도달하는 성분까지 유지합니다.',
  manual: '연구자가 정한 성분 수를 유지합니다.',
}

const SELECTION_DESCRIPTION: Record<SelectionRule, string> = {
  top: '성분마다 |적재량|이 가장 큰 지표 하나를 고릅니다.',
  andrews: '성분마다 최대 |적재량|의 90% 이내인 지표를 |적재량| 순으로 보며, 이미 고른 지표와 |r|이 기준 미만인 것만 더합니다(Andrews 등 2002).',
  andrews_sum: 'Andrews와 같되, 90% 이내 후보를 서로 간 |r|의 합이 큰 순으로 봅니다 — 묶음을 가장 잘 대표하는 지표를 우선 남깁니다.',
  norm: '지표를 |적재량|이 가장 큰 성분에 묶고(그 |적재량|이 기준 이상), 묶음마다 Norm 값(유지 성분 적재량 벡터 길이)이 최댓값의 90% 이내인 지표를 Norm 순으로 보며 |r| 기준 미만인 것만 남깁니다(Yemefack 등 2006).',
  threshold: '|적재량|이 기준 이상인 지표를 모두 고릅니다.',
}

function ComponentCountControl({ value, max, onChange }: { value: number; max: number; onChange: (value: number) => void }) {
  const update = (next: number) => onChange(Math.min(max, Math.max(1, Math.round(next))))
  return (
    <div className="opt mds-component-count">
      <span className="opt__label">유지할 주성분 수 <strong>{value}개</strong></span>
      <div className="mds-component-count__controls">
        <input type="range" min={1} max={max} step={1} value={value} aria-label="유지할 주성분 수"
          onChange={(event) => update(Number(event.target.value))} />
        <input type="number" min={1} max={max} step={1} value={value} aria-label="주성분 수 직접 입력"
          onChange={(event) => update(Number(event.target.value))} />
        <span>최대 {max}</span>
      </div>
    </div>
  )
}

/** PCA 설정은 기본값 요약 한 줄로 접어 둔다 — 선택지 15개가 첫 화면에 한꺼번에 보이지 않게(11-11 impeccable critique). */
function PcaSettingsDisclosure({ opts, children }: { opts: PcaOptions; children: ReactNode }) {
  const label = (list: { key: string; label: string }[], key: string) => list.find((o) => o.key === key)?.label ?? key
  const summary = [
    label(CORR_OPTS, opts.corr),
    label(ROTATION_OPTS, opts.rotation),
    label(SELECTION_OPTS, opts.selection),
    label(RETENTION_OPTS, opts.retention),
  ].join(' · ')
  return (
    <details className="disc pca-settings">
      <summary>
        <span className="disc__label">{summary}</span>
        <span className="disc__value">설정 바꾸기</span>
        <DisclosureChevron />
      </summary>
      <div className="pca-settings__body">{children}</div>
    </details>
  )
}

function PcaOptionControls({ opts, set }: {
  opts: PcaOptions
  set: (patch: Partial<PcaOptions>) => void
}) {
  const usesRedundancy = opts.selection === 'andrews' || opts.selection === 'andrews_sum' || opts.selection === 'norm'
  const usesLoading = opts.selection === 'threshold' || opts.selection === 'norm'
  return (
    <>
      <div className="opt-grid">
        <Seg label="상관 방식" value={opts.corr} options={CORR_OPTS} onChange={(corr) => set({ corr })} />
        <Seg label="회전" value={opts.rotation} options={ROTATION_OPTS} onChange={(rotation) => set({ rotation })} />
        <Seg label="MDS 선발 규칙" value={opts.selection} options={SELECTION_OPTS} hints={SELECTION_DESCRIPTION} onChange={(selection) => set({ selection })} />
      </div>
      {(usesRedundancy || usesLoading) && (
        <div className="opt-detail">
          {usesLoading && (
            <Slider label={opts.selection === 'norm' ? '묶음 기준 |load|' : '적재 임계 |load|'} value={opts.loadingThreshold} min={0.3} max={0.9} step={0.05}
              display={opts.loadingThreshold.toFixed(2)} onChange={(loadingThreshold) => set({ loadingThreshold })} />
          )}
          {usesRedundancy && (
            <Slider label="중복 판정 |r|" value={opts.redundancyR} min={0.5} max={0.9} step={0.05}
              display={opts.redundancyR.toFixed(2)} onChange={(redundancyR) => set({ redundancyR })} />
          )}
        </div>
      )}
    </>
  )
}

function PcaAdequacyWarning({ columns, corrMethod }: { columns: number[][]; corrMethod: CorrMethod }) {
  const message = useMemo(() => pcaAdequacyWarning(pcaAdequacy(correlationMatrix(columns, corrMethod), columns[0]?.length ?? 0)), [columns, corrMethod])
  if (!message) return null
  return (
    <p className="mds-warning mds-warning--adequacy" role="alert">
      <StatusBadge tone="amber">PCA 근거 약함</StatusBadge>
      <span>{message}</span>
    </p>
  )
}

/** PCA 적합성 — KMO·Bartlett. 낮으면 PCA로 대표지표를 고르는 근거가 약하다는 신호다. */
function AdequacyPanel({ indicators, columns, corrMethod }: { indicators: DistIndicator[]; columns: number[][]; corrMethod: CorrMethod }) {
  const adequacy = useMemo(() => pcaAdequacy(correlationMatrix(columns, corrMethod), columns[0]?.length ?? 0), [columns, corrMethod])
  const lowMsa = adequacy.msa
    ? adequacy.msa.map((value, i) => ({ value, i })).filter((row) => row.value < 0.5).sort((a, b) => a.value - b.value)
    : []
  return (
    <section className="content-panel" aria-label="PCA 적합성">
      <SectionHeader title="PCA 적합성" />
      {adequacy.singular ? (
        <p className="shi-empty">상관행렬이 특이해 계산할 수 없습니다.</p>
      ) : (
        <>
          <dl className="observed-metric-grid observed-metric-grid--four" aria-label="PCA 적합성 요약">
            <div><dt>KMO</dt><dd>{adequacy.kmo?.toFixed(3) ?? '—'}<small> {adequacy.kmo !== null ? kmoLabel(adequacy.kmo) : ''}</small></dd></div>
            <div><dt>Bartlett χ²</dt><dd>{adequacy.bartlettChi2?.toFixed(1) ?? '—'}</dd></div>
            <div><dt>자유도</dt><dd>{adequacy.bartlettDf}</dd></div>
            <div><dt>p</dt><dd>{adequacy.bartlettP === null ? '—' : adequacy.bartlettP < 0.001 ? '< 0.001' : adequacy.bartlettP.toFixed(3)}</dd></div>
          </dl>
          {lowMsa.length > 0 ? (
            <p className="mds-note">지표별 적합도(MSA)가 0.5 미만: {lowMsa.map((row) => `${indicators[row.i].displayName} ${row.value.toFixed(2)}`).join(' · ')}</p>
          ) : null}
        </>
      )}
    </section>
  )
}

/** 선발 집합 점검 — 고른 지표끼리 여전히 겹치는지(최대 |r|·VIF). */
function SelectionCheck({ indicators, columns, corrMethod, selectedIndices }: {
  indicators: DistIndicator[]
  columns: number[][]
  corrMethod: CorrMethod
  selectedIndices: number[]
}) {
  const corr = useMemo(() => correlationMatrix(columns, corrMethod), [columns, corrMethod])
  const diag = useMemo(() => selectionDiagnostics(corr, selectedIndices), [corr, selectedIndices])
  if (selectedIndices.length < 2) return null
  const maxVif = diag.vif ? Math.max(...diag.vif) : null
  const maxVifIndex = diag.vif && maxVif !== null ? selectedIndices[diag.vif.indexOf(maxVif)] : null
  const highR = diag.maxPair ? Math.abs(diag.maxPair.r) >= 0.7 : false
  const highVif = maxVif !== null && maxVif >= 5
  return (
    <div className="mds-check" role="group" aria-label="선발 집합 점검">
      <span className="mds-check__item">
        선발 지표끼리 최대 |r|
        <strong>{diag.maxPair ? Math.abs(diag.maxPair.r).toFixed(2) : '—'}</strong>
        {diag.maxPair ? <small>{indicators[diag.maxPair.i].displayName}·{indicators[diag.maxPair.j].displayName}</small> : null}
        {highR ? <StatusBadge tone="amber">0.7 이상</StatusBadge> : null}
      </span>
      <span className="mds-check__item">
        최대 VIF
        <strong>{diag.singular ? '계산 불가' : maxVif?.toFixed(2) ?? '—'}</strong>
        {maxVifIndex !== null ? <small>{indicators[maxVifIndex].displayName}</small> : null}
        {highVif ? <StatusBadge tone="amber">5 이상</StatusBadge> : null}
      </span>
    </div>
  )
}


/** 선발 안정성 — 재표집 단위를 통째로 뽑아 다시 적합했을 때 같은 지표가 다시 뽑히는 비율.
    제공 자료는 시군 군집 재표집 1,000회를 서버(VPS)에서, 내 자료는 행(포장) 재표집을 브라우저에서
    돌린다(내 자료 행렬은 서버로 보내지 않는다). */
function StabilityPanel({ indicators, columns, clusterIndex, opts, parallelThresholds, serverAllowed, onDone, onError }: {
  indicators: DistIndicator[]
  columns: number[][]
  clusterIndex: number[]
  opts: PcaOptions
  parallelThresholds: number[] | null
  serverAllowed: boolean
  /** 계산이 끝나면 지표별 재선발 비율을 위(대표지표 칩)로 넘긴다. */
  onDone?: (data: MdsStability) => void
  onError?: () => void
}) {
  const [state, setState] = useState<
    | { status: 'idle' }
    | { status: 'running'; done: number; total: number }
    | { status: 'error'; message: string }
    | { status: 'done'; data: MdsStability }
  >({ status: 'idle' })
  const controllerRef = useRef<AbortController | null>(null)
  const ready = clusterIndex.length === columns[0]?.length
  // 설정이 바뀌면 패널이 새로 만들어진다(key). 잠깐 기다렸다가 저절로 계산해 대표지표 옆에 안정성을 붙인다
  // (11-13 연구자 결정: 대표지표는 안정성 비율과 함께 본다). 설정을 연달아 바꾸면 앞 계산은 멈춘다.
  useEffect(() => {
    if (!ready) return undefined
    const timer = window.setTimeout(() => start(), 800)
    return () => {
      window.clearTimeout(timer)
      controllerRef.current?.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (!ready) {
    return null
  }

  const nextSignal = () => {
    controllerRef.current?.abort()
    controllerRef.current = new AbortController()
    return controllerRef.current.signal
  }
  const finish = (data: MdsStability) => {
    setState({ status: 'done', data })
    onDone?.(data)
  }
  const fail = (reason: unknown) => {
    if (controllerRef.current?.signal.aborted) return
    setState({ status: 'error', message: reason instanceof Error ? reason.message : '안정성 계산에 실패했습니다.' })
    onError?.()
  }

  const runServer = () => {
    // 병렬분석은 브라우저가 구한 임계값을 함께 보내야 한다(서버는 모의를 돌리지 않는다).
    const thresholds = opts.retention === 'parallel'
      ? parallelThresholds ?? parallelAnalysisThresholds(columns[0].length, columns.length)
      : null
    setState({ status: 'running', done: 0, total: 1000 })
    computeMdsStability(columns, clusterIndex, {
      corr: opts.corr,
      retention: opts.retention,
      manualComponents: opts.manualComponents,
      selection: opts.selection,
      loadingThreshold: opts.loadingThreshold,
      redundancyR: opts.redundancyR,
      ...(opts.retention === 'cumulative' ? { cumulativeTarget: opts.cumulativeTarget } : {}),
      ...(opts.rotation === 'varimax' ? { rotation: opts.rotation } : {}),
      ...(thresholds ? { parallelThresholds: thresholds } : {}),
    }, nextSignal())
      .then(finish)
      .catch(fail)
  }

  const runBrowser = () => {
    setState({ status: 'running', done: 0, total: 1000 })
    runSelectionStability(columns, clusterIndex, opts, {
      signal: nextSignal(),
      onProgress: (done, total) => setState({ status: 'running', done, total }),
    })
      .then(finish)
      .catch(fail)
  }
  function start() {
    if (serverAllowed) runServer()
    else runBrowser()
  }

  return (
    <section className="content-panel" aria-label="선발 안정성">
      <div className="shi-config__head">
        <SectionHeader
          title="선발 안정성"
          description={serverAllowed
            ? '시군 단위 군집 부트스트랩(1,000회 재표집)에서 같은 지표가 다시 선발되는 비율입니다.'
            : '포장(행) 단위 부트스트랩(1,000회 재표집)에서 같은 지표가 다시 선발되는 비율입니다.'}
        />
        <button type="button" className="button button--secondary" onClick={start}
          disabled={state.status === 'running' || state.status === 'idle'}>
          {state.status === 'running' || state.status === 'idle'
            ? (serverAllowed || state.status === 'idle' ? '계산 중…' : `계산 중… ${Math.round((state.done / state.total) * 100)}%`)
            : '다시 계산'}
        </button>
      </div>
      {state.status === 'error' && <p className="shi-empty">{state.message}</p>}
      {state.status === 'done' && (
        <>
          <dl className="observed-metric-grid observed-metric-grid--four" aria-label="안정성 요약">
            <div><dt>겹침(Jaccard) 중앙값</dt><dd>{state.data.jaccardMedian.toFixed(2)}</dd></div>
            <div><dt>하위 5%</dt><dd>{state.data.jaccardP05.toFixed(2)}</dd></div>
            <div><dt>재표집 단위</dt><dd>{state.data.clusterCount}</dd></div>
            <div><dt>성공 반복</dt><dd>{state.data.completed}</dd></div>
          </dl>
          <p className="shi-grades__caption">
            겹침(Jaccard)은 두 선발 결과를 합친 지표 가운데 공통인 비율입니다. 1이면 매번 같은 지표가 뽑히고, 0.5면 합친 지표의 절반이 공통입니다(지표 수가 같을 때 3개 중 1개가 바뀜).
            {serverAllowed ? ` 가장 큰 시군 하나에 ${state.data.largestCluster}개 포장이 몰려 있습니다.` : null}
          </p>
          <ul className="stability-list">
            {indicators
              .map((ind, i) => ({ ind, freq: state.data.selectionFrequency[i] ?? 0, low: state.data.selectionCiLow[i] ?? 0, high: state.data.selectionCiHigh[i] ?? 0 }))
              .filter((row) => row.freq > 0)
              .sort((a, b) => b.freq - a.freq)
              .map((row) => (
                <li key={row.ind.key}>
                  <span className="stability-list__name">{row.ind.displayName}</span>
                  <span className="stability-list__bar" aria-hidden="true">
                    <span style={{ width: `${Math.round(row.freq * 100)}%` }} />
                  </span>
                  <span className="stability-list__value">
                    {Math.round(row.freq * 100)}%
                    <small>{Math.round(row.low * 100)}–{Math.round(row.high * 100)}</small>
                  </span>
                </li>
              ))}
          </ul>
          {state.data.completed < state.data.iterations && <p className="shi-empty" role="status">완료 반복 {state.data.completed}/{state.data.iterations}</p>}
          {state.data.warnings.map((w) => <p key={w} className="shi-empty">{w}</p>)}
        </>
      )}
    </section>
  )
}

function PcaView({ indicators, clusterIndex, inputKey, storageKey, appliedProvenance, inputMode, preprocessing, artifactSha256, sourceSha256, serverStabilityAllowed }: {
  indicators: DistIndicator[]
  clusterIndex: number[]
  inputKey: string
  storageKey: string
  appliedProvenance: MdsSelectionProvenance | null
  inputMode: MdsInputMode
  preprocessing: MdsSelectionProvenance['preprocessing']
  artifactSha256: string
  sourceSha256: string
  serverStabilityAllowed: boolean
}) {
  const columns = useMemo(() => indicators.map((d) => d.values), [indicators])
  const rows = columns[0]?.length ?? 0
  const defaultPca = useMemo(() => runPca(columns, DEFAULT_PCA_OPTIONS), [columns])
  const [opts, setOpts] = useState<PcaOptions>(() => loadScreenPcaOptions(storageKey, columns.length, defaultPca.retained, appliedProvenance))
  useEffect(() => savePcaOptions(storageKey, opts), [opts, storageKey])
  // 병렬분석 1,000회 모의는 화면 밖 스레드에서 구한다(같은 크기면 캐시).
  const thresholds = useParallelThresholds(rows, columns.length)
  const waitingForParallel = opts.retention === 'parallel' && !thresholds
  const pca = useMemo(
    () => (waitingForParallel ? null : runPca(columns, opts, thresholds ? { parallelThresholds: thresholds } : {})),
    [columns, opts, thresholds, waitingForParallel],
  )
  const kaiserPca = useMemo(() => runPca(columns, { ...opts, retention: 'kaiser' }), [columns, opts])
  const parallelCount = useMemo(() => {
    if (!thresholds) return null
    let count = 0
    while (count < kaiserPca.eigenvalues.length && kaiserPca.eigenvalues[count] > thresholds[count]) count += 1
    return count
  }, [kaiserPca.eigenvalues, thresholds])
  const selectedIndices = useMemo(() => pca?.selected.map((selected) => selected.index) ?? [], [pca])
  // 선발 안정성(재선발 비율) — 지금 설정으로 계산한 것만 대표지표 칩에 붙인다.
  const stabilityKey = `${inputKey}-${JSON.stringify(opts)}`
  const [stability, setStability] = useState<{ key: string; frequency?: number[]; failed?: boolean } | null>(null)
  const stabilityShown = stability?.key === stabilityKey ? stability.frequency : null
  const stabilityFailed = stability?.key === stabilityKey && stability.failed
  const set = (patch: Partial<PcaOptions>) => setOpts((current) => ({ ...current, ...patch }))
  const setRetention = (retention: RetentionRule) => setOpts((current) => ({
    ...current,
    retention,
    manualComponents: Math.min(columns.length, Math.max(1, current.manualComponents)),
  }))
  const reset = () => setOpts({ ...SCREEN_DEFAULT_PCA_OPTIONS, manualComponents: defaultPca.retained })
  const kaiserCumulative = (kaiserPca.cumulative[kaiserPca.retained - 1] ?? 0) * 100
  const settingsHeader = (
    <SectionHeader
      title="PCA 설정"
      action={(
        <button type="button" className="button button--quiet" onClick={reset}>
          <RotateCcw size={16} aria-hidden="true" /> 기본값
        </button>
      )}
    />
  )
  const retentionSeg = <Seg label="주성분 수 결정" value={opts.retention} options={RETENTION_OPTS} hints={RETENTION_DESCRIPTION} onChange={setRetention} />
  if (!pca) {
    return (
      <section className="content-panel" aria-label="PCA 옵션">
        {settingsHeader}
        <PcaSettingsDisclosure opts={opts}>
          <PcaOptionControls opts={opts} set={set} />
          <div className="mds-retention-controls">{retentionSeg}</div>
        </PcaSettingsDisclosure>
        <p className="mds-note" role="status">병렬분석 기준을 계산하는 중입니다…</p>
      </section>
    )
  }
  const compCount = pca.retained
  const axis = (k: number) => componentLabel(pca.rotation, k)
  const cumulative = (pca.cumulative[pca.retained - 1] ?? 0) * 100
  const methodLabel = pcaMethodLabel(opts, pca.retained)
  const picks = pca.selected.map((selected) => ({
    key: indicators[selected.index].key,
    name: indicators[selected.index].displayName,
  }))
  const weightSources = selectedPcaWeightSources(pca)
  const weightOverrides: MdsWeightOverrides = {
    commonality: pca.selected.map((selected, index) => ({
      key: indicators[selected.index].key,
      value: weightSources.commonality[index],
    })),
    variance_ratio: pca.selected.map((selected, index) => ({
      key: indicators[selected.index].key,
      value: weightSources.varianceRatio[index],
    })),
  }
  const provenance: MdsSelectionProvenance = {
    schemaVersion: 'mds-selection-provenance-v1',
    methodKey: 'pca',
    artifactSha256,
    sourceSha256,
    inputMode,
    preprocessing,
    pca: pcaProvenance(opts, pca, indicators.map((indicator) => indicator.key)),
  }
  const showNorm = opts.selection === 'norm'

  return (
    <>
      <section className="content-panel" aria-label="PCA 옵션">
        {settingsHeader}
        <PcaSettingsDisclosure opts={opts}>
          <PcaOptionControls opts={opts} set={set} />
          <div className="mds-retention-controls">
            {retentionSeg}
            {opts.retention === 'manual' && (
              <ComponentCountControl value={opts.manualComponents} max={columns.length}
                onChange={(manualComponents) => set({ manualComponents })} />
            )}
            {opts.retention === 'cumulative' && (
              <Slider label="누적 설명분산 목표" value={opts.cumulativeTarget} min={0.5} max={0.95} step={0.05}
                display={`${Math.round(opts.cumulativeTarget * 100)}%`} onChange={(cumulativeTarget) => set({ cumulativeTarget })} />
            )}
          </div>
        </PcaSettingsDisclosure>
        <div className="mds-retention-controls">
          <dl className="mds-retention-summary" aria-label="주성분 수 요약">
            <div><dt>Kaiser 자동</dt><dd>{kaiserPca.retained}개 · {kaiserCumulative.toFixed(1)}%</dd></div>
            <div><dt>병렬분석 95%</dt><dd>{parallelCount === null ? '계산 중…' : `${parallelCount}개`}</dd></div>
            <div><dt>현재 설정</dt><dd>{pca.retained}개 · {cumulative.toFixed(1)}%</dd></div>
            <div><dt>대표지표</dt><dd>{pca.selected.length}개</dd></div>
          </dl>
          {pca.weakStructure ? (
            <p className="mds-warning" role="status">
              <StatusBadge tone="amber">약한 구조</StatusBadge>
              기준을 넘는 성분이 없어 PC1만 표시합니다.
            </p>
          ) : null}
        </div>
      </section>

      <section className="content-panel" aria-label="선발 대표지표">
        <SectionHeader title={`선발 대표지표 · ${pca.selected.length}개`} />
        <div className="mds-selected">
          {pca.selected.map((s) => (
            <div className="mds-chip" key={indicators[s.index].key}>
              <span className="mds-chip__pc">{axis(s.component)}</span>
              <strong>{indicators[s.index].displayName}</strong>
              <span className="mds-chip__load" title={`이 ${pca.rotation === 'varimax' ? '회전축' : '성분'}에 대한 적재량 절댓값`}>적재 {Math.abs(s.loading).toFixed(2)}</span>
              {showNorm ? <span className="mds-chip__load" title="Norm 값(유지 성분 적재량 벡터 길이)">Norm {pca.norms[s.index].toFixed(2)}</span> : null}
              {stabilityShown ? (() => {
                const pct = Math.round((stabilityShown[s.index] ?? 0) * 100)
                return <span className={`mds-chip__stab${pct < 60 ? ' mds-chip__stab--low' : ''}`} title="재표집 1,000회에서 이 지표가 다시 뽑힌 비율(선발 안정성)">안정성 {pct}%</span>
              })() : stabilityFailed ? <span className="mds-chip__load">안정성 계산 실패 · 다시 계산</span> : clusterIndex.length === columns[0]?.length ? <span className="mds-chip__load">안정성 계산 중…</span> : null}
            </div>
          ))}
        </div>
        <SelectionCheck indicators={indicators} columns={columns} corrMethod={opts.corr} selectedIndices={selectedIndices} />
        <PcaAdequacyWarning columns={columns} corrMethod={opts.corr} />
        <ApplyToShi method={methodLabel} picks={picks} provenance={provenance} weightOverrides={weightOverrides} />
      </section>

      {/* 병렬분석 임계값은 규칙이 병렬분석일 때만 결과에 영향을 주고 그때는 즉시 계산된다 — 늦게 도착하는
          참고용 임계값으로 패널이 다시 만들어져 계산 결과가 사라지지 않게 key에 넣지 않는다. */}
      <StabilityPanel key={`${inputKey}-${JSON.stringify(opts)}`}
        indicators={indicators} columns={columns} clusterIndex={clusterIndex} opts={opts}
        parallelThresholds={opts.retention === 'parallel' ? thresholds : null} serverAllowed={serverStabilityAllowed}
        onDone={(data) => setStability({ key: stabilityKey, frequency: data.selectionFrequency })}
        onError={() => setStability({ key: stabilityKey, failed: true })} />

      <AdequacyPanel indicators={indicators} columns={columns} corrMethod={opts.corr} />

      <section className="content-panel" aria-label="PCA 성분">
        <SectionHeader title={`주성분 · 유지 ${pca.retained}개`}
          description={`${pca.retentionReason}${pca.rotation === 'varimax' ? ' · Varimax 회전' : ''}`} />
        <Scree eigenvalues={pca.eigenvalues} retained={pca.retained} thresholds={thresholds} />
        <div className="fw-matrix-scroll" role="region" aria-label="주성분 분산표 가로 스크롤" tabIndex={0}>
          <table className="fw-matrix mds-variance">
            <thead>
              <tr><th>성분</th>{Array.from({ length: compCount }, (_, k) => <th key={k}>PC{k + 1}</th>)}</tr>
            </thead>
            <tbody>
              <tr><th scope="row">고유값</th>{Array.from({ length: compCount }, (_, k) => <td key={k}>{pca.eigenvalues[k].toFixed(2)}</td>)}</tr>
              {thresholds ? (
                <tr><th scope="row">병렬분석 95%</th>{Array.from({ length: compCount }, (_, k) => <td key={k}>{thresholds[k].toFixed(2)}</td>)}</tr>
              ) : null}
              <tr><th scope="row">설명분산</th>{Array.from({ length: compCount }, (_, k) => <td key={k}>{(pca.varianceRatio[k] * 100).toFixed(1)}%</td>)}</tr>
              <tr><th scope="row">누적</th>{Array.from({ length: compCount }, (_, k) => <td key={k}>{(pca.cumulative[k] * 100).toFixed(1)}%</td>)}</tr>
              {pca.rotation === 'varimax' ? (
                <tr><th scope="row">회전 후 설명분산</th>{Array.from({ length: compCount }, (_, k) => <td key={k}>RC{k + 1} {(pca.componentVarianceRatio[k] * 100).toFixed(1)}%</td>)}</tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      <section className="content-panel" aria-label="성분 적재량">
        <SectionHeader title={pca.rotation === 'varimax' ? '지표별 회전 적재량(Varimax)' : '지표별 성분 적재량'}
          action={(
            <button type="button" className="fw-export__btn"
              onClick={() => downloadCsv(`PCA-적재량-${todayStamp()}.csv`, pcaLoadingsCsv(indicators.map((indicator) => indicator.displayName), pca))}>
              <Download size={16} aria-hidden="true" /> 적재량 CSV
            </button>
          )} />
        <div className="fw-matrix-scroll" role="region" aria-label="성분 적재량표 가로 스크롤" tabIndex={0}>
          <table className="fw-matrix mds-loadings">
            <thead>
              <tr>
                <th>지표</th>
                {Array.from({ length: compCount }, (_, k) => <th key={k}>{axis(k)}</th>)}
                <th title="유지 성분 적재량 제곱합(회전과 무관)">공통성</th>
                {showNorm ? <th title="√공통성 — Norm 값">Norm</th> : null}
              </tr>
            </thead>
            <tbody>
              {indicators.map((ind, j) => (
                <tr key={ind.key}>
                  <th scope="row">{ind.displayName}</th>
                  {Array.from({ length: compCount }, (_, k) => {
                    const load = pca.componentLoadings[j][k]
                    const isRep = pca.selected.some((s) => s.component === k && s.index === j)
                    return (
                      <td key={k} className={isRep ? 'mds-load--rep' : ''}
                        style={{ background: `rgba(49,130,246,${(Math.min(1, Math.abs(load)) * 0.5).toFixed(3)})` }}>
                        {load.toFixed(2)}
                      </td>
                    )
                  })}
                  <td>{(pca.norms[j] ** 2).toFixed(2)}</td>
                  {showNorm ? <td>{pca.norms[j].toFixed(2)}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  )
}

function CorrNetView({ indicators, storageKey, appliedProvenance, inputMode, preprocessing, artifactSha256, sourceSha256 }: {
  indicators: DistIndicator[]
  storageKey: string
  appliedProvenance: MdsSelectionProvenance | null
  inputMode: MdsInputMode
  preprocessing: MdsSelectionProvenance['preprocessing']
  artifactSha256: string
  sourceSha256: string
}) {
  const columns = useMemo(() => indicators.map((d) => d.values), [indicators])
  const [opts, setOpts] = useState<CorrNetOptions>(() => loadScreenCorrNetOptions(storageKey, appliedProvenance))
  useEffect(() => saveCorrNetOptions(storageKey, opts), [opts, storageKey])
  const { threshold, corr } = opts
  const net = useMemo(() => correlationNetworkSelection(columns, threshold, corr), [columns, threshold, corr])
  const barelyReduced = indicators.length >= 5 && net.selected.length >= 0.8 * indicators.length

  return (
    <>
      <section className="content-panel" aria-label="네트워크 옵션">
        <SectionHeader title="네트워크 설정" />
        <p className="mds-note">|r| ≥ 임계·p &lt; {EDGE_ALPHA}로 연결된 묶음마다 같은 묶음의 다른 지표와의 평균 |r|이 가장 큰 지표 하나를 남기고, 어느 지표와도 연결되지 않은 지표는 그대로 남깁니다.</p>
        <div className="opt-grid">
          <Seg label="상관 방식" value={corr} options={CORR_OPTS} onChange={(value) => setOpts((current) => ({ ...current, corr: value }))} />
          <Slider label="|r| 임계값" value={threshold} min={0.2} max={0.99} step={0.01}
            display={threshold.toFixed(2)} onChange={(value) => setOpts((current) => ({ ...current, threshold: value }))} />
        </div>
        <span className="mds-threshold__count">
          연결 {net.pairs.length}쌍 · 묶음 {net.clusters.length}개 · 선발 {net.selected.length}개
          {net.nonsignificant > 0 ? ` · 임계는 넘지만 p ≥ ${EDGE_ALPHA}라 뺀 쌍 ${net.nonsignificant}개` : ''}
        </span>
        {barelyReduced ? (
          <p className="mds-warning" role="status">
            <StatusBadge tone="amber">거의 줄지 않음</StatusBadge>
            지표 {indicators.length}개 중 {net.selected.length}개가 남습니다.
          </p>
        ) : null}
      </section>

      <section className="content-panel" aria-label="선발 대표지표">
        <SectionHeader title={`상관 네트워크 대표지표 · ${net.selected.length}개`} />
        <div className="mds-selected">
          {net.selected.map((index) => {
            const cluster = net.clusters.find((entry) => entry.representative === index)
            return (
              <div className="mds-chip" key={indicators[index].key}>
                <span className="mds-chip__pc">{cluster ? `묶음 ${cluster.members.length}개 대표` : '단독'}</span>
                <strong>{indicators[index].displayName}</strong>
              </div>
            )
          })}
        </div>
        <SelectionCheck indicators={indicators} columns={columns} corrMethod={corr} selectedIndices={net.selected} />
        <ApplyToShi method={corrNetMethodLabel(opts)} picks={net.selected.map((index) => ({ key: indicators[index].key, name: indicators[index].displayName }))}
          provenance={{
            schemaVersion: 'mds-selection-provenance-v1', methodKey: 'corrnet', artifactSha256, sourceSha256, inputMode, preprocessing,
            correlation: { corr, threshold, alpha: EDGE_ALPHA },
          }} />
      </section>

      {net.clusters.length > 0 && (
        <section className="content-panel" aria-label="중복 군집">
          <SectionHeader title="중복 군집 · 대표" />
          {net.clusters.map((c, ci) => (
            <div className="mds-cluster" key={ci}>
              {c.members.map((m) => (
                <span key={m} className={`mds-cluster__item ${m === c.representative ? 'mds-cluster__item--rep' : ''}`}>
                  {indicators[m].displayName}{m === c.representative ? ' · 대표' : ''}
                </span>
              ))}
            </div>
          ))}
        </section>
      )}

      <section className="content-panel" aria-label="상관 쌍">
        <SectionHeader title="상관 지표 쌍" />
        {net.pairs.length === 0 ? (
          <p className="mds-note">임계값 이상으로 상관된 지표 쌍이 없습니다.</p>
        ) : (
          <ul className="mds-pairs">
            {net.pairs.map((pair) => {
              const strong = Math.abs(pair.r) >= 0.9
              return (
                <li key={`${pair.i}-${pair.j}`} className={strong ? 'mds-pairs--strong' : ''}>
                  <span className="mds-pairs__names">{indicators[pair.i].displayName} <span aria-hidden="true">/</span> {indicators[pair.j].displayName}</span>
                  <span className="mds-pairs__r mono">r = {pair.r.toFixed(3)}</span>
                  {strong && <StatusBadge tone="amber">중복 후보</StatusBadge>}
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </>
  )
}

function RmdsView({ indicators, storageKey, appliedProvenance, inputMode, preprocessing, artifactSha256, sourceSha256 }: {
  indicators: DistIndicator[]
  storageKey: string
  appliedProvenance: MdsSelectionProvenance | null
  inputMode: MdsInputMode
  preprocessing: MdsSelectionProvenance['preprocessing']
  artifactSha256: string
  sourceSha256: string
}) {
  const columns = useMemo(() => indicators.map((d) => d.values), [indicators])
  const domains = useMemo(() => indicators.map((d) => d.domain), [indicators])
  const [opts, setOpts] = useState<PcaOptions>(() => loadScreenRmdsOptions(storageKey, appliedProvenance, DEFAULT_PCA_OPTIONS))
  useEffect(() => saveRmdsOptions(storageKey, opts), [opts, storageKey])
  const rmds = useMemo(() => runRmds(columns, domains, opts), [columns, domains, opts])
  const set = (patch: Partial<PcaOptions>) => setOpts((o) => ({ ...o, ...patch }))
  return (
    <>
      <section className="content-panel" aria-label="RMDS 옵션">
        <SectionHeader title="영역층화 PCA 설정" />
        <p className="mds-note">물리·화학·생물 영역별로 PCA를 따로 수행해 각 영역에서 대표지표를 선발합니다. 아래 설정은 모든 영역에 동일하게 적용됩니다.</p>
        <PcaOptionControls opts={opts} set={set} />
      </section>

      {rmds.domains.map((dom) => (
        <section className="content-panel" key={dom.domain} aria-label={`${domainLabel(dom.domain)} 영역`}>
          <SectionHeader title={`${domainLabel(dom.domain)} · 지표 ${dom.indices.length}개`} />
          {dom.pca ? (
            <>
              <p className="mds-note">성분 수: {dom.pca.retentionReason} · 대표 {dom.selected.length}개</p>
              <div className="mds-selected">
                {dom.selected.map((s) => (
                  <div className="mds-chip" key={indicators[s.index].key}>
                    <span className="mds-chip__pc">PC{s.component + 1}</span>
                    <strong>{indicators[s.index].displayName}</strong>
                    <span className="mds-chip__load" title="이 성분에 대한 적재량 절댓값">적재 {Math.abs(s.loading).toFixed(2)}</span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p className="mds-note">지표가 1개뿐이라 그대로 대표로 사용합니다: {dom.selected.map((s) => indicators[s.index].displayName).join(', ')}</p>
          )}
        </section>
      ))}

      <section className="content-panel" aria-label="선발 대표지표">
        <SectionHeader title={`영역층화 대표지표 · ${rmds.selected.length}개`} />
        <p className="mds-note">세 영역에서 선발한 대표지표를 합친 최소자료군(MDS)입니다.</p>
        <div className="mds-selected">
          {rmds.selected.map((s) => (
            <div className="mds-chip" key={indicators[s.index].key}>
              <span className="mds-chip__pc">{domainLabel(indicators[s.index].domain)}</span>
              <strong>{indicators[s.index].displayName}</strong>
            </div>
          ))}
        </div>
        <ApplyToShi method="영역층화(RMDS)" picks={rmds.selected.map((s) => ({ key: indicators[s.index].key, name: indicators[s.index].displayName }))}
          provenance={{ schemaVersion: 'mds-selection-provenance-v1', methodKey: 'rmds', artifactSha256, sourceSha256, inputMode, preprocessing, rmds: toConsensusPcaOptions(opts) }} />
      </section>
    </>
  )
}

function NaView({ indicators, storageKey, appliedProvenance, inputMode, preprocessing, artifactSha256, sourceSha256 }: {
  indicators: DistIndicator[]
  storageKey: string
  appliedProvenance: MdsSelectionProvenance | null
  inputMode: MdsInputMode
  preprocessing: MdsSelectionProvenance['preprocessing']
  artifactSha256: string
  sourceSha256: string
}) {
  const columns = useMemo(() => indicators.map((d) => d.values), [indicators])
  const [naOpts, setNaOpts] = useState<NaOptions>(() => loadScreenNaOptions(storageKey, appliedProvenance))
  useEffect(() => saveNaOptions(storageKey, naOpts), [naOpts, storageKey])
  const { threshold, corr, centrality: centralityKind } = naOpts
  const setThreshold = (value: number) => setNaOpts((current) => ({ ...current, threshold: value }))
  const setCorr = (value: CorrMethod) => setNaOpts((current) => ({ ...current, corr: value }))
  const setCentralityKind = (value: CentralityKind) => setNaOpts((current) => ({ ...current, centrality: value }))
  const na = useMemo(() => runNetworkMds(columns, threshold, corr, centralityKind), [columns, threshold, corr, centralityKind])
  const medianAbsR = useMemo(() => {
    const values = na.corr.flatMap((row, i) => row.filter((_, j) => j > i).map(Math.abs)).sort((a, b) => a - b)
    return values.length ? values[Math.floor(values.length / 2)] : 0
  }, [na.corr])
  const barelyReduced = indicators.length >= 5 && na.selected.length >= 0.8 * indicators.length
  const ranked = useMemo(
    () => indicators.map((ind, i) => ({ ind, i, c: na.centrality[i] })).sort((a, b) => b.c - a.c),
    [indicators, na],
  )
  const selectedIndices = useMemo(() => na.selected.map((s) => s.index), [na.selected])
  const centralityName = CENTRALITY_LABEL[centralityKind]

  return (
    <>
      <section className="content-panel" aria-label="NA 옵션">
        <SectionHeader title="네트워크 중심성 설정" />
        <p className="mds-note">|r| ≥ 임계·p &lt; {EDGE_ALPHA} 간선의 모듈마다 중심성이 가장 큰 지표를 대표로 고르고, 간선이 없는 지표는 그대로 남깁니다.</p>
        <div className="opt-grid">
          <Seg label="상관 방식" value={corr} options={CORR_OPTS} onChange={setCorr} />
          <Seg label="중심성" value={centralityKind} options={CENTRALITY_OPTS} onChange={setCentralityKind} />
          <Slider label="|r| 임계값" value={threshold} min={0.2} max={0.99} step={0.01}
            display={threshold.toFixed(2)} onChange={setThreshold} />
        </div>
        <span className="mds-threshold__count">
          간선 {na.pairs.length}개 · 모듈 {na.clusters.length}개 · 모듈성 Q {na.modularity.toFixed(2)} · 선발 {na.selected.length}개
          {na.nonsignificant > 0 ? ` · 유의하지 않아 뺀 쌍 ${na.nonsignificant}개` : ''}
        </span>
        {barelyReduced ? (
          <p className="mds-warning" role="status">
            <StatusBadge tone="amber">거의 줄지 않음</StatusBadge>
            지표 {indicators.length}개 중 {na.selected.length}개가 남습니다(지표 간 |r| 중앙값 {medianAbsR.toFixed(2)}).
          </p>
        ) : null}
      </section>

      <section className="content-panel" aria-label="선발 대표지표">
        <SectionHeader title={`중심성 기반 대표지표 · ${na.selected.length}개`} />
        <div className="mds-selected">
          {na.selected.map((s) => (
            <div className="mds-chip" key={indicators[s.index].key}>
              <span className="mds-chip__pc">{na.degree[s.index] === 0 ? '단독(간선 없음)' : `중심성 ${s.centrality.toFixed(2)}`}</span>
              <strong>{indicators[s.index].displayName}</strong>
            </div>
          ))}
        </div>
        <SelectionCheck indicators={indicators} columns={columns} corrMethod={corr} selectedIndices={selectedIndices} />
        <ApplyToShi method={naMethodLabel(naOpts)} picks={na.selected.map((s) => ({ key: indicators[s.index].key, name: indicators[s.index].displayName }))}
          provenance={{
            schemaVersion: 'mds-selection-provenance-v1', methodKey: 'na', artifactSha256, sourceSha256, inputMode, preprocessing,
            network: { corr, threshold, centrality: centralityKind, alpha: EDGE_ALPHA },
          }} />
      </section>

      {na.clusters.length > 0 && (
        <section className="content-panel" aria-label="상관 군집(모듈)">
          <SectionHeader title="지표 모듈 · 중심 대표" />
          {na.clusters.map((c, ci) => (
            <div className="mds-cluster" key={ci}>
              {[...c.members].sort((a, b) => na.centrality[b] - na.centrality[a]).map((m) => (
                <span key={m} className={`mds-cluster__item ${m === c.representative ? 'mds-cluster__item--rep' : ''}`}>
                  {indicators[m].displayName} · {na.centrality[m].toFixed(2)}{m === c.representative ? ' · 대표' : ''}
                </span>
              ))}
            </div>
          ))}
        </section>
      )}

      <section className="content-panel" aria-label="중심성 순위">
        <SectionHeader title={`지표별 ${centralityName}`}
          description="간선(|r| ≥ 임계·p < 0.05)으로 이은 연결망에서 구합니다. 고유벡터 중심성은 이어진 묶음마다 최댓값 1로 맞추고, 간선이 없는 지표는 0입니다." />
        <ul className="mds-centrality">
          {ranked.map(({ ind, c }) => (
            <li key={ind.key}>
              <span className="mds-centrality__name">{ind.displayName}</span>
              <span className="mds-centrality__bar" aria-hidden="true"><span style={{ width: `${(c * 100).toFixed(1)}%` }} /></span>
              <span className="mds-centrality__val mono" aria-label={`중심성 ${c.toFixed(3)}`}>{c.toFixed(3)}</span>
            </li>
          ))}
        </ul>
      </section>
    </>
  )
}

/**
 * 방법 비교(합의) — 같은 입력에 PCA-MDS(지금 2단계 PCA 설정)·영역층화·네트워크 중심성을 함께 돌려
 * 지표×방법 격자로 보이고, 정한 수 이상의 방법이 고른 지표를 합의 대표지표로 넘긴다.
 */
function ConsensusView({ indicators, mdsKeys, pcaStorageKey, naStorageKey, rmdsStorageKey, corrNetStorageKey, minStorageKey, appliedProvenance, inputMode, preprocessing, artifactSha256, sourceSha256 }: {
  indicators: DistIndicator[]
  mdsKeys: ReadonlySet<string>
  pcaStorageKey: string
  naStorageKey: string
  rmdsStorageKey: string
  corrNetStorageKey: string
  minStorageKey: string
  appliedProvenance: MdsSelectionProvenance | null
  inputMode: MdsInputMode
  preprocessing: MdsSelectionProvenance['preprocessing']
  artifactSha256: string
  sourceSha256: string
}) {
  // 모든 방법을 같은 입력(대표지표 후보 — 사전 제외 지표 뺀 것)에 돌린다.
  const mdsIndicators = useMemo(() => indicators.filter((indicator) => mdsKeys.has(indicator.key)), [indicators, mdsKeys])
  const mdsColumns = useMemo(() => mdsIndicators.map((d) => d.values), [mdsIndicators])
  const pcaOpts = useMemo(() => {
    if (mdsColumns.length === 0) return DEFAULT_PCA_OPTIONS
    // 저장된 직접 지정 성분 수가 지금 자료에 맞지 않으면 Kaiser 성분 수로 돌린다(PCA 탭과 같은 규칙).
    const kaiser = runPca(mdsColumns, DEFAULT_PCA_OPTIONS).retained
    return loadScreenPcaOptions(pcaStorageKey, mdsColumns.length, kaiser, appliedProvenance)
  }, [pcaStorageKey, mdsColumns, appliedProvenance])
  const naOpts = useMemo(() => loadScreenNaOptions(naStorageKey, appliedProvenance), [naStorageKey, appliedProvenance])
  const rmdsOpts = useMemo(() => loadScreenRmdsOptions(rmdsStorageKey, appliedProvenance, DEFAULT_PCA_OPTIONS), [rmdsStorageKey, appliedProvenance])
  const corrNetOpts = useMemo(() => loadScreenCorrNetOptions(corrNetStorageKey, appliedProvenance), [corrNetStorageKey, appliedProvenance])
  const [minMethods, setMinMethodsState] = useState(() => loadConsensusMin(minStorageKey, appliedProvenance))
  const setMinMethods = (value: number) => {
    setMinMethodsState(value)
    saveConsensusMin(minStorageKey, value)
  }
  const thresholds = useParallelThresholds(mdsColumns[0]?.length ?? 0, mdsColumns.length)
  const waitingForParallel = pcaOpts.retention === 'parallel' && !thresholds
  const methods = useMemo(() => {
    if (mdsColumns.length === 0 || waitingForParallel) return []
    return consensusMethods(mdsIndicators, { pca: pcaOpts, rmds: rmdsOpts, corrnet: corrNetOpts, na: naOpts }, thresholds)
  }, [mdsColumns, mdsIndicators, pcaOpts, rmdsOpts, corrNetOpts, naOpts, thresholds, waitingForParallel])
  const allColumns = mdsColumns
  const eoMdsKeys = useMemo(() => new Set(presetCoverage(EO_MDS, mdsIndicators.map((d) => d.key)).present), [mdsIndicators])
  const effectiveMin = Math.min(minMethods, methods.length)
  const consensus = useMemo(() => consensusSelection(mdsIndicators.map((d) => d.key), methods, effectiveMin), [mdsIndicators, methods, effectiveMin])
  const byKey = new Map(mdsIndicators.map((d, i) => [d.key, i]))
  const picks = consensus.selected.map((key) => ({ key, name: mdsIndicators[byKey.get(key)!].displayName }))
  const selectedIndices = consensus.selected.map((key) => byKey.get(key)!)
  const minOptions = Array.from({ length: methods.length }, (_, i) => ({ key: String(i + 1), label: `${i + 1}개 이상` }))

  // 병렬분석 기준을 구하는 동안에는 방법이 비어 있어 합의 기준 0이 되고 모든 지표가 '합의'로 잡힌다 — 결과를 그리지 않는다.
  if (waitingForParallel) {
    return (
      <section className="content-panel" aria-label="방법 비교 설정">
        <SectionHeader title="방법 비교" />
        <p className="mds-note" role="status">병렬분석 기준을 계산하는 중입니다…</p>
      </section>
    )
  }

  return (
    <>
      <section className="content-panel" aria-label="방법 비교 설정">
        <SectionHeader title="방법 비교" />
        <Seg label="합의 기준" value={String(effectiveMin)} options={minOptions} onChange={(value) => setMinMethods(Number(value))} />
      </section>

      <section className="content-panel" aria-label="선발 대표지표">
        <SectionHeader title={`합의 대표지표 · ${consensus.selected.length}개`} />
        {methods.length < 2 ? (
          <p className="mds-note">비교할 대표지표 후보가 없습니다.</p>
        ) : consensus.selected.length === 0 ? (
          <p className="mds-note">기준을 만족하는 지표가 없습니다. 합의 기준을 낮춰 보세요.</p>
        ) : (
          <>
            <div className="mds-selected">
              {consensus.selected.map((key) => {
                const row = consensus.rows.find((r) => r.key === key)!
                return (
                  <div className="mds-chip" key={key}>
                    <span className="mds-chip__pc">{row.count}/{methods.length}</span>
                    <strong>{mdsIndicators[byKey.get(key)!].displayName}</strong>
                  </div>
                )
              })}
            </div>
            <SelectionCheck indicators={mdsIndicators} columns={allColumns} corrMethod="pearson" selectedIndices={selectedIndices} />
            <ApplyToShi method={`방법 비교 · ${effectiveMin}/${methods.length} 이상`} picks={picks}
              provenance={{
                schemaVersion: 'mds-selection-provenance-v1', methodKey: 'consensus', artifactSha256, sourceSha256, inputMode, preprocessing,
                consensus: {
                  minMethods: effectiveMin,
                  methods: methods.map((m) => m.label),
                  pcaOptions: {
                    corr: pcaOpts.corr,
                    retention: pcaOpts.retention,
                    manualComponents: pcaOpts.manualComponents,
                    selection: pcaOpts.selection,
                    loadingThreshold: pcaOpts.loadingThreshold,
                    redundancyR: pcaOpts.redundancyR,
                    ...(pcaOpts.retention === 'cumulative' ? { cumulativeTarget: pcaOpts.cumulativeTarget } : {}),
                    rotation: pcaOpts.rotation,
                  },
                  network: { corr: naOpts.corr, threshold: naOpts.threshold, centrality: naOpts.centrality, alpha: EDGE_ALPHA },
                  rmdsOptions: toConsensusPcaOptions(rmdsOpts),
                  correlation: { corr: corrNetOpts.corr, threshold: corrNetOpts.threshold, alpha: EDGE_ALPHA },
                },
              }} />
          </>
        )}
      </section>

      <section className="content-panel" aria-label="방법별 선발 격자">
        <SectionHeader title="지표 × 방법" />
        <div className="fw-matrix-scroll" role="region" aria-label="방법별 선발 격자 가로 스크롤" tabIndex={0}>
          <table className="fw-matrix mds-consensus">
            <thead>
              <tr><th>지표</th>{methods.map((m) => <th key={m.label}>{m.label}</th>)}<th>합</th><th className="mds-consensus__ref">EO-MDS(참고)</th></tr>
            </thead>
            <tbody>
              {[...consensus.rows].sort((a, b) => b.count - a.count || (byKey.get(a.key)! - byKey.get(b.key)!)).map((row) => (
                <tr key={row.key} className={row.count >= effectiveMin ? 'mds-consensus--on' : ''}>
                  <th scope="row">{mdsIndicators[byKey.get(row.key)!].displayName}</th>
                  {row.picks.map((pick, i) => <td key={methods[i].label}>{pick ? <span aria-label="선발">●</span> : <span aria-label="선발 안 됨" className="mds-consensus__off">·</span>}</td>)}
                  <td>{row.count}</td>
                  <td className="mds-consensus__ref">{eoMdsKeys.has(row.key) ? <span aria-label="EO-MDS 지표">●</span> : <span aria-label="EO-MDS 지표 아님" className="mds-consensus__off">·</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="fw-matrix-scroll" role="region" aria-label="방법 간 겹침 가로 스크롤" tabIndex={0}>
          <table className="fw-matrix mds-consensus">
            <caption>방법 간 겹침(Jaccard)</caption>
            <thead><tr><th scope="col">방법 1</th><th scope="col">방법 2</th><th scope="col">겹침</th></tr></thead>
            <tbody>
              {methods.flatMap((a, i) => methods.slice(i + 1).map((b, j) => (
                <tr key={`${a.label}-${b.label}`}><th scope="row">{a.label}</th><td>{b.label}</td><td>{consensus.jaccard[i][i + 1 + j].toFixed(2)}</td></tr>
              )))}
              {eoMdsKeys.size > 0 && methods.map((m) => (
                <tr key={`eo-${m.label}`}><th scope="row">{m.label}</th><td>EO-MDS(참고)</td><td>{jaccardOf(m.keys, eoMdsKeys).toFixed(2)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mds-note">EO-MDS 열은 참고용이며 합(몇 개 방법이 골랐는지)에는 넣지 않습니다.</p>
      </section>
    </>
  )
}

/** 전문가 선정 최소자료군(EO-MDS) — 정해 둔 세트를 그대로 적용한다(영역균형 가중 함께). */
function EoMdsView({ indicators, inputMode, preprocessing, artifactSha256, sourceSha256 }: {
  indicators: DistIndicator[]
  inputMode: MdsInputMode
  preprocessing: MdsSelectionProvenance['preprocessing']
  artifactSha256: string
  sourceSha256: string
}) {
  const keys = useMemo(() => indicators.map((indicator) => indicator.key), [indicators])
  const { present, missing } = presetCoverage(EO_MDS, keys)
  const byKey = new Map(indicators.map((indicator, i) => [indicator.key, i]))
  const picked = present.map((key) => byKey.get(key)!)
  const columns = useMemo(() => indicators.map((indicator) => indicator.values), [indicators])
  const domainOrder = ['physical', 'chemical', 'biological']
  return (
    <>
      <section className="content-panel" aria-label="EO-MDS 설명">
        <SectionHeader title={EO_MDS.fullName} />
        <p className="mds-note">
          {EO_MDS.description} 대표지표만 정합니다. 점수화·가중·통합은 3·4단계에서 자유롭게 고르세요.
        </p>
        <p className="mds-note">
          기준 자료(밭 814·논 799포장) 비교 시험에서 전체 21개 지표 SHI와의 일치(R²)가 밭 0.773·논 0.766으로,
          PCA-MDS·RMDS·NA와 문헌 세트(SMAF형·CASH형)보다 유의하게 높았습니다.
        </p>
        {missing.length > 0 ? (
          <p className="mds-note mds-note--warn">이 자료에 없는 지표 {missing.length}개({missing.map((key) => EO_MDS.labels[key] ?? key).join(', ')})는 빼고 {present.length}개로 적용합니다.</p>
        ) : null}
      </section>

      <section className="content-panel" aria-label="EO-MDS 지표">
        <SectionHeader title={`EO-MDS 지표 · ${present.length}개`} />
        {present.length === 0 ? (
          <p className="mds-note">이 자료에는 EO-MDS 지표가 없습니다. 직접 고르기나 다른 분석법을 쓰세요.</p>
        ) : (
          <>
            <div className="mds-selected">
              {[...picked].sort((a, b) => domainOrder.indexOf(indicators[a].domain) - domainOrder.indexOf(indicators[b].domain)).map((i) => (
                <div className="mds-chip" key={indicators[i].key}>
                  <span className="mds-chip__pc">{domainLabel(indicators[i].domain)}</span>
                  <strong>{indicators[i].displayName}</strong>
                </div>
              ))}
            </div>
            <SelectionCheck indicators={indicators} columns={columns} corrMethod="pearson" selectedIndices={picked} />
            <ApplyToShi method={presetMethodLabel(EO_MDS)}
              picks={picked.map((i) => ({ key: indicators[i].key, name: indicators[i].displayName }))}
              provenance={{ schemaVersion: 'mds-selection-provenance-v1', methodKey: 'eo_mds', artifactSha256, sourceSha256, inputMode, preprocessing }} />
          </>
        )}
      </section>
    </>
  )
}

function EoView({ indicators, storageKey, appliedProvenance, inputMode, preprocessing, artifactSha256, sourceSha256 }: {
  indicators: DistIndicator[]
  storageKey: string
  appliedProvenance: MdsSelectionProvenance | null
  inputMode: MdsInputMode
  preprocessing: MdsSelectionProvenance['preprocessing']
  artifactSha256: string
  sourceSha256: string
}) {
  // 끈 지표를 키로 저장한다(지표 순서·전처리가 바뀌어도 같은 지표).
  const [selected, setSelected] = useState<Set<number>>(() => {
    const excluded = new Set(loadScreenEoExcluded(storageKey, appliedProvenance))
    return new Set(indicators.map((_, i) => i).filter((i) => !excluded.has(indicators[i].key)))
  })
  // 지금 목록에 없는 지표(전처리 뒤 상수열 등)의 '끔'은 남겨 둔다.
  const [keptExcluded] = useState(() => {
    const present = new Set(indicators.map((indicator) => indicator.key))
    return loadScreenEoExcluded(storageKey, appliedProvenance).filter((key) => !present.has(key))
  })
  useEffect(() => {
    saveEoExcluded(storageKey, [...keptExcluded, ...indicators.filter((_, i) => !selected.has(i)).map((indicator) => indicator.key)])
  }, [indicators, keptExcluded, selected, storageKey])
  const domains = useMemo(() => {
    const order: string[] = []
    const groups = new Map<string, number[]>()
    indicators.forEach((ind, i) => {
      if (!groups.has(ind.domain)) {
        groups.set(ind.domain, [])
        order.push(ind.domain)
      }
      groups.get(ind.domain)!.push(i)
    })
    return order.map((d) => ({ domain: d, indices: groups.get(d)! }))
  }, [indicators])
  const toggle = (i: number) => setSelected((s) => {
    const n = new Set(s)
    if (n.has(i)) n.delete(i)
    else n.add(i)
    return n
  })
  const setMany = (indices: number[], on: boolean) => setSelected((s) => {
    const n = new Set(s)
    for (const i of indices) {
      if (on) n.add(i)
      else n.delete(i)
    }
    return n
  })
  const allIndices = useMemo(() => indicators.map((_, i) => i), [indicators])
  const selectedList = allIndices.filter((i) => selected.has(i))
  const availableKeys = useMemo(() => indicators.map((indicator) => indicator.key), [indicators])
  const selectedKeys = selectedList.map((i) => indicators[i].key)
  const eoMdsPresent = presetCoverage(EO_MDS, availableKeys).present
  const startsFromEoMds = selectionMatchesPreset(EO_MDS, selectedKeys, availableKeys)
  const applyPreset = (keys: readonly string[]) => {
    const wanted = new Set(keys)
    setSelected(new Set(allIndices.filter((i) => wanted.has(indicators[i].key))))
  }

  return (
    <>
      <section className="content-panel" aria-label="직접 고르기 옵션">
        <SectionHeader title="직접 고르기" />
        <p className="mds-note">연구 목적·판단에 따라 대표지표를 직접 고릅니다. PCA·RMDS·NA 결과나 EO-MDS를 출발점으로 삼아 더하거나 빼세요. 후보 전체에서 시작해 필요 없는 지표를 해제하는 방식입니다.</p>
        <div className="eo-actions">
          <button type="button" className="button button--secondary" onClick={() => setMany(allIndices, true)}>전체 선택</button>
          <button type="button" className="button button--secondary" onClick={() => setMany(allIndices, false)}>전체 해제</button>
          <button type="button" className="button button--secondary" disabled={eoMdsPresent.length === 0 || startsFromEoMds}
            onClick={() => applyPreset(eoMdsPresent)}>{EO_MDS.label}에서 시작 ({eoMdsPresent.length}개)</button>
        </div>
      </section>

      {domains.map(({ domain, indices }) => {
        const on = indices.filter((i) => selected.has(i)).length
        return (
          <section className="content-panel" key={domain} aria-label={`${domainLabel(domain)} 지표`}>
            <SectionHeader
              title={`${domainLabel(domain)} · ${on}/${indices.length} 선택`}
              action={(
                <div className="eo-actions">
                  <button type="button" className="button button--secondary" onClick={() => setMany(indices, true)}>영역 전체</button>
                  <button type="button" className="button button--secondary" onClick={() => setMany(indices, false)}>영역 해제</button>
                </div>
              )}
            />
            <div className="eo-grid">
              {indices.map((i) => (
                <label key={indicators[i].key} className={`eo-chip ${selected.has(i) ? 'eo-chip--on' : ''}`}>
                  <input type="checkbox" checked={selected.has(i)} onChange={() => toggle(i)} />
                  <span>{indicators[i].displayName}</span>
                </label>
              ))}
            </div>
          </section>
        )
      })}

      <section className="content-panel" aria-label="선발 대표지표">
        <SectionHeader title={`고른 대표지표 · ${selectedList.length}개`} />
        {selectedList.length === 0 ? (
          <p className="mds-note">고른 지표가 없습니다. 위에서 대표지표를 고르세요.</p>
        ) : (
          <>
            <div className="mds-selected">
              {selectedList.map((i) => (
                <div className="mds-chip" key={indicators[i].key}>
                  <span className="mds-chip__pc">{domainLabel(indicators[i].domain)}</span>
                  <strong>{indicators[i].displayName}</strong>
                </div>
              ))}
            </div>
            <ApplyToShi method={eoMethodLabel(selectedKeys, availableKeys)} picks={selectedList.map((i) => ({ key: indicators[i].key, name: indicators[i].displayName }))}
              provenance={{
                schemaVersion: 'mds-selection-provenance-v1', methodKey: 'eo', artifactSha256, sourceSha256, inputMode, preprocessing,
                expert: { excluded: indicators.filter((_, i) => !selected.has(i)).map((indicator) => indicator.key) },
              }} />
          </>
        )}
      </section>
    </>
  )
}

function MethodView({ method, indicators, mdsKeys, clusterIndex, inputKey, scope, pcaStorageKey, naStorageKey, appliedProvenance, inputMode, preprocessing, artifactSha256, sourceSha256, serverStabilityAllowed }: {
  method: Method
  indicators: DistIndicator[]
  mdsKeys: ReadonlySet<string>
  clusterIndex: number[]
  inputKey: string
  scope: string
  pcaStorageKey: string
  naStorageKey: string
  appliedProvenance: MdsSelectionProvenance | null
  inputMode: MdsInputMode
  preprocessing: MdsSelectionProvenance['preprocessing']
  artifactSha256: string
  sourceSha256: string
  serverStabilityAllowed: boolean
}) {
  if (method === 'pca') return <PcaView key={pcaStorageKey} indicators={indicators} clusterIndex={clusterIndex}
    inputKey={inputKey} storageKey={pcaStorageKey} appliedProvenance={appliedProvenance} inputMode={inputMode} preprocessing={preprocessing} artifactSha256={artifactSha256} sourceSha256={sourceSha256} serverStabilityAllowed={serverStabilityAllowed} />
  if (method === 'rmds') return <RmdsView key={rmdsOptionsKey(scope)} indicators={indicators} storageKey={rmdsOptionsKey(scope)} appliedProvenance={appliedProvenance} inputMode={inputMode} preprocessing={preprocessing} artifactSha256={artifactSha256} sourceSha256={sourceSha256} />
  if (method === 'na') return <NaView key={naStorageKey} indicators={indicators} storageKey={naStorageKey} appliedProvenance={appliedProvenance} inputMode={inputMode} preprocessing={preprocessing} artifactSha256={artifactSha256} sourceSha256={sourceSha256} />
  if (method === 'eo_mds') return <EoMdsView indicators={indicators} inputMode={inputMode} preprocessing={preprocessing} artifactSha256={artifactSha256} sourceSha256={sourceSha256} />
  if (method === 'eo') return <EoView key={`${eoSelectionKey(scope)}:${inputKey}`} indicators={indicators} storageKey={eoSelectionKey(scope)} appliedProvenance={appliedProvenance} inputMode={inputMode} preprocessing={preprocessing} artifactSha256={artifactSha256} sourceSha256={sourceSha256} />
  if (method === 'consensus') return <ConsensusView indicators={indicators} mdsKeys={mdsKeys} pcaStorageKey={pcaStorageKey} naStorageKey={naStorageKey}
    rmdsStorageKey={rmdsOptionsKey(scope)} corrNetStorageKey={corrNetOptionsKey(scope)} minStorageKey={consensusMinKey(scope)}
    appliedProvenance={appliedProvenance} inputMode={inputMode} preprocessing={preprocessing} artifactSha256={artifactSha256} sourceSha256={sourceSha256} />
  return <CorrNetView key={corrNetOptionsKey(scope)} indicators={indicators} storageKey={corrNetOptionsKey(scope)} appliedProvenance={appliedProvenance} inputMode={inputMode} preprocessing={preprocessing} artifactSha256={artifactSha256} sourceSha256={sourceSha256} />
}

function SelectionStageFooter() {
  const { appliedMds, settings } = useWorkingFramework()
  return <StageFlowFooter current={2} nextNote={settings && !appliedMds ? '선발 미적용' : undefined} />
}

export function ObservedIndicatorsPage() {
  const meta = useSoilSystem()
  const { loadDistribution, resolved } = useProjectDataset()
  const { resources, reload } = useIndicatorMatrix(loadDistribution, meta.storageScope)
  const knownKeys = useMemo(() => resources.status === 'ready' ? new Set(resources.indicators.map((indicator) => indicator.key)) : null, [resources])
  const reselect = useSelectionReselect(0, knownKeys)
  const [method, setMethod] = useState<Method>(() => loadMdsMethod(meta.storageScope))
  const [prep] = useState<PrepMap>(() => loadPrep(prepKey(meta.storageScope)))
  const [applyPrep, setApplyPrep] = useState(() => loadApplyPrep(meta.storageScope))
  // 설정 칸이 저장되지 않은 예전 프로젝트는 지금 적용된 선발의 설정으로 시작한다(첫 화면 때 한 번 읽음).
  const [appliedProvenance] = useState(() => readAppliedSelectionProvenance(workingFrameworkKey(meta.storageScope)))
  useEffect(() => {
    try { window.localStorage.setItem(mdsMethodKey(meta.storageScope), method) } catch { /* storage unavailable */ }
  }, [meta.storageScope, method])
  useEffect(() => {
    try { window.localStorage.setItem(mdsInputModeKey(meta.storageScope), applyPrep ? 'preprocessed' : 'raw') } catch { /* storage unavailable */ }
  }, [applyPrep, meta.storageScope])

  if (resources.status === 'loading') return <PageSkeleton label="지표 행렬을 불러오는 중입니다." />
  if (resources.status === 'error') {
    return <ErrorState pageTitle="2 대표지표 선발" title="MDS 분석을 불러올 수 없습니다" error={resources.error} onRetry={reload} />
  }
  if (resources.status === 'misaligned') {
    return <ErrorState pageTitle="2 대표지표 선발" title="지표 행렬이 정렬되지 않았습니다" error={new Error('지표별 관측 수가 달라 상관·PCA를 계산할 수 없습니다.')} onRetry={reload} />
  }

  const { indicators, clusterIndex } = resources
  // ①에서 고른 전처리를 분석 입력에 적용한다(절사는 윈저로 대체). 토글로 원값과 비교할 수 있다.
  const prepped = applyPrepToIndicators(indicators, prep)
  const prepActive = prepped.applied.length > 0
  const effIndicators = prepActive && applyPrep ? prepped.indicators : indicators
  const mdsIndicators = mdsCandidateIndicators(effIndicators)
  // 모든 방법이 같은 입력을 쓴다 — 자료를 올릴 때(또는 제공 자료에서) 중복으로 뺀 지표는 어느 방법에도 넣지 않는다(10-06).
  const methodIndicators = mdsIndicators
  const constantAfterPreprocessing = methodIndicators.filter((indicator) => indicator.values.every((value) => value === indicator.values[0]))
  const analysisIndicators = methodIndicators.filter((indicator) => !constantAfterPreprocessing.includes(indicator))
  const excludedMdsCount = effIndicators.length - mdsIndicators.length
  const substitutedCount = prepped.applied.filter((entry) => entry.substituted).length
  const hasTransform = prepped.applied.some((entry) => entry.transform !== 'none')
  const inputMode: MdsInputMode = prepActive && applyPrep ? 'preprocessed' : 'raw'
  const preprocessing: MdsSelectionProvenance['preprocessing'] = inputMode === 'preprocessed'
    ? prepped.applied.map((entry) => ({
        key: entry.key,
        requestedOutlier: prep[entry.key]?.outlier ?? entry.outlier,
        outlier: entry.outlier,
        transform: entry.transform,
        substituted: entry.substituted,
        ...(entry.order === 'transform_first' ? { order: entry.order } : {}),
      }))
    : []
  const analysisInputKey = `${meta.storageScope}:${resources.artifactSha256}:${resources.sourceSha256}:${inputMode}:${JSON.stringify(preprocessing)}:${constantAfterPreprocessing.map((indicator) => indicator.key).join(',')}`
  const pcaStorageKey = pcaOptionsKey(meta.storageScope)
  const mdsKeys = new Set(mdsIndicators.filter((indicator) => !constantAfterPreprocessing.includes(indicator)).map((indicator) => indicator.key))

  return (
    <div className="observed-page">
      <PageHeader
        title="2 대표지표 선발"
        description={`정보가 중복되지 않는 대표지표를 선발해 평가에 씁니다.${excludedMdsCount > 0 ? ` ${effIndicators.filter((indicator) => !mdsIndicators.includes(indicator)).map((indicator) => indicator.displayName).join('·')}은 다른 지표와의 상관이 매우 높아(|r| ≥ 0.95) 제외하고 ${mdsIndicators.length}개로 계산합니다.` : ''}`}
      />

      <ShiSelectionStatus where="selection" />
      {reselect.stale ? (
        <div className="mds-applied mds-applied--stale" role="alert" aria-label="선발 전처리 바뀜">
          <span className="mds-applied__text">
            <strong>선발 뒤 1단계 전처리가 바뀌었습니다</strong>
            <span>지금 전처리로 다시 선발해야 적용된 대표지표가 갱신됩니다.</span>
            {reselect.error ? <span>{reselect.error}</span> : null}
          </span>
          <button type="button" className="button button--primary" disabled={reselect.busy}
            onClick={() => void reselect.reselect()}>
            {reselect.busy ? '다시 선발하는 중…' : '지금 전처리로 다시 선발'}
          </button>
        </div>
      ) : null}

      {prepActive && (
        <div className="mds-applied" role="status">
          <span className="mds-applied__text">
            {applyPrep ? (
              <>
                <strong>1단계 전처리 적용 중</strong> — {prepSummaryLabel(prepped.applied)} ({prepped.applied.length}개 지표)
                {substitutedCount > 0 ? ` · 절사 ${substitutedCount}건은 행 정렬을 위해 윈저로 대체` : ''}
                {hasTransform ? ' · Spearman(순위 상관)은 단조 변환에 영향을 받지 않습니다' : ''}
              </>
            ) : (
              <>
                <strong>원값 기준</strong> — 1단계에서 고른 전처리 {prepped.applied.length}개 지표를 반영하지 않고 계산합니다
              </>
            )}
          </span>
          <button type="button" className="button button--secondary" onClick={() => setApplyPrep((v) => !v)}>
            {applyPrep ? '원값으로 보기' : '1단계 전처리 적용'}
          </button>
        </div>
      )}

      {constantAfterPreprocessing.length > 0 && (
        <div className="mds-applied" role="status">
          <span className="mds-applied__text">
            <strong>전처리 후 상수열 제외</strong> — {constantAfterPreprocessing.map((indicator) => indicator.displayName).join(' · ')}은 모든 값이 같아 상관·PCA 입력에서 제외했습니다.
          </span>
        </div>
      )}

      <section className="content-panel">
        <SectionHeader title="분석법"
          action={(
            <button type="button" className={`button button--secondary${method === 'consensus' ? ' is-current' : ''}`}
              aria-pressed={method === 'consensus'} onClick={() => setMethod('consensus')}>방법 비교</button>
          )} />
        <div className="seg" role="group" aria-label="분석법">
          {METHOD_OPTS.filter((o) => o.key !== 'consensus').map((o) => (
            <button key={o.key} type="button" className={`seg__btn ${method === o.key ? 'seg__btn--active' : ''}`}
              aria-pressed={method === o.key} onClick={() => setMethod(o.key)}>{o.label}</button>
          ))}
        </div>
        <TermList terms={['MDS', 'PCA-MDS', 'RMDS', 'NA', 'EO-MDS']} />
      </section>

      {analysisIndicators.length > 0 ? (
        <MethodView method={method} indicators={analysisIndicators} mdsKeys={mdsKeys} clusterIndex={clusterIndex}
          inputKey={analysisInputKey} scope={meta.storageScope} pcaStorageKey={pcaStorageKey} naStorageKey={naOptionsKey(meta.storageScope)}
          appliedProvenance={appliedProvenance} inputMode={inputMode}
          preprocessing={preprocessing} artifactSha256={resources.artifactSha256} sourceSha256={resources.sourceSha256}
          serverStabilityAllowed={resolved.dataset.kind === 'provided'} />
      ) : (
        <ErrorState title="분석할 변이 지표가 없습니다" error={new Error('전처리 후 모든 지표가 상수열이 되었습니다. 1 분포·전처리에서 전처리 방법을 바꾸거나 원값으로 전환해 주세요.')} />
      )}

      <MethodReferenceLink stage="selection" />

      <SelectionStageFooter />
    </div>
  )
}
