import './DiagnosisPage.css'
import { useEffect, useMemo, useState, type ClipboardEvent, type FormEvent } from 'react'
import { PageHeader } from '../ui'
import { getPublicEvidenceLibrary } from '../api/client'
import { ErrorState, InlineNotice, PageSkeleton, SectionHeader, StatusBadge } from '../components/States'
import { useWorkingFramework } from '../context/WorkingFrameworkContext'
import { useSoilSystem } from '../context/SoilSystemContext'
import { datasetTemplateIndicatorKeys } from '../workspace/dataset-template'
import {
  normalizeEvidenceLibrary,
  sourceRefsById,
  unitByIndicatorKey,
  type EvidenceSourceRef,
} from '../observed/evidence-library'
import { cohortMedians, diagnoseField, DOMAIN_ORDER, type ConstraintDirection, type IndicatorDiagnosis } from '../observed/diagnosis'
import { DomainRadar, ShiDistribution, ShiGauge } from '../components/diagnosis/DiagnosisCharts'
import { matchManagementOptions } from '../observed/management-options'
import { directionLabel, domainLabel } from '../observed/shi-provisional'
import { basisLabel, effectiveCurve, effectiveDirection, hasUsableNrcsTexture, scoringSpec, usesLiteratureThreshold, type CurveDirection, type CurveFamily, type IndicatorSpec } from '../observed/shi-recompute'
import { summarizeStages } from '../observed/shi-frameworks'
import { GRADE_TONE } from '../observed/shi-view'
import { parseDiagnosisPaste } from '../observed/diagnosis-paste'
import { TEXTURES, type SoilTexture, type TextureRecord } from '../observed/soil-texture'
import { Printer } from 'lucide-react'
import { DisclosureChevron } from '../components/DisclosureChevron'
import { CASH_DEFAULT, cashScoreLabel } from '../observed/cash-preset'
import { BUILTIN_FRAMEWORKS, isFrameworkAvailable, presetChoicesDiffer, presetSettings, type FrameworkId } from '../observed/preset-registry'
import { diagnosisChoices, diagnosisDefault, type DiagnosisChoice } from '../observed/diagnosis-framework'
import { stepBand } from '../observed/shi-recompute'
import { diagnosisLiteratureNote, diagnosisWeakLabel, mayShowManagement } from '../observed/diagnosis-presentation'
import { impossibleMeasurementReason } from '../workspace/numeric-contract'

// 화면 표기용 숫자 포맷: 크기에 따라 유효 자릿수를 줄여 기준값이 장황해지지 않게 한다.
function compact(value: number): string {
  if (!Number.isFinite(value)) return '—'
  const abs = Math.abs(value)
  const digits = abs >= 100 ? 0 : abs >= 10 ? 1 : abs >= 1 ? 2 : 3
  return String(Number(value.toFixed(digits)))
}

// 문헌 기준 상향·하향은 만점 기준(문헌값)을 앞에 쓴다. 0점 기준(기준 자료 p5·p95)은 선형일 때만 정확히 0점이라 선형에서만 붙인다.
function referenceText(direction: CurveDirection, spec: IndicatorSpec, unit: string, literature = false, curve: CurveFamily = 'linear'): string {
  const u = unit ? ` ${unit}` : ''
  if (direction === 'optimum') return `적정 ${compact(spec.optLow)}–${compact(spec.optHigh)}${u}`
  if (literature) {
    const full = direction === 'more' ? `만점 ${compact(spec.upper)} 이상` : `만점 ${compact(spec.lower)} 이하`
    const zero = curve === 'linear' ? ` · 0점 ${compact(direction === 'more' ? spec.lower : spec.upper)}` : ''
    return `${full}${zero}${u}`
  }
  return `설정 기준값 ${compact(spec.lower)}–${compact(spec.upper)}${u}`
}

// 점수화 방향은 현장 부족·과다를 확정하지 않는다. 문헌 만점과 관측 분포 점수의 의미를 나눠 표시한다.
function diagnosisText(direction: CurveDirection, diag: ConstraintDirection, literature: boolean): string {
  if (diag === 'in_range') return '설정 적정범위 안'
  if (direction === 'optimum') return diag === 'low' ? '적정범위보다 낮음' : '적정범위보다 높음'
  if (literature) return direction === 'more' ? '만점 기준 미달' : '만점 기준 초과'
  return direction === 'more' ? '기준 자료 대비 낮은 값' : '기준 자료 대비 높은 값'
}

type EvidenceResources =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; units: Map<string, string>; refs: Map<string, EvidenceSourceRef> }

