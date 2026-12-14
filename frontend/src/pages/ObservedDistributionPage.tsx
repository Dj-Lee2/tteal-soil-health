import { ArrowRight, RotateCcw, Wand2 } from 'lucide-react'
import { PageHeader } from '../ui'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ErrorState, PageSkeleton, SectionHeader, StatusBadge } from '../components/States'
import { domainLabel } from '../observed/shi-provisional'
import {
  NO_PREP,
  applyPrepToIndicators,
  loadPrep,
  prepKey,
  prepSummaryLabel,
  savePrep,
  setPrepChoice,
  type PrepChoice,
  type PrepMap,
} from '../observed/prep-selection'
import { MethodReferenceLink } from '../observed/MethodReference'
import { StageFlowFooter } from '../observed/stage-flow'
import { useSoilSystem } from '../context/SoilSystemContext'
import { LOCAL_COLLINEAR_STATUS, useProjectDataset, type DistributionDataset } from '../workspace/ProjectDatasetContext'
import {
  describe as describeStats,
  histogram,
  kde,

  OUTLIER_CHOICES,
  OUTLIER_LABEL,
  PREP_ORDER_LABEL,
  PREP_ORDERS,
  preprocessPipeline,
  recommendPreprocess,
  TRANSFORM_CHOICES,
  TRANSFORM_LABEL,
  type DistIndicator,
  type OutlierMethod,
  type PrepOrder,
  type TransformMethod,
} from '../observed/distribution-stats'
import { effectiveOrder } from '../observed/prep-selection'
import { robustOutliers } from '../observed/mds-analysis'
import { shapiroWilk, SHAPIRO_MAX_N } from '../observed/stat-dist'
import { chartTipPosition, chartTipStyle } from '../components/chartTip'
import { DisclosureChevron } from '../components/DisclosureChevron'

type Resources =
  | { status: 'loading' }
  | { status: 'error'; error: Error }
  | { status: 'ready'; indicators: DistIndicator[]; note: string | null }

const DOMAIN_ORDER = ['physical', 'chemical', 'biological']

// 지표–토양 기능 매핑: 물리/화학/생물성은 측정 방법의 분류이고, 아래는 각 지표가 대변하는
// 토양 기능의 분류다(다대다 — 한 지표가 여러 기능을 지지한다). 기능 틀은 Karlen et al.(1997)
// 토양질 정의, Kibblewhite et al.(2008) 토양 기능, Bünemann et al.(2018) 지표-기능 대응을 따른다.
const SOIL_FUNCTIONS: { label: string; keys: string[] }[] = [
  { label: '물 순환·저장', keys: ['water_holding_capacity', 'water_stable_aggregates', 'bulk_density', 'soil_hardness'] },
  { label: '양분 공급·순환', keys: ['total_nitrogen', 'available_phosphorus', 'available_silicate', 'exchangeable_k', 'exchangeable_ca', 'exchangeable_mg', 'cation_exchange_capacity', 'ph', 'ec', 'urease_activity', 'ap_activity'] },
  { label: '탄소 저장·전환', keys: ['organic_matter', 'microbial_biomass_carbon', 'beta_glucosidase_activity', 'soil_respiration'] },
  { label: '생물 활성·서식', keys: ['soil_respiration', 'microbial_biomass_carbon', 'microbial_biomass_nitrogen', 'dehydrogenase_activity', 'beta_glucosidase_activity', 'urease_activity', 'ap_activity'] },
  { label: '구조 유지·침식 완충', keys: ['water_stable_aggregates', 'bulk_density', 'soil_hardness', 'organic_matter', 'exchangeable_na'] },
]

function FunctionMappingPanel({ indicators }: { indicators: DistIndicator[] }) {
  const nameByKey = new Map(indicators.map((ind) => [ind.key, ind.displayName]))
  return (
    <section className="content-panel" aria-labelledby="function-mapping-title">
      <SectionHeader
        id="function-mapping-title"
        title="지표–토양 기능 매핑"
        description="각 지표가 지지하는 토양 기능입니다(한 지표가 여러 기능을 지지합니다)."
      />
      <ul className="function-map">
        {SOIL_FUNCTIONS.map((fn) => {
          const names = fn.keys.map((key) => nameByKey.get(key)).filter(Boolean)
          if (names.length === 0) return null
          return (
            <li key={fn.label}>
              <strong>{fn.label}</strong>
              <span>{names.join(' · ')}</span>
            </li>
          )
        })}
      </ul>
      <p className="mds-note">
        오염 완충·안전 기능(중금속 등)은 별도 안전 기준의 영역입니다.
        기능 틀: Karlen et al. (1997) SSSAJ 61; Kibblewhite et al. (2008) Phil. Trans. R. Soc. B 363; Bünemann et al. (2018) Soil Biol. Biochem. 120.
      </p>
    </section>
  )
}

function useDistribution(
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
        setResources({ status: 'ready', indicators: data.indicators, note: data.note })
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return
        setResources({ status: 'error', error: reason instanceof Error ? reason : new Error('분포 로드 실패') })
      })
    return () => controller.abort()
  }, [nonce, loader, cacheKey])
  return { resources, reload: () => setNonce((v) => v + 1) }
}

function severity(value: number, warn: number, high: number): string {
  const a = Math.abs(value)
  if (a >= high) return 'stat--high'
  if (a >= warn) return 'stat--warn'
  return 'stat--ok'
}

function Histogram({ values }: { values: number[] }) {
  const W = 280
  const H = 84
  const padB = 1
  const hist = useMemo(() => histogram(values, 28), [values])
  const density = useMemo(() => kde(values, 80), [values])
  const bins = hist.counts.length
  const bw = W / bins
  const n = values.length
  // express the KDE density in count units so it overlays the bars on the same axis
  const kdeCounts = density.map((d) => d.y * n * hist.width)
  const maxCount = Math.max(...hist.counts, ...kdeCounts, 1)
  const span = (hist.max - hist.min) || 1
  const sx = (x: number) => ((x - hist.min) / span) * W
  const sy = (c: number) => H - (c / maxCount) * (H - padB)
  const line = density.map((d, i) => `${sx(d.x).toFixed(1)},${sy(kdeCounts[i]).toFixed(1)}`).join(' ')
  const [tip, setTip] = useState<{ px: number; py: number; dx: number; range: string; count: number } | null>(null)
  const fmtV = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2))
  return (
    <div className="chart-wrap">
      <svg
        className="dist-hist" viewBox={`0 0 ${W} ${H}`} role="img"
        aria-label="분포 히스토그램과 밀도 곡선" preserveAspectRatio="none"
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect()
          const fx = (e.clientX - rect.left) / rect.width
          const i = Math.min(bins - 1, Math.max(0, Math.floor(fx * bins)))
          const lo = hist.min + i * hist.width
          setTip({
            ...chartTipPosition(e.clientX - rect.left, Math.max(e.clientY - rect.top, 34), rect.width, 46),
            range: `${fmtV(lo)}–${fmtV(lo + hist.width)}`,
            count: hist.counts[i],
          })
        }}
        onMouseLeave={() => setTip(null)}
      >
        {hist.counts.map((c, i) => {
          const h = (c / maxCount) * (H - padB)
          return <rect key={i} className="dist-hist__bar" x={i * bw + 0.5} y={H - h} width={Math.max(0.5, bw - 1)} height={h} />
        })}
        <polyline className="dist-hist__kde" points={line} vectorEffect="non-scaling-stroke" />
      </svg>
      {tip ? (
        <div className="chart-tip" aria-hidden="true" style={chartTipStyle(tip)}>
          {tip.count}개 포장<small>구간 {tip.range}</small>
        </div>
      ) : null}
      {/* 가로축 끝값(최소·최대) — 막대만으로는 값의 크기를 알 수 없어서(10-13 UX 점검 U5). */}
      <div className="dist-hist__axis" aria-hidden="true"><span>{fmtV(hist.min)}</span><span>{fmtV(hist.max)}</span></div>
    </div>
  )
}

function formatP(p: number): string {
  if (p < 0.001) return 'p < 0.001'
  return `p = ${p.toFixed(3)}`
}

function ShapiroCell({ values }: { values: number[] }) {
  const result = useMemo(() => shapiroWilk(values), [values])
  if (!result) return <td className="stat--ok" title={values.length > SHAPIRO_MAX_N ? `표본이 ${SHAPIRO_MAX_N.toLocaleString('ko-KR')}개를 넘어 계산하지 않습니다` : '계산할 수 없습니다'}>—</td>
  return (
    <td className={result.p < 0.05 ? 'stat--warn' : 'stat--ok'} title={`Shapiro–Wilk W = ${result.w.toFixed(3)}`}>
      {result.w.toFixed(3)}<small> {formatP(result.p)}</small>
    </td>
  )
}