// 참고 문헌의 서지 라벨(칩)만 표시한다 — 개별 관리 행동의 직접 효과 근거로 단정하지 않는다.
// 원문 정보는 title 툴팁, 완전한 링크·목록은 문헌 근거 화면에서 제공한다.
function SourceChips({ ids, refs }: { ids: string[]; refs: Map<string, EvidenceSourceRef> }) {
  return (
    <ul className="diagnosis-sources" aria-label="참고 문헌">
      {ids.map((id) => {
        const ref = refs.get(id)
        return (
          <li key={id}>
            <span className="diagnosis-source" title={ref?.citation ?? id}>{ref?.label ?? id}</span>
          </li>
        )
      })}
    </ul>
  )
}

function ManagementCards({ constraint, refs, shownBefore }: { constraint: IndicatorDiagnosis; refs: Map<string, EvidenceSourceRef>; shownBefore: Map<string, string> }) {
  const diag = constraint.directionDiagnosis === 'high' ? 'high' : 'low'
  const all = matchManagementOptions(constraint.key, diag).slice(0, 3)
  if (all.length === 0) {
    return <p className="diagnosis-empty">연결된 관리 후보가 없습니다.</p>
  }
  // 앞 제약요인에서 이미 보여 준 관리 후보는 같은 글을 되풀이하지 않고 이름만 가리킨다(11-11 impeccable critique).
  const repeated = all.filter((option) => shownBefore.has(option.id))
  const options = all.filter((option) => !shownBefore.has(option.id))
  return (
    <div className="diagnosis-mgmt">
      {repeated.length > 0 ? (
        <p className="diagnosis-mgmt__repeat">
          {repeated.map((option) => `${option.label}: ${shownBefore.get(option.id)} 항목에 표시`).join(' · ')}
        </p>
      ) : null}
      {options.map((option) => (
        <article className="diagnosis-mgmt-card" key={option.id}>
          <h3>{option.label}</h3>
          <ul className="diagnosis-actions">
            {option.actions.map((action, i) => <li key={i}>{action}</li>)}
          </ul>
          {option.followUp.length > 0 && (
            <p className="diagnosis-followup"><strong>다음 검토</strong> {option.followUp.join(' ')}</p>
          )}
          {option.caveats.length > 0 && (
            <ul className="diagnosis-caveats">
              {option.caveats.map((caveat, i) => <li key={i}>{caveat}</li>)}
            </ul>
          )}
          <SourceChips ids={option.sourceIds} refs={refs} />
        </article>
      ))}
    </div>
  )
}

export function DiagnosisPage() {
  const { resources, reload, data, settings: workingSettings, frameworks, adoption } = useWorkingFramework()
  const systemMeta = useSoilSystem()
  const system = systemMeta.key
  const [choice, setChoice] = useState<DiagnosisChoice | null>(null)
  // 개요에서 내장 체계를 골라 둔 프로젝트는 '작업 중 평가체계'가 무엇인지 이름으로 밝힌다.
  const options = diagnosisChoices(systemMeta.base, adoption, frameworks, data ? (['nias-v1', 'nias-absolute', 'cash-v2'] as const).filter((id) => isFrameworkAvailable(id, data, system)) : [])
    .map((item) => item.id === 'working' && workingSettings?.preset ? { ...item, label: `${item.label} · ${BUILTIN_FRAMEWORKS[workingSettings.preset].name}` } : item)
  const defaultChoice = diagnosisDefault(systemMeta.base, adoption, frameworks)
  const diagnosisMode = choice && options.some((item) => item.id === choice) ? choice : defaultChoice
  const confirmed = diagnosisMode.startsWith('saved:') ? frameworks.find((item) => item.id === diagnosisMode.slice(6)) : undefined
  const selectedLabel = options.find((item) => item.id === diagnosisMode)?.label ?? '작업 중 평가체계'
  const settings = useMemo(() => {
    if (!data || !workingSettings) return workingSettings
    if (confirmed) return confirmed.settings
    if (diagnosisMode === 'working') return workingSettings
    if (!isFrameworkAvailable('nias-v1', data, system)) return workingSettings
    if (diagnosisMode === 'current') return workingSettings.preset ? workingSettings.previousSettings ?? workingSettings : workingSettings
    return presetSettings(diagnosisMode as Exclude<FrameworkId, 'current'>, data, workingSettings.preset === diagnosisMode ? workingSettings : undefined)
  }, [data, workingSettings, system, diagnosisMode, confirmed])
  const [evidence, setEvidence] = useState<EvidenceResources>({ status: 'loading' })
  const [inputs, setInputs] = useState<Record<string, string>>({})
  const [submitted, setSubmitted] = useState<(number | null)[] | null>(null)
  const [texture, setTexture] = useState<SoilTexture | ''>('')
  const [clayClass, setClayClass] = useState<'unknown' | 'lte' | 'gt'>('unknown')
  const chosenTexture: TextureRecord | null = texture ? { texture, clay: texture === 'clay' ? (clayClass === 'gt' ? 46 : clayClass === 'lte' ? 45 : null) : null } : null
  const [submittedTexture, setSubmittedTexture] = useState<TextureRecord | null>(null)
  const [pasteNote, setPasteNote] = useState<{ summary: string; entries: string[] } | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    setEvidence({ status: 'loading' })
    void getPublicEvidenceLibrary(controller.signal)
      .then((payload) => {
        if (controller.signal.aborted) return
        const library = normalizeEvidenceLibrary(payload)
        setEvidence({ status: 'ready', units: unitByIndicatorKey(library, system), refs: sourceRefsById(library) })
      })
      .catch(() => {
        if (controller.signal.aborted) return
        setEvidence({ status: 'error' })
      })
    return () => controller.abort()
  }, [system])

  const units = evidence.status === 'ready' ? evidence.units : new Map<string, string>()
  const refs = evidence.status === 'ready' ? evidence.refs : new Map<string, EvidenceSourceRef>()

  const parsed = useMemo(() => {
    if (!data) return []
    return data.indicators.map((ind) => {
      const raw = inputs[ind.key]
      if (raw === undefined || raw.trim() === '') return null
      const value = Number(raw)
      return Number.isFinite(value) ? value : null
    })
  }, [data, inputs])
  const inputCount = parsed.filter((v) => v != null).length
  // 파일 올리기와 같은 물리적·계산 안전성 판정. 관측 범위 밖이지만 가능한 값은 계산한다.
  const rangeChecks = useMemo(() => {
    if (!data) return []
    return data.indicators.map((ind, i) => {
      const v = parsed[i]
      if (v == null) return null
      const reason = impossibleMeasurementReason(ind.key, v)
      if (reason) return { kind: 'impossible' as const, reason }
      if (v < ind.cohortMin || v > ind.cohortMax) return { kind: 'outside' as const, min: ind.cohortMin, max: ind.cohortMax }
      return null
    })
  }, [data, parsed])
  const [blocked, setBlocked] = useState(false)

  const diagnosis = useMemo(() => {
    if (!submitted || !data || !settings) return { ok: true as const, value: null }
    try {
      return { ok: true as const, value: diagnoseField(data, settings, submitted, submittedTexture) }
    } catch (error) {
      return { ok: false as const, message: error instanceof Error ? error.message : '진단을 계산할 수 없습니다.' }
    }
  }, [submitted, submittedTexture, data, settings])

  if (resources.status === 'loading' || (data && !settings)) {
    return <PageSkeleton label="내 포장 진단을 불러오는 중입니다." />
  }
  if (resources.status === 'error') {
    return <ErrorState pageTitle="내 포장 진단" title="내 포장 진단을 불러올 수 없습니다" error={resources.error} onRetry={reload} />
  }
  if (!data || !settings) return null

  const stages = summarizeStages(data, settings)
  const result = diagnosis.ok ? diagnosis.value : null
  const canManage = (constraint: IndicatorDiagnosis) => {
    const ind = data.indicators.find((item) => item.key === constraint.key)
    return Boolean(ind && mayShowManagement(ind, constraint, submittedTexture))
  }
  // 실제로 표시한 관리 후보만 중복 처리한다. 문헌 적정범위 안의 상대 점수는 누락으로 세지 않는다.
  const shownBefore = (() => {
    const seen = new Map<string, string>()
    return (result?.constraints ?? []).map((constraint) => {
      const snapshot = new Map(seen)
      if (canManage(constraint)) {
        const diag = constraint.directionDiagnosis === 'high' ? 'high' : 'low'
        for (const option of matchManagementOptions(constraint.key, diag).slice(0, 3)) {
          if (!seen.has(option.id)) seen.set(option.id, constraint.displayName)
        }
      }
      return snapshot
    })
  })()
  const literatureNote = (item: IndicatorDiagnosis) => {
    const ind = data.indicators.find((candidate) => candidate.key === item.key)
    return ind ? diagnosisLiteratureNote(ind, item, units.get(item.key) ?? '', settings, submittedTexture) : null
  }
  const submittedOutside = submitted
    ? data.indicators.filter((ind, i) => {
      const v = submitted[i]
      return v != null && settings.included[i] && !impossibleMeasurementReason(ind.key, v) && (v < ind.cohortMin || v > ind.cohortMax)
    }).map((ind) => ind.displayName)
    : []
  const selectedCount = settings.included.filter(Boolean).length
  const partialPending = inputCount > 0 && inputCount < selectedCount

  const constraintCurve = (key: string): CurveFamily => {
    const i = data.indicators.findIndex((ind) => ind.key === key)
    return i < 0 ? 'linear' : effectiveCurve(settings, i)
  }

  const renderField = ({ ind, index }: { ind: typeof data.indicators[number]; index: number }) => {
    const unit = units.get(ind.key) ?? ''
    const spec = ind.key === 'bulk_density' && ind.textureGroups && !(settings.preset && !(settings.niasChoices?.texture === 'nrcs' && hasUsableNrcsTexture(chosenTexture)))
      ? scoringSpec(ind, settings.basis[index], settings.specs[index], chosenTexture)
      : settings.specs[index]
    const on = settings.included[index]
    const presetStep = (settings.preset === 'nias-v1' || settings.preset === 'nias-absolute') && on && effectiveCurve(settings, index) === 'step' && !(ind.key === 'bulk_density' && settings.niasChoices?.texture === 'nrcs' && hasUsableNrcsTexture(chosenTexture))
    const check = rangeChecks[index]
    const noteId = `diagnosis-range-${ind.key}`
    return (
      <label className={`diagnosis-field ${on ? '' : 'diagnosis-field--off'}`} key={ind.key}>
        <span className="diagnosis-field__head">
          <span className="diagnosis-field__name">{ind.displayName}</span>
          {unit ? <span className="diagnosis-field__unit">{unit}</span> : null}
        </span>
        <span className="diagnosis-field__meta">
          {directionLabel(effectiveDirection(ind, settings))} · {settings.preset === 'cash-v2' ? cashScoreLabel(ind.key, settings.cashChoices ?? CASH_DEFAULT, chosenTexture) : presetStep ? '고정 계단 경계' : ind.key === 'bulk_density' && ind.textureGroups && (!chosenTexture || (chosenTexture.texture === 'clay' && chosenTexture.clay === null)) ? '토성 미입력 · 관측 분포 기준(전체)' : basisLabel(settings.basis[index])} · <span className="diagnosis-field__ref">{settings.preset === 'cash-v2' ? '동결 분포 모수·문헌 기준' : presetStep ? '입력값 계산 후 해당 구간 표시' : referenceText(effectiveDirection(ind, settings), spec, unit, usesLiteratureThreshold(ind, settings.basis[index]) && Boolean(!ind.textureGroups || (chosenTexture && (chosenTexture.texture !== 'clay' || chosenTexture.clay !== null))), effectiveCurve(settings, index) === 'linear' || (ind.key === 'bulk_density' && ind.textureGroups) ? 'linear' : effectiveCurve(settings, index))}</span>
          {ind.key === 'bulk_density' && ind.textureGroups && ind.literatureNote?.includes('논 적용 주의') && settings.basis[index] === 'literature' && chosenTexture ? ' · USDA NRCS 밭작물 기준(논 적용 주의)' : ''}
          {on ? '' : ' · 미선택'}
        </span>
        <input
          className="diagnosis-input"
          type="number"
          inputMode="decimal"
          step="any"
          value={inputs[ind.key] ?? ''}
          aria-label={`${ind.displayName}${unit ? ` (${unit})` : ''} 입력`}
          aria-invalid={check?.kind === 'impossible' ? true : undefined}
          aria-describedby={check ? noteId : undefined}
          onChange={(event) => { setBlocked(false); setPasteNote(null); setInputs((prev) => ({ ...prev, [ind.key]: event.target.value })) }}
          onPaste={(event) => onPaste(event, ind.key)}
        />
        {check ? (
          <span id={noteId} role={check.kind === 'impossible' ? 'alert' : undefined} className={`diagnosis-field__range diagnosis-field__range--${check.kind}`}>
            {check.kind === 'impossible' ? `물리적으로 불가능한 값: ${check.reason}` : `기준 자료 관측 범위 ${compact(check.min)}–${compact(check.max)} 밖`}
          </span>
        ) : null}
      </label>
    )
  }

  const fillMedians = () => {
    const medians = cohortMedians(data)
    const next: Record<string, string> = {}
    data.indicators.forEach((ind, i) => {
      if (Number.isFinite(medians[i])) next[ind.key] = String(Number(medians[i].toPrecision(4)))
    })
    setInputs(next)
    setPasteNote(null)
  }
  const reset = () => {
    setInputs({})
    setTexture('')
    setClayClass('unknown')
    setSubmittedTexture(null)
    setSubmitted(null)
    setPasteNote(null)
  }
  // 화면 순서(영역 → 선택 지표 → 미선택 지표)와 같은 입력 순서
  const fieldOrder = DOMAIN_ORDER.flatMap((domain) => {
    const items = data.indicators.map((ind, index) => ({ ind, index })).filter(({ ind }) => ind.domain === domain)
    return [...items.filter(({ index }) => settings.included[index]), ...items.filter(({ index }) => !settings.included[index])].map(({ ind }) => ind.key)
  })
  const selectedOrder = fieldOrder.filter((key) => settings.included[data.indicators.findIndex((ind) => ind.key === key)])
  // 전체 양식 행은 미선택 지표가 접히며 표시 순서가 바뀌어도 양식 열 이름 기준으로 채운다.
  const templateOrder = datasetTemplateIndicatorKeys(system)
  const matchesTemplate = templateOrder.length === data.indicators.length
    && templateOrder.every((indicatorKey) => data.indicators.some((ind) => ind.key === indicatorKey))
  const onPaste = (event: ClipboardEvent<HTMLInputElement>, key: string) => {
    const outcome = parseDiagnosisPaste(event.clipboardData.getData('text'), data.indicators, fieldOrder, key, matchesTemplate ? templateOrder : undefined, selectedOrder)
    if (!outcome) return
    event.preventDefault()
    setBlocked(false)
    setInputs((prev) => ({ ...prev, ...outcome.values }))
    const entries = fieldOrder.flatMap((indicatorKey) => {
      const value = outcome.values[indicatorKey]
      const ind = data.indicators.find((item) => item.key === indicatorKey)
      return value === undefined || !ind ? [] : [`${ind.displayName} = ${value}`]
    })
    setPasteNote({
      summary: outcome.filled === 0
        ? '붙여 넣은 값에서 숫자를 찾지 못했습니다.'
        : `${outcome.mode === 'by-name' ? '열 이름으로 찾아' : outcome.mode === 'template-order' ? '양식 열 순서로' : selectedOrder.includes(key) ? '첫 숫자부터 선택 지표 순서로' : '첫 숫자부터 화면 전체 순서로'} ${outcome.filled}칸을 채웠습니다${outcome.skipped > 0 ? ` · 숫자가 아닌 ${outcome.skipped}칸은 비워 두었습니다` : ''}${outcome.remaining ? ` · 남은 값 ${outcome.remaining}칸은 적용하지 않았습니다` : ''}.`,
      entries,
    })
  }
  const submit = (event?: FormEvent) => {
    event?.preventDefault()
    if (inputCount === 0) return
    const firstImpossible = data.indicators.findIndex((_, i) => rangeChecks[i]?.kind === 'impossible')
    if (firstImpossible >= 0) {
      setSubmitted(null)
      setBlocked(true)
      document.querySelector<HTMLInputElement>(`[aria-describedby="diagnosis-range-${data.indicators[firstImpossible].key}"]`)?.focus()
      return
    }
    setBlocked(false)
    setSubmittedTexture(chosenTexture)
    setSubmitted(parsed)
    // 결과는 긴 입력 판 아래에 생긴다 — 그려진 다음 결과 머리로 옮긴다.
    window.setTimeout(() => {
      const anchor = document.getElementById('diagnosis-result-anchor')
      if (typeof anchor?.scrollIntoView === 'function') anchor.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 60)
  }

  return (
    <div className="observed-page shi-page diagnosis-page">
      <PageHeader title="내 포장 진단" description="내 포장의 지표값을 넣으면 SHI·제약요인·관리 후보를 계산합니다." />
      {options.length > 0 && <div className="seg" role="group" aria-label="진단 평가체계">
        {options.map(({ id, label }) => <button key={id} type="button" className={`seg__btn ${diagnosisMode === id ? 'seg__btn--active' : ''}`} aria-label={id === 'current' ? '현행 방식으로 바꾸기' : undefined} aria-pressed={diagnosisMode === id} onClick={() => setChoice(id)}>{label}</button>)}
      </div>}

      <form className="content-panel diagnosis-form" aria-labelledby="diagnosis-input-title" onSubmit={submit} noValidate>
        <div className="shi-config__head">
          <SectionHeader id="diagnosis-input-title" title="지표 입력" description={`적용 평가체계: ${selectedLabel} · 곡선 ${settings.preset === 'cash-v2' ? '토성 보정 CND·문헌 적정범위' : settings.preset === 'nias-absolute' ? '그림 1 계단·문헌 선형' : stages.curve}${settings.preset ? '' : ` · 점수기준 ${stages.scoring}`} · 가중 ${stages.weighting} · 통합 ${stages.integration}. 결측값은 비웁니다. 값 한 행은 첫 지표 칸에, 열 이름+값 두 행은 어느 칸에나 붙여 넣습니다.`} />
          <div className="shi-select-actions">
            <button type="button" className="button button--secondary" onClick={reset}>초기화</button>
            <button type="button" className="button button--secondary" onClick={fillMedians}>예시값 채우기</button>
          </div>
        </div>

        {data.indicators.some((indicator) => indicator.key === 'bulk_density' && indicator.textureGroups) ? <div className="diagnosis-texture">
          <label htmlFor="diagnosis-texture">토성</label>
          <select id="diagnosis-texture" name="texture" value={texture} onChange={(event) => setTexture(event.target.value as SoilTexture | '')}>
            <option value="">{settings.preset === 'nias-v1' || settings.preset === 'nias-absolute' ? '모름 (그림 1 고정 경계)' : '모름 (전체 관측 분포 기준)'}</option>
            {TEXTURES.map(([key, korean, english]) => <option key={key} value={key}>{korean} ({english})</option>)}
          </select>
          {texture === 'clay' ? <label className="diagnosis-texture__clay">점토 함량
            <select value={clayClass} onChange={(event) => setClayClass(event.target.value as typeof clayClass)}>
              <option value="unknown">{settings.preset === 'nias-v1' || settings.preset === 'nias-absolute' ? '모름 (그림 1 고정 경계)' : '모름 (전체 관측 분포 기준)'}</option><option value="lte">45% 이하</option><option value="gt">45% 초과</option>
            </select>
          </label> : null}
        </div> : null}

        {DOMAIN_ORDER.map((domain) => {
          const items = data.indicators
            .map((ind, index) => ({ ind, index }))
            .filter(({ ind }) => ind.domain === domain)
          if (items.length === 0) return null
          const selectedItems = items.filter(({ index }) => settings.included[index])
          const inactiveItems = items.filter(({ index }) => !settings.included[index])
          return (
            <div className="shi-domain" key={domain}>
              <h3>{domainLabel(domain)}</h3>
              {selectedItems.length > 0 ? <div className="diagnosis-grid">{selectedItems.map(renderField)}</div> : null}
              {inactiveItems.length > 0 && (
                <details className="diagnosis-extra disc">
                  <summary>
                    <span className="disc__label">미선택 지표</span>
                    <span className="disc__value">{inactiveItems.length}개</span>
                    <DisclosureChevron />
                  </summary>
                  <div className="diagnosis-grid">{inactiveItems.map(renderField)}</div>
                </details>
              )}
            </div>
          )
        })}

        {partialPending && (
          <InlineNotice tone="warning">선택 지표 {selectedCount}개 중 {inputCount}개만 입력되어, 계산하면 입력 지표만 재가중한 부분 진단으로 표시됩니다.</InlineNotice>
        )}

        {pasteNote ? (
          <div className="mds-note">
            <p role="status">{pasteNote.summary}</p>
            {pasteNote.entries.length > 0 ? (
              <details className="diagnosis-paste-review">
                <summary>채운 지표·값 확인</summary>
                <ul>{pasteNote.entries.map((entry) => <li key={entry}>{entry}</li>)}</ul>
              </details>
            ) : null}
          </div>
        ) : null}
        {blocked ? (
          <p className="diagnosis-blocked" role="alert">물리적으로 불가능한 값을 넣은 칸이 있어 계산하지 않았습니다. 표시된 이유를 확인하고 고친 뒤 다시 계산하세요.</p>
        ) : null}

        <div className="diagnosis-submit">
          <button type="submit" className="button button--primary" disabled={inputCount === 0}>
            입력값 계산
          </button>
          <span className="diagnosis-submit__hint">입력 {inputCount}개 / 선택 지표 {stages.indicators}<span className="diagnosis-submit__enter"> · Enter로도 계산합니다</span></span>
        </div>
      </form>

      {evidence.status === 'error' && (
        <InlineNotice tone="warning">문헌 라이브러리를 불러오지 못해 단위·근거 라벨이 일부 생략됩니다. 진단 계산에는 영향이 없습니다.</InlineNotice>
      )}

      {submitted && !diagnosis.ok && (
        <InlineNotice tone="warning">{diagnosis.message}</InlineNotice>
      )}

      {submitted && diagnosis.ok && !result && (
        <section className="content-panel" aria-live="polite">
          <p className="shi-empty">입력한 값이 현재 선택 지표와 겹치지 않습니다. 선택 지표(3 점수화)에 값을 넣으면 진단이 계산됩니다.</p>
        </section>
      )}

      <div id="diagnosis-result-anchor" className="scroll-anchor" aria-hidden="true" />
      {result && (
        <>
          <section className="content-panel" aria-labelledby="diagnosis-summary-title">
            <SectionHeader id="diagnosis-summary-title" title="내 포장 요약"
              action={(
                <button type="button" className="fw-export__btn diagnosis-print" onClick={() => window.print()}>
                  <Printer size={16} aria-hidden="true" /> 인쇄·PDF
                </button>
              )} />
            <div className="diagnosis-overview">
              <div className="validation-metric diagnosis-overview__gauge">
                <span className="validation-metric__label">내 SHI</span>
                <ShiGauge shi={result.shi} gradeLabel={result.gradeLabel} gradeCuts={result.gradeCuts} />
                <span className="diagnosis-grade">
                  <span className={`shi-grade-dot ${GRADE_TONE[result.gradeLabel] ?? ''}`} aria-hidden="true" /> {result.gradeLabel}
                </span>
                <span className="validation-metric__hint">{selectedLabel} · 내 포장 지수</span>
                {submittedOutside.length > 0 && <p className="diagnosis-overview__warning">기준 자료 관측 범위 밖 입력 {submittedOutside.length}개: {submittedOutside.join(' · ')} · 단위와 값을 확인하세요.</p>}
              </div>
              <div className="validation-metric diagnosis-overview__dist">
                <div className="diagnosis-overview__head">
                  <span className="validation-metric__label" title="백분위 순위 = (내 SHI보다 낮은 포장 수 + 같은 포장 수의 ½) ÷ 기준 포장 수">기준분포 백분위</span>
                  <strong className="validation-metric__value">{result.percentile.toFixed(0)}%</strong>
                </div>
                <ShiDistribution
                  values={result.referenceIndices}
                  shi={result.shi}
                  referenceMean={result.referenceMean}
                  gradeCuts={result.gradeCuts}
                />
                <ul className="diagnosis-legend" aria-hidden="true">
                  <li><span className="diagnosis-swatch diagnosis-swatch--below" />내 포장 이하</li>
                  <li><span className="diagnosis-swatch diagnosis-swatch--mean" />기준분포 평균</li>
                </ul>
                <span className="validation-metric__hint">같은 방법으로 계산한 기준분포({result.referenceN.toLocaleString()}포장, 평균 {result.referenceMean.toFixed(1)}) 안의 위치입니다.</span>
              </div>
            </div>
            <p className="diagnosis-usage">{selectedLabel}{settings.preset && presetChoicesDiffer(settings) ? BUILTIN_FRAMEWORKS[settings.preset].choices?.differsNote : ''}{settings.preset === 'cash-v2' && !submittedTexture ? ' · 토성 미선택: 전체 분포 모수' : ''}</p>
            <p className="diagnosis-usage">
              <strong>사용 지표 {result.usedCount} / {result.selectedCount}</strong>
              {' · '}입력 {result.inputCount}개 · {result.partial ? '입력 지표만 재가중한 부분 진단' : '선택 지표를 모두 채운 전체 진단'}
              {result.ignoredInputCount > 0 ? ` · 미선택 지표 입력 ${result.ignoredInputCount}개는 제외` : ''}
            </p>
            {result.partial && (
              <StatusBadge tone="amber">부분 진단 · 입력 지표만 재가중</StatusBadge>
            )}
          </section>

          <section className="content-panel" aria-labelledby="diagnosis-domain-title">
            <SectionHeader
              id="diagnosis-domain-title"
              title="영역별 점수"
              description={result.domains[0]?.decomposable
                ? '영역 안 지표 가중치로 낸 가중 평균입니다. 내 SHI = Σ(영역 가중 × 영역 점수)로 정확히 나뉩니다.'
                : '이 통합 방법(Nemerow·면적법)은 영역으로 나눌 수 없어 영역 안 지표 점수의 균등 평균(참고값)입니다.'}
            />
            <div className="diagnosis-domains">
              {result.domains.length >= 3 && result.domains.every((d) => d.mine != null) ? (
                <DomainRadar domains={result.domains} gradeCuts={result.gradeCuts} />
              ) : null}
              <table className="data-table diagnosis-domain-table">
                <thead>
                  <tr>
                    <th scope="col">영역</th>
                    <th scope="col"><span className="diagnosis-swatch diagnosis-swatch--mine" aria-hidden="true" />내 포장</th>
                    <th scope="col"><span className="diagnosis-swatch diagnosis-swatch--ref" aria-hidden="true" />기준분포 평균</th>
                    <th scope="col">지표</th>
                    {result.domains[0]?.decomposable ? <th scope="col">가중</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {result.domains.map((d) => (
                    <tr key={d.domain}>
                      <th scope="row">{domainLabel(d.domain)}</th>
                      <td>{d.mine == null ? '—' : d.mine.toFixed(1)}</td>
                      <td>{d.reference == null ? '—' : d.reference.toFixed(1)}</td>
                      <td>{d.indicatorCount}개</td>
                      {d.decomposable ? <td>{d.weight == null ? '—' : `${Math.round(d.weight * 100)}%`}</td> : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {(settings.preset === 'nias-v1' || settings.preset === 'nias-absolute') && <section className="content-panel" aria-label={settings.preset === 'nias-v1' ? '지표별 계단 점수' : '지표별 점수'}><h2>{settings.preset === 'nias-v1' ? '지표별 계단 점수' : '지표별 점수'}</h2><ul className="diagnosis-step-list">{result.perIndicator.map((item) => <li key={item.key}><strong>{item.displayName}</strong> · {item.score.toFixed(0)}점 · {item.key === 'ec' && settings.preset === 'nias-absolute' ? '문헌 선형 · 2.0 dS/m 이하 만점' : item.key === 'bulk_density' && settings.niasChoices?.texture === 'nrcs' && hasUsableNrcsTexture(submittedTexture) ? 'NRCS 토성별 문헌 선형' : item.key === 'exchangeable_k' && settings.niasChoices?.potassium === 'optimum' ? '사이트 현행 적정범위 연속 함수' : stepBand(item.value, item.direction, item.spec)} {item.weak && <StatusBadge tone="amber">취약</StatusBadge>} {literatureNote(item) && <span className="diagnosis-literature-note">{literatureNote(item)}</span>}</li>)}</ul></section>}
          {settings.preset === 'cash-v2' && <section className="content-panel" aria-label="지표별 연속 점수"><h2>지표별 연속 점수</h2><ul className="diagnosis-step-list">{result.perIndicator.map((item) => <li key={item.key}><strong>{item.displayName}</strong> · {item.score.toFixed(1)}점 · {cashScoreLabel(item.key, settings.cashChoices ?? CASH_DEFAULT, submittedTexture)} {item.weak && <StatusBadge tone="amber">취약</StatusBadge>} {literatureNote(item) && <span className="diagnosis-literature-note">{literatureNote(item)}</span>}</li>)}</ul></section>}
          <section className="content-panel" aria-labelledby="diagnosis-constraint-title">
            <SectionHeader id="diagnosis-constraint-title" title="제약요인" description={`선택 평가체계의 취약 기준(${diagnosisWeakLabel(settings)})에 드는 지표입니다. 문헌 적정범위 안이면 관리 후보를 제시하지 않습니다.`} />
            {result.constraints.length === 0 ? (
              <p className="shi-empty">취약 기준({diagnosisWeakLabel(settings)})에 드는 지표가 없습니다.</p>
            ) : (
              <ol className="diagnosis-constraints">
                {result.constraints.map((constraint, ci) => {
                  const unit = units.get(constraint.key) ?? ''
                  const stepPreset = (settings.preset === 'nias-v1' || settings.preset === 'nias-absolute') && !(constraint.key === 'ec' && settings.preset === 'nias-absolute') && !(constraint.key === 'exchangeable_k' && settings.niasChoices?.potassium === 'optimum') && !(constraint.key === 'bulk_density' && settings.niasChoices?.texture === 'nrcs' && hasUsableNrcsTexture(submittedTexture))
                  return (
                    <li className="diagnosis-constraint" key={constraint.key}>
                      <div className="diagnosis-constraint__head">
                        <span className="diagnosis-constraint__name">{constraint.displayName}</span>
                        <span className="diagnosis-constraint__score">점수 {constraint.score.toFixed(0)}</span>
                      </div>
                      <div className="diagnosis-constraint__meta">
                        <StatusBadge tone={constraint.directionDiagnosis === 'high' ? 'red' : 'amber'}>
                          {stepPreset ? '선택한 취약 기준에 해당' : diagnosisText(constraint.direction, constraint.directionDiagnosis, constraint.spec.literature === true)}
                        </StatusBadge>
                        <span>입력 {compact(constraint.value)}{unit ? ` ${unit}` : ''}</span>
                        <span>{settings.preset === 'cash-v2' ? '동결 분포 모수·문헌 적정범위' : stepPreset ? (settings.niasChoices?.source === 'recalculated' || settings.niasChoices?.lower === 'symmetric' ? '선택한 고정 계단 경계' : '그림 1 고정 경계') : basisLabel(constraint.basis)}</span>
                        <span title="해당 지표 원값의 기준 자료 내 중간 순위(점수·SHI 백분위와 별개)">기준 자료 백분위 {Number.isFinite(constraint.rawPercentile) ? constraint.rawPercentile.toFixed(0) : '—'}</span>
                        <span className="diagnosis-constraint__ref">{settings.preset === 'cash-v2' ? '연속 점수(토성 보정 CND 또는 문헌 함수)' : stepPreset ? stepBand(constraint.value, constraint.direction, constraint.spec) : referenceText(constraint.direction, constraint.spec, unit, constraint.spec.literature === true, constraintCurve(constraint.key))}</span>
                        {literatureNote(constraint) && <span className="diagnosis-literature-note">{literatureNote(constraint)}</span>}
                      </div>
                      {canManage(constraint) && <ManagementCards constraint={constraint} refs={refs} shownBefore={shownBefore[ci]} />}
                    </li>
                  )
                })}
              </ol>
            )}
          </section>
          {result.referenceIndicators.length > 0 && <section className="content-panel" aria-labelledby="diagnosis-reference-title">
            <SectionHeader id="diagnosis-reference-title" title="점수가 낮은 순(참고)" description="취약 기준에는 들지 않습니다. 관리 후보는 제시하지 않습니다." />
            <ol className="diagnosis-reference-list">
              {result.referenceIndicators.map((item) => <li key={item.key}>
                <strong>{item.displayName}</strong> · 점수 {item.score.toFixed(0)} · 입력 {compact(item.value)}{units.get(item.key) ? ` ${units.get(item.key)}` : ''}
                {literatureNote(item) && <> · <span className="diagnosis-literature-note">{literatureNote(item)}</span></>}
              </li>)}
            </ol>
          </section>}
        </>
      )}

    </div>
  )
}