function DistributionCard({ indicator, choice, onChange }: { indicator: DistIndicator; choice: PrepChoice; onChange: (choice: PrepChoice) => void }) {
  const { outlier, transform } = choice
  const order = effectiveOrder(choice)
  const setOutlier = (m: OutlierMethod) => onChange({ ...choice, outlier: m })
  const setTransform = (m: TransformMethod) => onChange({ ...choice, transform: m })
  const setOrder = (next: PrepOrder) => onChange({ ...choice, order: next })
  const original = useMemo(() => describeStats(indicator.values), [indicator])
  const result = useMemo(
    () => preprocessPipeline(indicator.values, outlier, transform, order),
    [indicator, outlier, transform, order],
  )
  const changed = outlier !== 'none' || transform !== 'none'
  const bothStages = outlier !== 'none' && transform !== 'none'
  const isRedundant = indicator.mdsStatus === 'excluded_bd_collinear' || indicator.mdsStatus === LOCAL_COLLINEAR_STATUS
  const notes = order === 'transform_first'
    ? [result.transformNote, result.outlierNote].filter(Boolean).join(' → ')
    : [result.outlierNote, result.transformNote].filter(Boolean).join(' → ')
  const stageLabels = [outlier !== 'none' ? OUTLIER_LABEL[outlier] : null, transform !== 'none' ? TRANSFORM_LABEL[transform] : null].filter(Boolean)
  const currentLabel = changed
    ? `${stageLabels.join(' · ')}${bothStages && order === 'transform_first' ? ` (${PREP_ORDER_LABEL[order]})` : ''}`
    : '원값'
  // 예전에 고른 절사·log10은 목록에 없어도 그대로 보이게 한다(고르면 바뀐다).
  const outlierOptions = OUTLIER_CHOICES.includes(outlier) ? OUTLIER_CHOICES : [...OUTLIER_CHOICES, outlier]
  const transformOptions = TRANSFORM_CHOICES.includes(transform) ? TRANSFORM_CHOICES : [...TRANSFORM_CHOICES, transform]
  const detailsRef = useRef<HTMLDetailsElement>(null)
  useEffect(() => { if (changed && detailsRef.current) detailsRef.current.open = true }, [changed])
  const applyRecommendation = () => {
    const best = recommendPreprocess(indicator.values)
    onChange({ outlier: best.outlier, transform: best.transform, order: best.order })
  }

  return (
    <div className="dist-card">
      <div className="dist-card__head">
        <span className="dist-card__name">{indicator.displayName}</span>
        {isRedundant && <StatusBadge tone="amber">{indicator.mdsStatus === 'excluded_bd_collinear' ? '중복(용적밀도)' : '중복 제외'}</StatusBadge>}
        <span className={`dist-card__skew ${severity(result.stats.skewness, 0.5, 1)}`} title="왜도(0에 가까울수록 대칭)">왜도 {result.stats.skewness.toFixed(2)}</span>
      </div>

      <Histogram values={result.values} />

      <details ref={detailsRef} className="dist-card__details disc">
        <summary>
          <span className="disc__label">전처리 조정</span>
          <span className="disc__value">{changed ? currentLabel : '원값'}</span>
          <DisclosureChevron />
        </summary>
        <button type="button" className="dist-card__recommend" onClick={applyRecommendation} title="정규분포에 가장 가까운 조합으로">
          <Wand2 size={14} aria-hidden="true" /> 이 지표 추천 적용
        </button>
        <div className="dist-stage">
          <span className="dist-stage__label">이상치</span>
          <div className="seg seg--sm" role="group" aria-label={`${indicator.displayName} 이상치 처리`}>
            {outlierOptions.map((m) => (
              <button key={m} type="button" className={`seg__btn ${outlier === m ? 'seg__btn--active' : ''}`}
                aria-pressed={outlier === m} onClick={() => setOutlier(m)}>
                {OUTLIER_LABEL[m]}
              </button>
            ))}
          </div>
        </div>
        <div className="dist-stage">
          <span className="dist-stage__label">변수변환</span>
          <div className="seg seg--sm" role="group" aria-label={`${indicator.displayName} 변수변환`}>
            {transformOptions.map((m) => (
              <button key={m} type="button" className={`seg__btn ${transform === m ? 'seg__btn--active' : ''}`}
                aria-pressed={transform === m} onClick={() => setTransform(m)}>
                {TRANSFORM_LABEL[m]}
              </button>
            ))}
          </div>
        </div>
        <div className="dist-stage">
          <span className="dist-stage__label">순서</span>
          <div className="seg seg--sm" role="group" aria-label={`${indicator.displayName} 전처리 순서`}>
            {PREP_ORDERS.map((m) => (
              <button key={m} type="button" className={`seg__btn ${order === m ? 'seg__btn--active' : ''}`}
                aria-pressed={order === m} disabled={!bothStages} onClick={() => setOrder(m)}>
                {PREP_ORDER_LABEL[m]}
              </button>
            ))}
          </div>
        </div>

        <table className="dist-stats">
          <thead>
            <tr><th scope="col">자료</th><th scope="col">왜도</th><th scope="col">첨도</th><th scope="col">Shapiro–Wilk W</th></tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">측정값</th>
              <td className={severity(original.skewness, 0.5, 1)}>{original.skewness.toFixed(2)}</td>
              <td className={severity(original.kurtosis, 1, 3)}>{original.kurtosis.toFixed(2)}</td>
              <ShapiroCell values={indicator.values} />
            </tr>
            {changed && (
              <tr className="dist-stats__after">
                <th scope="row">전처리 후</th>
                <td className={severity(result.stats.skewness, 0.5, 1)}>{result.stats.skewness.toFixed(2)}</td>
                <td className={severity(result.stats.kurtosis, 1, 3)}>{result.stats.kurtosis.toFixed(2)}</td>
                <ShapiroCell values={result.values} />
              </tr>
            )}
          </tbody>
        </table>
        {outlier === 'trim1' || outlier === 'trim5'
          ? <p className="dist-card__note">2 대표지표 선발에는 같은 분위의 윈저로 들어갑니다.</p>
          : null}
        {changed && notes && <p className="dist-card__note">{notes}</p>}
      </details>
    </div>
  )
}

/**
 * 다변량 이상치 점검 — 지표별 울타리로는 못 잡는, 여러 지표가 조금씩 어긋난 포장을 강건 마할라노비스
 * 거리(OGK)로 찾는다. 삭제하지 않고 개수·비율만 보인다(포장 식별 정보는 화면에 쓰지 않는다).
 */
function MultivariateOutlierPanel({ indicators, prep }: { indicators: DistIndicator[]; prep: PrepMap }) {
  const candidates = useMemo(() => {
    const prepped = applyPrepToIndicators(indicators, prep).indicators
    return prepped.filter((indicator) => indicator.mdsStatus === 'mds_candidate'
      && !indicator.values.every((value) => value === indicator.values[0]))
  }, [indicators, prep])
  const result = useMemo(() => {
    const n = candidates[0]?.values.length ?? 0
    if (candidates.length < 2 || candidates.some((indicator) => indicator.values.length !== n)) return null
    return robustOutliers(candidates.map((indicator) => indicator.values))
  }, [candidates])
  const applied = Object.keys(prep).length > 0
  return (
    <section className="content-panel" aria-labelledby="mv-outlier-title">
      <SectionHeader
        id="mv-outlier-title"
        title="다변량 이상치 점검"
        description={`대표지표 후보 ${candidates.length}개 · 강건 마할라노비스 거리(OGK)${applied ? ' · 전처리 반영' : ' · 원값'}`}
      />
      {result ? (
        <>
          <dl className="observed-metric-grid observed-metric-grid--four" aria-label="다변량 이상치 요약">
            <div><dt>기준 초과 포장</dt><dd>{result.flagged.length.toLocaleString('ko-KR')}</dd></div>
            <div><dt>비율</dt><dd>{((result.flagged.length / result.rows) * 100).toFixed(1)}%</dd></div>
            <div><dt>극단(χ² 99.9%) 포장</dt><dd>{result.extreme.length.toLocaleString('ko-KR')}</dd></div>
            <div><dt>기준 거리²</dt><dd>{result.cutoff.toFixed(1)} · 극단 {result.extremeCutoff.toFixed(1)}</dd></div>
          </dl>
          {!applied && <p className="mds-note">왜도가 큰 원값에서는 다변량 이상치가 과다하게 탐지될 수 있습니다.</p>}
          <p className="mds-note">자동으로 빼지 않습니다. 극단 포장은 원자료에서 확인하세요.</p>
        </>
      ) : (
        <p className="mds-note">포장 수가 부족하거나 변이가 없는 지표가 있어 계산하지 않았습니다.</p>
      )}
    </section>
  )
}

export function ObservedDistributionPage() {
  const meta = useSoilSystem()
  const { loadDistribution } = useProjectDataset()
  const { resources, reload } = useDistribution(loadDistribution, meta.storageScope)
  const [prep, setPrep] = useState<PrepMap>(() => loadPrep(prepKey(meta.storageScope)))

  if (resources.status === 'loading') return <PageSkeleton label="지표 분포를 불러오는 중입니다." />
  if (resources.status === 'error') {
    return <ErrorState pageTitle="1 분포·전처리" title="지표 분포를 불러올 수 없습니다" error={resources.error} onRetry={reload} />
  }

  const { indicators, note } = resources
  const updatePrep = (key: string, choice: PrepChoice) => {
    setPrep((map) => {
      const next = setPrepChoice(map, key, choice)
      savePrep(next, prepKey(meta.storageScope))
      return next
    })
  }
  const { applied } = applyPrepToIndicators(indicators, prep)
  const substitutedCount = applied.filter((entry) => entry.substituted).length
  const applyAllRecommendations = () => {
    const next = indicators.reduce<PrepMap>((map, indicator) => {
      const { outlier, transform, order } = recommendPreprocess(indicator.values)
      return setPrepChoice(map, indicator.key, { outlier, transform, order })
    }, {})
    savePrep(next, prepKey(meta.storageScope))
    setPrep(next)
  }
  const resetAllPreprocessing = () => {
    savePrep({}, prepKey(meta.storageScope))
    setPrep({})
  }

  return (
    <div className="observed-page">
      <PageHeader
        title="1 분포·전처리"
        description="후보 지표의 분포와 왜도·첨도를 보고 이상치 처리와 변수변환을 고릅니다."
      />

      <section className="content-panel dist-actions" aria-labelledby="prep-quick-title">
        <div className="shi-config__head">
          <SectionHeader
            id="prep-quick-title"
            title="전처리 빠른 적용"
            description={applied.length > 0
              ? `현재 ${applied.length}개 지표에 전처리가 적용되어 2 대표지표 선발로 이어집니다.`
              : '추천 전처리는 지표마다 정규분포에 가장 가까워지는 이상치 처리·변환을 고릅니다.'}
          />
          <div className="shi-config__actions">
            <button type="button" className="button button--secondary" onClick={applyAllRecommendations}>
              <Wand2 size={16} aria-hidden="true" /> 추천 전체 적용
            </button>
            <button type="button" className="button button--quiet" onClick={resetAllPreprocessing} disabled={applied.length === 0}>
              <RotateCcw size={16} aria-hidden="true" /> 전처리 초기화
            </button>
          </div>
        </div>
        <p className="mds-note">
          {applied.length > 0 ? `변경 요약: ${prepSummaryLabel(applied)}` : `${note ? note.replace(/대표지표 후보 (\d+)개\(공극률 포함\)/, (_, n: string) => `지표 ${n}개(공극률 포함 — 2단계부터는 용적밀도와 상관이 매우 높은 공극률을 제외한 ${Number(n) - 1}개)`) : `후보 지표 ${indicators.length}개`} 지금은 모두 원값입니다.`}
        </p>
      </section>

      {DOMAIN_ORDER.map((domain) => {
        const items = indicators.filter((ind) => ind.domain === domain)
        if (items.length === 0) return null
        return (
          <section className="content-panel" key={domain} aria-label={domainLabel(domain)}>
            <SectionHeader title={domainLabel(domain)} />
            <div className="dist-grid">
              {items.map((ind) => (
                <DistributionCard
                  key={ind.key}
                  indicator={ind}
                  choice={prep[ind.key] ?? NO_PREP}
                  onChange={(choice) => updatePrep(ind.key, choice)}
                />
              ))}
            </div>
          </section>
        )
      })}

      {applied.length > 0 && (
        <section className="content-panel" aria-labelledby="prep-handoff-title">
          <div className="shi-config__head">
            <SectionHeader
              id="prep-handoff-title"
              title={`2 대표지표 선발에 반영되는 전처리 — ${applied.length}개 지표`}
            />
            <Link className="button button--primary" to={`${meta.base}/indicators`}>
              이 전처리로 대표지표 선발 <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </div>
          <p className="mds-note">
            {prepSummaryLabel(applied)}
            {substitutedCount > 0 ? ` — 절사 ${substitutedCount}건은 상관행렬 정렬을 위해 2단계에서 같은 분위수의 윈저로 대체 적용됩니다.` : ''}
          </p>
        </section>
      )}

      <MultivariateOutlierPanel indicators={indicators} prep={prep} />

      <FunctionMappingPanel indicators={indicators} />

      <MethodReferenceLink stage="candidates" />

      <StageFlowFooter current={1} />
    </div>
  )
}
