import { PageHeader } from '../ui'
import {
  ArrowRight,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  FolderKanban,
  HardDrive,
  Library,
  Pencil,
  Trash2,
  Upload,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { WorkspacePageFrame } from '../components/WorkspaceLayout'
import { KNOWN_INDICATORS, PROVIDED_DATASETS } from '../workspace/catalog'
import {
  DatasetImportError,
  inspectLocalDatasetCsv,
  RECOMMENDED_COMPLETE_ROWS,
  type CustomIndicatorChoice,
  type DatasetImportErrorCode,
  type LocalImportResult,
} from '../workspace/csv-import'
import { DEFAULT_REDUNDANCY_THRESHOLD, GROUP_R2_THRESHOLD, REDUNDANCY_THRESHOLD_OPTIONS } from '../workspace/redundancy'
import { canonicalLocalDatasetContent, sha256Bytes, sha256Text } from '../workspace/hash'
import { useWorkspace } from '../workspace/WorkspaceContext'
import { inspectLocalDatasetXlsx } from '../workspace/xlsx-import'
import { decodeCsvBytes, type CsvTextEncoding } from '../workspace/text-decode'
import { datasetTemplateHeaders, downloadDatasetTemplateXlsx, landUseLabel } from '../workspace/dataset-template'
import { useStartFromDataset } from '../workspace/StartFromDataset'
import { AUXILIARY_ROLES, clearLocalAuxiliary, registerLocalAuxiliary, type AuxiliaryColumnSelection, type AuxiliaryRole } from '../workspace/auxiliary'
import type { IndicatorDirection, IndicatorDomain, WorkspaceDataset } from '../workspace/types'
import { useDeleteProject } from '../workspace/use-delete-project'
import { useRenameProject } from '../workspace/use-rename-project'
import { lastProjectStageLabel } from '../workspace/project-entry'
import type { SoilSystem } from '../context/SoilSystemContext'
import { DisclosureChevron } from '../components/DisclosureChevron'
import { useSiteDialog } from '../components/SiteDialog'

function WorkspaceHeading({ title, description, action }: { title: string; description?: string; action?: React.ReactNode }) {
  return <PageHeader title={title} description={description} actions={action} />
}

function EmptyWorkspace({ title, description, action }: { title: string; description: string; action?: React.ReactNode }) {
  return (
    <section className="workspace-empty">
      <Database size={25} aria-hidden="true" />
      <div><h2>{title}</h2><p>{description}</p></div>
      {action}
    </section>
  )
}

function datasetSummary(dataset: WorkspaceDataset): string {
  const source = dataset.kind === 'provided' ? '제공 자료' : '내 자료'
  const indicators = dataset.kind === 'provided' ? dataset.indicatorCount : dataset.indicatorKeys.length
  return `${source} · ${dataset.completeRows.toLocaleString('ko-KR')}포장 · 지표 ${indicators}`
}

/** 프로젝트 목록 — 예전 '홈'과 '분석 프로젝트'를 합쳤다. 누르면 마지막에 보던 단계가 열린다. */
export function WorkspaceHomePage() {
  const { projects, datasetById } = useWorkspace()
  const sameDayCounts = new Map<string, number>()
  for (const project of projects) {
    const day = new Date(project.updatedAt).toLocaleDateString('ko-KR')
    sameDayCounts.set(day, (sameDayCounts.get(day) ?? 0) + 1)
  }
  const { deleteProject, error, dialog: deleteDialog } = useDeleteProject()
  const { renameProject, error: renameError, dialog: renameDialog } = useRenameProject()
  return (
    <WorkspacePageFrame>
      <WorkspaceHeading
        title="프로젝트"
      />
      {error || renameError ? <p className="form-error" role="alert">{error ?? renameError}</p> : null}
      {deleteDialog}{renameDialog}
      {projects.length === 0 ? (
        <EmptyWorkspace
          title="아직 만든 프로젝트가 없습니다"
          description="파일을 올리거나 제공 자료로 시작합니다."
          action={<Link className="button button--primary" to="/new">새 분석</Link>}
        />
      ) : (
        <ul className="project-rows" aria-label="프로젝트 목록">
          {projects.map((project) => {
            const dataset = datasetById(project.datasetId)
            return (
              <li key={project.id}>
                <Link to={`/projects/${project.id}`} className="project-row">
                  <FolderKanban size={18} aria-hidden="true" />
                  <span className="project-row__main">
                    <strong title={project.name}>{project.name}</strong>
                    <small>{dataset ? datasetSummary(dataset) : '연결 자료 없음'}</small>
                  </span>
                  <span className="project-row__stage">{lastProjectStageLabel(project.id)}</span>
                  <span className="project-row__date">{new Date(project.updatedAt).toLocaleDateString('ko-KR')}{(sameDayCounts.get(new Date(project.updatedAt).toLocaleDateString('ko-KR')) ?? 0) > 1 ? ` ${new Date(project.updatedAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })}` : ''}</span>
                  <ArrowRight size={17} aria-hidden="true" />
                </Link>
                <button
                  type="button"
                  className="project-row__delete project-row__rename"
                  aria-label={`${project.name} 이름 바꾸기`}
                  title="이름 바꾸기"
                  onClick={() => { void renameProject(project) }}
                >
                  <Pencil size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="project-row__delete"
                  aria-label={`${project.name} 삭제`}
                  title="프로젝트 삭제"
                  onClick={() => { void deleteProject(project) }}
                >
                  <Trash2 size={16} aria-hidden="true" />
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </WorkspacePageFrame>
  )
}

/** 자료 관리 — 이 브라우저에 올린 내 파일만. 제공 자료는 새 분석에서 고른다. */
async function readBytes(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') return file.arrayBuffer()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error ?? new Error('파일을 읽지 못했습니다.'))
    reader.onload = () => resolve(reader.result as ArrayBuffer)
    reader.readAsArrayBuffer(file)
  })
}

function RedundancyReview({ result, threshold, disabled, onThreshold, onToggle }: {
  result: LocalImportResult
  threshold: number
  disabled: boolean
  onThreshold: (threshold: number) => void
  onToggle: (key: string, exclude: boolean) => void
}) {
  const { dataset, preview } = result
  const nameOf = new Map(dataset.indicators.map((indicator) => [indicator.key, indicator.displayName]))
  const excluded = new Set(dataset.mdsExcluded.map((entry) => entry.key))
  const groups = preview.redundancy.groups ?? []
  return (
    <fieldset className="redundancy-review" disabled={disabled}>
      <legend>중복 지표 점검</legend>
      <div className="redundancy-review__head">
        <p>
          {preview.redundancy.pairs.length === 0 && groups.length === 0
            ? `상관계수 |r| ${threshold} 이상인 중복 지표가 없습니다. 올린 지표를 모두 씁니다.`
            : [
                preview.redundancy.pairs.length > 0 ? `상관계수 |r| ${threshold} 이상인 쌍 ${preview.redundancy.pairs.length}개` : null,
                groups.length > 0 ? `합(또는 조합)이 거의 일정한 묶음 ${groups.length}개` : null,
              ].filter(Boolean).join('와 ') + '를 찾았습니다. 함께 넣으면 같은 정보가 이중으로 반영되므로 하나를 제외하도록 제안합니다. 연구자가 바꿀 수 있습니다.'}
        </p>
        <label><span>기준</span><select value={threshold} onChange={(event) => onThreshold(Number(event.target.value))}>{REDUNDANCY_THRESHOLD_OPTIONS.map((value) => <option key={value} value={value}>|r| ≥ {value}</option>)}</select></label>
      </div>
      {preview.redundancy.pairs.length > 0 ? (
        <ul>
          {preview.redundancy.pairs.map((pair) => (
            <li key={`${pair.a}:${pair.b}`}>
              <span className="redundancy-review__pair">{nameOf.get(pair.a)} ↔ {nameOf.get(pair.b)} <small>r = {pair.r.toFixed(3)}</small></span>
              <span className="redundancy-review__choice">
                {[pair.a, pair.b].map((key) => (
                  <label key={key}><input type="checkbox" checked={excluded.has(key)} onChange={(event) => onToggle(key, event.target.checked)} /><span>{nameOf.get(key)} 빼기</span></label>
                ))}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {groups.length > 0 ? (
        <ul aria-label="묶음 겹침">
          {groups.map((group) => (
            <li key={group.members.join(':')}>
              <span className="redundancy-review__pair">
                {group.members.map((key) => nameOf.get(key)).join(' + ')}
                <small> 한 지표가 나머지로 R² ≥ {GROUP_R2_THRESHOLD} 설명됨</small>
              </span>
              <span className="redundancy-review__choice">
                {group.members.map((key, index) => (group.memberR2[index] >= GROUP_R2_THRESHOLD ? (
                  <label key={key}><input type="checkbox" checked={excluded.has(key)} onChange={(event) => onToggle(key, event.target.checked)} /><span>{nameOf.get(key)} 빼기</span></label>
                ) : null))}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {dataset.mdsExcluded.length > 0 ? <p className="mds-note">올린 지표 {dataset.indicators.length}개 → 분석 지표 {dataset.indicators.length - dataset.mdsExcluded.length}개. 뺀 지표도 분포 확인 화면에서는 볼 수 있습니다.</p> : null}
    </fieldset>
  )
}

type UploadSource = { kind: 'csv'; text: string } | { kind: 'xlsx'; bytes: ArrayBuffer }

interface InspectSettings {
  landUse?: SoilSystem
  custom: CustomIndicatorChoice[]
  excludedKeys: string[] | null
  threshold: number
  auxiliary: AuxiliaryColumnSelection
}

/** 개인정보로 보이는 열 이름(안내용 — 비식별 보증이 아니다, AGENTS.md 데이터 규칙). 10-13 UX 점검 P7. */
const PERSONAL_COLUMN = /농가|농업인|성명|이름|대표자|주소|전화|연락처|휴대|핸드폰|생년|주민|이메일|e-?mail|phone|address|owner|farmer|^name$/i

const POSITION_DETAIL_CODES = new Set<DatasetImportErrorCode>(['invalid_numeric_value', 'value_out_of_range', 'invalid_header', 'invalid_csv_syntax', 'constant_indicators', 'too_few_complete_rows'])

const AUXILIARY_LABEL: Record<AuxiliaryRole, string> = {
  crop: '작물·품목', yield: '생산량', yieldUnit: '생산량 단위', certificationYear: '인증연도', harvestYear: '수확·조사연도',
  organicMaterial: '유기물 자재', inputAmount: '투입량', tillage: '경운', cover: '피복', rotation: '윤작',
}

/** 자동 인식된 열만 한 줄에 확인한다. 선택 폼 없이 해제·자동 인식 복원만 제공한다. */
function AuxiliaryColumnsReview({ result, disabled, disabledRoles, onChoose, onRestore }: {
  result: LocalImportResult
  disabled: boolean
  disabledRoles: number
  onChoose: (role: AuxiliaryRole, column: string | null) => void
  onRestore: () => void
}) {
  const selected = AUXILIARY_ROLES.filter((role) => result.preview.auxiliaryColumns[role])
  if (!selected.length && disabledRoles === 0) return null
  return <div className="auxiliary-review" role="group" aria-label="자동 인식된 보조 열" tabIndex={0}>
    <strong>보조 열</strong>
    <span className="auxiliary-review__hint">점수에서 제외 · 현재 탭에서만 검증</span>
    {selected.map((role) => <button key={role} type="button" disabled={disabled} className="auxiliary-review__chip"
      aria-label={`${AUXILIARY_LABEL[role]} 보조 열 해제`} onClick={() => onChoose(role, null)}>
      {AUXILIARY_LABEL[role]}: {result.preview.auxiliaryColumns[role]} <span aria-hidden="true">×</span>
    </button>)}
    {disabledRoles > 0 ? <button type="button" className="auxiliary-review__chip" disabled={disabled} onClick={onRestore}>해제 {disabledRoles}개 · 자동 인식 복원</button> : null}
  </div>
}

const DOMAIN_LABEL: Record<IndicatorDomain, string> = { physical: '물리성', chemical: '화학성', biological: '생물성' }
const DIRECTION_LABEL: Record<IndicatorDirection, string> = { more: '높을수록 좋음', less: '낮을수록 좋음', optimum: '적정 범위' }

export function NewAnalysisPage() {
  const inputRef = useRef<HTMLInputElement>(null)
  const fileReadId = useRef(0)
  const navigate = useNavigate()
  const { createLocalDatasetProject, localDatasets, providedDatasets, removeLocalDataset } = useWorkspace()
  const { start, dialog, error: startError } = useStartFromDataset()
  const [removeError, setRemoveError] = useState<string | null>(null)
  const { confirm: confirmDelete, dialog: removeDialog } = useSiteDialog()
  const removeDataset = async (datasetId: string, name: string) => {
    if (!await confirmDelete(`“${name}” 자료와 이 자료로 만든 프로젝트를 삭제할까요?`, '자료와 이 자료로 만든 프로젝트를 함께 삭제합니다.')) return
    setRemoveError(null)
    try {
      await removeLocalDataset(datasetId)
      clearLocalAuxiliary(datasetId)
    } catch (reason) {
      setRemoveError(reason instanceof Error ? reason.message : '자료를 삭제하지 못했습니다.')
    }
  }
  // 도구 안내의 '파일 고르기'는 ?upload=1로 와서 파일 확인을 바로 연다.
  const [searchParams] = useSearchParams()
  const [uploadOpen, setUploadOpen] = useState(() => searchParams.get('upload') === '1')
  const [source, setSource] = useState<UploadSource | null>(null)
  const [rawSourceSha256, setRawSourceSha256] = useState<string | null>(null)
  const [fileName, setFileName] = useState('')
  const [settings, setSettings] = useState<InspectSettings>({ custom: [], excludedKeys: null, threshold: DEFAULT_REDUNDANCY_THRESHOLD, auxiliary: {} })
  const [result, setResult] = useState<LocalImportResult | null>(null)
  const [customCandidates, setCustomCandidates] = useState<string[]>([])
  const [datasetName, setDatasetName] = useState('')
  const [projectName, setProjectName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [importErrorCode, setImportErrorCode] = useState<string | null>(null)
  const [errorDetails, setErrorDetails] = useState<string[]>([])
  const [textEncoding, setTextEncoding] = useState<CsvTextEncoding | null>(null)
  const [dragging, setDragging] = useState(false)
  const [independenceConfirmed, setIndependenceConfirmed] = useState(false)
  const [measurementMethodConfirmed, setMeasurementMethodConfirmed] = useState(false)
  const [saving, setSaving] = useState(false)
  const parsed = result?.dataset ?? null

  useEffect(() => () => { fileReadId.current += 1 }, [])

  const inspect = (nextSource: UploadSource, name: string, next: InspectSettings) => {
    setSettings(next)
    setError(null)
    setImportErrorCode(null)
    setErrorDetails([])
    const options = {
      fileName: name,
      landUse: next.landUse,
      customIndicators: next.custom,
      mdsExcludedKeys: next.excludedKeys ?? undefined,
      redundancyThreshold: next.threshold,
      auxiliaryColumns: next.auxiliary,
    }
    try {
      const inspected = nextSource.kind === 'csv'
        ? inspectLocalDatasetCsv(nextSource.text, options)
        : inspectLocalDatasetXlsx(nextSource.bytes, options)
      setResult(inspected)
      setCustomCandidates(inspected.preview.customCandidates)
      setSettings({ ...next, landUse: inspected.dataset.landUse })
      const baseName = name.replace(/\.[^.]+$/, '') || '내 토양 데이터'
      setDatasetName((current) => current || baseName)
      setProjectName((current) => current || `${baseName} 분석`)
    } catch (reason) {
      setResult(null)
      if (reason instanceof DatasetImportError) {
        setError(reason.message)
        setImportErrorCode(reason.code)
        // 위치(행·열·지표 이름)만 담은 오류의 세부만 보인다. 토지이용 값처럼 파일 칸 값을 담은 세부는 화면에 옮기지 않는다.
        setErrorDetails(POSITION_DETAIL_CODES.has(reason.code) ? (reason.details ?? []) : [])
      } else {
        setError(reason instanceof Error ? reason.message : '파일을 해석하지 못했습니다.')
      }
    }
  }

  const reinspect = (patch: Partial<InspectSettings>) => {
    if (!source) return
    inspect(source, fileName, { ...settings, ...patch })
  }

  const chooseLandUse = (landUse: SoilSystem) => reinspect({ landUse, excludedKeys: null })

  const toggleCustom = (column: string, on: boolean) => {
    const custom = on
      ? [...settings.custom, { column, domain: 'chemical' as IndicatorDomain, direction: 'more' as IndicatorDirection }]
      : settings.custom.filter((choice) => choice.column !== column)
    reinspect({ custom, excludedKeys: null })
  }

  const updateCustom = (column: string, patch: Partial<CustomIndicatorChoice>) => {
    reinspect({ custom: settings.custom.map((choice) => choice.column === column ? { ...choice, ...patch } : choice) })
  }

  // 보조 열로 고른 열은 지표로 쓰지 않는다. 지표로 추가해 둔 열이면 지표에서 뺀다.
  const chooseAuxiliary = (role: AuxiliaryRole, column: string | null) => {
    const custom = column ? settings.custom.filter((choice) => choice.column !== column) : settings.custom
    reinspect({
      auxiliary: { ...settings.auxiliary, [role]: column },
      ...(custom.length !== settings.custom.length ? { custom, excludedKeys: null } : {}),
    })
  }

  const toggleExcluded = (key: string, exclude: boolean) => {
    // 화면에 보이는 것(검증된 제외 목록)에서 시작한다. 한 짝·묶음에서는 하나만 뺄 수 있으므로, 새로 빼는 지표와
    // 같은 짝·묶음에 든 다른 지표는 빼기를 푼다(라디오처럼) — 둘 다 고른 채 둘 다 거부되어 아무것도 못 빼는 교착을 막는다.
    const current = result?.dataset.mdsExcluded.map((entry) => entry.key) ?? settings.excludedKeys ?? []
    if (!exclude) {
      reinspect({ excludedKeys: current.filter((item) => item !== key) })
      return
    }
    const redundancy = result?.preview.redundancy
    const siblings = new Set<string>([
      ...(redundancy?.pairs ?? []).filter((pair) => pair.a === key || pair.b === key).map((pair) => (pair.a === key ? pair.b : pair.a)),
      ...(redundancy?.groups ?? []).filter((group) => group.members.includes(key)).flatMap((group) => group.members.filter((member) => member !== key)),
    ])
    reinspect({ excludedKeys: [...current.filter((item) => item !== key && !siblings.has(item)), key] })
  }

  const onFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (file) void handleFile(file)
  }

  const handleFile = async (file: File) => {
    const readId = fileReadId.current + 1
    fileReadId.current = readId
    setError(null)
    setImportErrorCode(null)
    setErrorDetails([])
    setTextEncoding(null)
    setResult(null)
    setCustomCandidates([])
    setSource(null)
    setFileName(file.name)
    setDatasetName('')
    setProjectName('')
    setIndependenceConfirmed(false)
    setMeasurementMethodConfirmed(false)
    setRawSourceSha256(null)
    const fresh: InspectSettings = { custom: [], excludedKeys: null, threshold: DEFAULT_REDUNDANCY_THRESHOLD, auxiliary: {} }
    setSettings(fresh)
    const extension = file.name.split('.').pop()?.toLocaleLowerCase('ko-KR') ?? ''
    const isExcel = extension === 'xlsx' || extension === 'xlsm' || extension === 'xls'
    if (file.size > (isExcel ? 5 : 2) * 1024 * 1024) {
      setError(isExcel ? '엑셀 파일은 5MB 이하만 처리할 수 있습니다.' : 'CSV 파일은 2MB 이하만 처리할 수 있습니다.')
      return
    }
    try {
      if (extension === 'xls') {
        setError('오래된 .xls 형식은 브라우저에서 안전하게 읽지 않습니다. 엑셀에서 .xlsx 또는 CSV UTF-8로 저장한 뒤 올려 주세요.')
        setImportErrorCode('invalid_spreadsheet')
        return
      }
      if (extension === 'xlsx' || extension === 'xlsm') {
        const bytes = await readBytes(file)
        const sourceSha256 = await sha256Bytes(bytes)
        if (readId !== fileReadId.current) return
        const next: UploadSource = { kind: 'xlsx', bytes }
        setSource(next)
        setRawSourceSha256(sourceSha256)
        inspect(next, file.name, fresh)
        return
      }
      const bytes = await readBytes(file)
      const sourceSha256 = await sha256Bytes(bytes)
      if (readId !== fileReadId.current) return
      // 한국어 엑셀 기본 CSV(CP949)·유니코드 텍스트(UTF-16)도 읽는다 — UTF-8로만 읽으면 한글 열 이름이 깨져 지표를 못 알아본다.
      const decoded = decodeCsvBytes(bytes)
      setTextEncoding(decoded.encoding)
      const next: UploadSource = { kind: 'csv', text: decoded.text }
      setSource(next)
      setRawSourceSha256(sourceSha256)
      inspect(next, file.name, fresh)
    } catch (reason) {
      if (readId !== fileReadId.current) return
      setError(reason instanceof Error ? reason.message : '파일을 읽지 못했습니다.')
      if (reason instanceof DatasetImportError) setImportErrorCode(reason.code)
    }
  }

  // 끌어다 놓기: 업로드 패널과 '파일 올리기' 카드 어디에 놓아도 된다. 파일이 아닌 것(글자 등)은 무시한다.
  const hasFiles = (event: DragEvent) => [...event.dataTransfer.types].includes('Files')
  const onDragOver = (event: DragEvent) => {
    if (!hasFiles(event) || saving) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    if (!dragging) setDragging(true)
  }
  const onDragLeave = (event: DragEvent) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
    setDragging(false)
  }
  const onDrop = (event: DragEvent) => {
    if (!hasFiles(event)) return
    event.preventDefault()
    setDragging(false)
    if (saving) return
    const files = [...event.dataTransfer.files]
    if (files.length === 0) return
    setUploadOpen(true)
    if (files.length > 1) {
      setError(`파일은 한 번에 하나만 올릴 수 있습니다. 놓은 ${files.length}개 중 하나를 골라 다시 놓아 주세요.`)
      return
    }
    void handleFile(files[0])
  }
  // 놓을 곳 밖에 떨어뜨린 파일을 브라우저가 열어 화면을 떠나지 않게 한다(이 화면에 있는 동안만).
  useEffect(() => {
    const block = (event: globalThis.DragEvent) => {
      if (event.dataTransfer && [...event.dataTransfer.types].includes('Files')) event.preventDefault()
    }
    window.addEventListener('dragover', block)
    window.addEventListener('drop', block)
    return () => {
      window.removeEventListener('dragover', block)
      window.removeEventListener('drop', block)
    }
  }, [])

  const save = async () => {
    if (!parsed || !rawSourceSha256 || !independenceConfirmed) return
    const saveId = fileReadId.current
    const parsedSnapshot = parsed
    const auxiliarySnapshot = result?.auxiliary ?? null
    const datasetNameSnapshot = datasetName
    const projectNameSnapshot = projectName
    const sourceShaSnapshot = rawSourceSha256
    const methodConfirmedSnapshot = measurementMethodConfirmed
    setSaving(true)
    setError(null)
    try {
      const referenceContentSha256 = PROVIDED_DATASETS.find((dataset) => dataset.landUse === parsedSnapshot.landUse)?.referenceContentSha256
      if (!referenceContentSha256) throw new Error('현재 논·밭 기준 아티팩트를 찾을 수 없습니다.')
      const contentSha = await sha256Text(canonicalLocalDatasetContent({
        landUse: parsedSnapshot.landUse,
        referenceContentSha256,
        indicatorKeys: parsedSnapshot.indicatorKeys,
        values: parsedSnapshot.values,
        regions: parsedSnapshot.regions,
        analysisUnit: 'independent_plot_row',
        indicators: parsedSnapshot.indicators,
        mdsExcluded: parsedSnapshot.mdsExcluded,
        measurementMethodConfirmed: methodConfirmedSnapshot,
        ...(parsedSnapshot.textures ? { textures: parsedSnapshot.textures } : {}),
      }))
      if (saveId !== fileReadId.current) return
      const { dataset, project } = await createLocalDatasetProject(
        parsedSnapshot,
        datasetNameSnapshot,
        projectNameSnapshot,
        sourceShaSnapshot,
        contentSha,
        methodConfirmedSnapshot,
        () => saveId === fileReadId.current,
      )
      if (saveId !== fileReadId.current) return
      // 보조 열은 데이터셋 기록과 따로 이 탭의 메모리에만 묶는다(새로고침하면 사라짐).
      registerLocalAuxiliary(dataset.id, auxiliarySnapshot, dataset)
      navigate(`/projects/${project.id}`)
    } catch (reason) {
      if (saveId !== fileReadId.current) return
      setError(reason instanceof Error ? reason.message : '분석을 만들지 못했습니다.')
    } finally {
      setSaving(false)
    }
  }

  const templateHeaders = useMemo(() => ({
    upland: datasetTemplateHeaders('upland'),
    paddy: datasetTemplateHeaders('paddy'),
  }), [])

  return (
    <WorkspacePageFrame>
      <WorkspaceHeading title="새 분석" />
      {startError || removeError ? <p className="form-error" role="alert">{startError ?? removeError}</p> : null}
      <div className="new-analysis-grid">
        <button type="button" className={`source-choice source-choice--primary${dragging && !uploadOpen ? ' is-dragging' : ''}`} aria-expanded={uploadOpen}
          onClick={() => { setUploadOpen(true); window.setTimeout(() => inputRef.current?.focus(), 0) }}
          onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
          <span><Upload size={22} aria-hidden="true" /></span><div><strong>파일 올리기</strong><p>엑셀·CSV. 측정한 지표만 있어도 됩니다.<span className="drop-only"> 파일을 여기에 끌어다 놓아도 됩니다.</span></p></div><ArrowRight size={18} aria-hidden="true" />
        </button>
        <div className="source-choice source-choice--group">
          <span><Library size={22} aria-hidden="true" /></span>
          <div>
            <strong>제공 자료</strong>
            <p>전국 8개 권역 유기농 포장 자료</p>
            <ul className="source-choice__options">
              {providedDatasets.map((dataset) => (
                <li key={dataset.id}><button type="button" className="button button--secondary" onClick={() => start(dataset.id, dataset.name)}>{landUseLabel(dataset.landUse)} · {dataset.completeRows.toLocaleString('ko-KR')}포장<span className="sr-only"> — {dataset.name}로 시작</span></button></li>
              ))}
            </ul>
          </div>
        </div>
      </div>
      {dialog}{removeDialog}

      {localDatasets.length > 0 ? (
        <section className="my-datasets" aria-labelledby="my-datasets-title">
          <h2 id="my-datasets-title">내가 올린 자료</h2>
          <p>프로젝트와 설정은 이 브라우저에만 저장됩니다. 브라우저 자료를 지우면 사라지고 다른 기기에서는 보이지 않습니다.</p>
          <div className="project-library">
            {localDatasets.map((dataset) => (
              <article className="project-library__card" key={dataset.id}>
                <div className="project-library__icon"><HardDrive size={20} aria-hidden="true" /></div>
                <div><h3>{dataset.name}</h3><p>{dataset.fileName}</p><span>지표 {dataset.indicatorKeys.length} · 완전사례 {dataset.completeRows.toLocaleString('ko-KR')} · 제외 {dataset.excludedRows.toLocaleString('ko-KR')}</span></div>
                <div className="project-library__actions">
                  <button type="button" className="button button--secondary" onClick={() => start(dataset.id, dataset.name)}>분석 열기</button>
                  <button type="button" className="button button--danger" aria-label={`${dataset.name} 삭제`} onClick={() => removeDataset(dataset.id, dataset.name)}><Trash2 size={16} aria-hidden="true" /> 삭제</button>
                </div>
              </article>
            ))}
          </div>
        </section>
      ) : null}

      {uploadOpen ? (
        <section className={`upload-panel${dragging ? ' is-dragging' : ''}`} aria-labelledby="upload-panel-title"
          onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
          <div className="upload-panel__head"><div><h2 id="upload-panel-title">엑셀/CSV 확인</h2><p>엑셀·CSV · 완전사례(결측 없는 행) 10개 이상(30개 이상 권장) · 첫 행은 지표명</p></div><FileSpreadsheet size={23} aria-hidden="true" /></div>
          <label className="file-field"><span>파일 선택</span><input ref={inputRef} type="file" accept=".xlsx,.xlsm,.xls,.csv,.tsv,.txt,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={saving} onChange={onFile} /></label>
          <p className="mds-note">올린 파일은 이 브라우저 안에서만 계산하며 서버로 전송하지 않습니다.</p>
          <p className="file-drop-hint drop-only" aria-hidden="true">{dragging ? '여기에 놓으면 바로 확인합니다' : '또는 파일을 이 상자에 끌어다 놓으세요'}</p>
          {fileName ? <p className="file-drop-hint">확인한 파일: <strong>{fileName}</strong></p> : null}
          {/* 양식 받기: 네 개를 같은 모양 단추로(XLSX는 단추, CSV는 내려받기 링크지만 겉모양은 같다). */}
          <div className="upload-templates" role="group" aria-labelledby="upload-templates-label">
            <span id="upload-templates-label" className="upload-templates__label">양식 받기</span>
            <div className="upload-templates__items">
              <button type="button" className="button button--quiet button--sm" onClick={() => downloadDatasetTemplateXlsx('upland')}><Download size={14} aria-hidden="true" />밭 XLSX 양식</button>
              <a className="button button--quiet button--sm" href={`data:text/csv;charset=utf-8,${encodeURIComponent(`\uFEFF${templateHeaders.upland.join(',')}\n`)}`} download="토양건강성-밭-양식.csv"><Download size={14} aria-hidden="true" />밭 CSV UTF-8</a>
              <button type="button" className="button button--quiet button--sm" onClick={() => downloadDatasetTemplateXlsx('paddy')}><Download size={14} aria-hidden="true" />논 XLSX 양식</button>
              <a className="button button--quiet button--sm" href={`data:text/csv;charset=utf-8,${encodeURIComponent(`\uFEFF${templateHeaders.paddy.join(',')}\n`)}`} download="토양건강성-논-양식.csv"><Download size={14} aria-hidden="true" />논 CSV UTF-8</a>
            </div>
          </div>

          <details className="upload-known disc">
            <summary>
              <span className="disc__label">인식하는 지표명 · 일부만 있어도 됩니다</span>
              <span className="disc__value">{KNOWN_INDICATORS.length}개</span>
              <DisclosureChevron />
            </summary>
            <p>{KNOWN_INDICATORS.map((indicator) => indicator.displayName).join(' · ')}</p>
          </details>

          {error ? (
            <div className="form-error" role="alert">
              <p>{error}</p>
              {errorDetails.length > 0 ? (
                <ul className="form-error__details" aria-label="확인할 곳">
                  {errorDetails.slice(0, 8).map((detail) => <li key={detail}>{detail}</li>)}
                  {errorDetails.length > 8 ? <li>그 밖에 {(errorDetails.length - 8).toLocaleString('ko-KR')}곳</li> : null}
                </ul>
              ) : null}
            </div>
          ) : null}
          {source && !parsed && importErrorCode === 'land_use_required' ? (
            <fieldset className="land-use-choice" disabled={saving}><legend>이 파일의 토지이용</legend><p>파일에서 확정하지 못한 경우에만 한 번 선택합니다.</p><div><button type="button" aria-pressed={settings.landUse === 'upland'} onClick={() => chooseLandUse('upland')}>밭 자료</button><button type="button" aria-pressed={settings.landUse === 'paddy'} onClick={() => chooseLandUse('paddy')}>논 자료</button></div></fieldset>
          ) : null}

          {source && customCandidates.length > 0 && (parsed || importErrorCode === 'no_indicators' || importErrorCode === 'too_few_complete_rows' || importErrorCode === 'constant_indicators' || importErrorCode === 'invalid_custom_indicator') ? (
            <fieldset className="custom-indicators" disabled={saving}>
              <legend>지표로 추가할 수 있는 숫자 열 {customCandidates.length}개</legend>
              <p>목록에 없는 측정값도 지표로 쓸 수 있습니다. 영역과 방향은 점수 계산에 그대로 쓰이니 꼭 확인해 주세요.</p>
              <ul>
                {customCandidates.map((column) => {
                  const choice = settings.custom.find((item) => item.column === column)
                  return (
                    <li key={column}>
                      <label className="custom-indicators__toggle"><input type="checkbox" checked={Boolean(choice)} onChange={(event) => toggleCustom(column, event.target.checked)} /><span>{column}</span></label>
                      {choice ? (
                        <span className="custom-indicators__fields">
                          <label><span className="sr-only">{column} 영역</span><select value={choice.domain} onChange={(event) => updateCustom(column, { domain: event.target.value as IndicatorDomain })}>{(Object.keys(DOMAIN_LABEL) as IndicatorDomain[]).map((domain) => <option key={domain} value={domain}>{DOMAIN_LABEL[domain]}</option>)}</select></label>
                          <label><span className="sr-only">{column} 방향</span><select value={choice.direction} onChange={(event) => updateCustom(column, { direction: event.target.value as IndicatorDirection })}>{(Object.keys(DIRECTION_LABEL) as IndicatorDirection[]).map((direction) => <option key={direction} value={direction}>{DIRECTION_LABEL[direction]}</option>)}</select></label>
                        </span>
                      ) : null}
                    </li>
                  )
                })}
              </ul>
            </fieldset>
          ) : null}

          {parsed && result ? (
            <div className="upload-preview">
              <div className="upload-preview__status"><CheckCircle2 size={20} aria-hidden="true" /><div><strong>분석 가능한 파일입니다</strong><span>완전사례 {parsed.completeRows.toLocaleString('ko-KR')} · 제외 {parsed.excludedRows.toLocaleString('ko-KR')}</span></div></div>
              {result.preview.sheetName ? <p className="mds-note">읽은 시트: {result.preview.sheetName}</p> : null}
              {result.preview.valueWarnings.some((warning) => warning.impossible.length > 0) ? <p className="mds-note mds-note--warn">제외 {parsed.excludedRows}행 · 불가능한 값({result.preview.valueWarnings.flatMap((warning) => warning.impossible.map((line) => `${line}행 ${warning.name}`)).join(' · ')})</p> : null}
              {result.preview.valueWarnings.length > 0 ? (
                <ul className="upload-warnings" aria-label="측정값 점검">
                  {result.preview.valueWarnings.flatMap((warning) => {
                    const rows = (lines: number[]) => `${lines.slice(0, 8).map((line) => `${line}행`).join(' · ')}${lines.length > 8 ? ' 외' : ''}`
                    return [
                      warning.impossible.length > 0 ? <li key={`${warning.name}-impossible`} className="upload-warnings__item upload-warnings__item--strong">{warning.name}: 물리적으로 불가능한 값 {warning.impossible.length}칸 ({rows(warning.impossible)})</li> : null,
                      warning.outside.length > 0 ? <li key={`${warning.name}-outside`} className="upload-warnings__item">{warning.name}: 제공 자료 관측 범위 밖 {warning.outside.length}칸 ({rows(warning.outside)})</li> : null,
                    ]
                  })}
                </ul>
              ) : null}
              {result.preview.unitWarnings.map((warning) => <p key={warning.name} className="mds-note mds-note--warn" role="note">{warning.name}: 열 이름의 단위 {warning.found}는 기준 단위 {warning.expected}와 다릅니다. 값은 변환하지 않았습니다.</p>)}
              <dl><div><dt>원자료 행</dt><dd>{parsed.totalRows.toLocaleString('ko-KR')}</dd></div><div><dt>분석 행</dt><dd>{parsed.completeRows.toLocaleString('ko-KR')}</dd></div><div><dt>권역</dt><dd>{parsed.regionCount}</dd></div><div><dt>올린 지표</dt><dd>{parsed.indicators.length}</dd></div></dl>
              <p className="upload-indicators"><strong>분석에 쓸 지표 {parsed.indicators.length - parsed.mdsExcluded.length}개</strong> · {parsed.indicators.filter((indicator) => !parsed.mdsExcluded.some((entry) => entry.key === indicator.key)).map((indicator) => indicator.displayName).join(' · ')}</p>
              {textEncoding === 'cp949' || textEncoding === 'utf-16' || result.preview.skippedLeadingRows > 0 || result.preview.unitRowSkipped ? (
                <p className="mds-note">
                  {[
                    textEncoding === 'cp949' ? '한국어 엑셀 CSV(CP949)로 읽었습니다' : textEncoding === 'utf-16' ? '유니코드 텍스트(UTF-16)로 읽었습니다' : null,
                    result.preview.skippedLeadingRows > 0 ? `맨 위 제목 줄 ${result.preview.skippedLeadingRows}개를 건너뛰고 ${result.preview.skippedLeadingRows + 1}행을 열 이름으로 썼습니다` : null,
                    result.preview.unitRowSkipped ? `열 이름 아래 ${result.preview.skippedLeadingRows + 2}행은 단위 줄로 보고 건너뛰었습니다` : null,
                  ].filter(Boolean).join(' · ')}.
                </p>
              ) : null}
              <p className="mds-note">
                {result.preview.regionColumn
                  ? `권역: '${result.preview.regionColumn}' 열로 ${parsed.regionCount}개 권역을 나눠 비교합니다.`
                  : '권역으로 나눌 열(권역·지역·시도·시군 등)이 없어 전체를 한 권역으로 분석합니다. 권역 비교와 민감도 SI는 산출되지 않습니다.'}
              </p>
              {parsed.completeRows < RECOMMENDED_COMPLETE_ROWS ? (
                <p className="mds-note mds-note--warn" role="note">
                  완전사례 {parsed.completeRows}행으로 권장 {RECOMMENDED_COMPLETE_ROWS}행보다 적습니다. 분석은 할 수 있지만, 관측 분포 기준 점수(5·25·75·95백분위)와 대표지표 선발이 몇 개 포장 값에 크게 좌우됩니다.
                </p>
              ) : null}
              {result.preview.emptyIndicators.length > 0 ? <p className="mds-note">값이 하나도 없는 지표 열 {result.preview.emptyIndicators.length}개({result.preview.emptyIndicators.join(' · ')})는 측정하지 않은 지표로 보고 뺐습니다.</p> : null}
              {result.preview.missingPrimary.length > 0 ? <p className="mds-note">기본 지표 중 이 파일에 없는 {result.preview.missingPrimary.length}개({result.preview.missingPrimary.join(' · ')})는 빼고 분석합니다.</p> : null}
              <RedundancyReview
                result={result}
                threshold={settings.threshold}
                disabled={saving}
                onThreshold={(threshold) => reinspect({ threshold, excludedKeys: null })}
                onToggle={toggleExcluded}
              />
              {result.preview.auxiliaryCandidates.length > 0 ? (
                <AuxiliaryColumnsReview result={result} disabled={saving} disabledRoles={Object.values(settings.auxiliary).filter((column) => column === null).length}
                  onChoose={chooseAuxiliary} onRestore={() => reinspect({ auxiliary: {} })} />
              ) : null}
              {result.preview.locationColumns.includes('경도') ? <p className="mds-note">위치 좌표로 보여 분석에서 제외했습니다. 토양 경도라면 열 이름을 '토양 경도' 또는 '경도(kg/cm²)'로 바꿔 주세요.</p> : null}
              {parsed.ignoredColumns.length > 0 ? <p>분석 제외 열(값은 저장하지 않음): {parsed.ignoredColumns.join(' · ')}</p> : null}
              {(() => {
                const personal = parsed.ignoredColumns.filter((column) => PERSONAL_COLUMN.test(column) || result.preview.locationColumns.includes(column))
                return personal.length > 0
                  ? <p className="mds-note" role="note">개인정보·위치로 보이는 열({personal.join(' · ')})은 분석에 쓰지 않고, 그 값은 이 브라우저에도 저장하지 않습니다.</p>
                  : null
              })()}
              <label className="upload-confirm">
                <input type="checkbox" checked={independenceConfirmed} disabled={saving} onChange={(event) => setIndependenceConfirmed(event.target.checked)} />
                <span><strong>한 행이 한 개의 독립 포장시료입니다.</strong> 반복 측정값을 별도 행으로 넣은 자료는 먼저 독립단위로 집계해야 합니다.</span>
              </label>
              <label className="upload-confirm">
                <input type="checkbox" checked={measurementMethodConfirmed} disabled={saving} onChange={(event) => setMeasurementMethodConfirmed(event.target.checked)} />
                <span>측정법이 농촌진흥청 토양분석법(흙토람)과 같습니다.</span>
              </label>
              <div className="upload-name-grid"><label><span>데이터 이름</span><input value={datasetName} maxLength={80} disabled={saving} onChange={(event) => setDatasetName(event.target.value)} /></label><label><span>프로젝트 이름</span><input value={projectName} maxLength={100} disabled={saving} onChange={(event) => setProjectName(event.target.value)} /></label></div>
              {!saving && (!independenceConfirmed || !datasetName.trim() || !projectName.trim()) ? (
                <p className="upload-start-hint" id="upload-start-hint">
                  {!independenceConfirmed ? '위의 \'한 행이 한 개의 독립 포장시료입니다\'를 확인해 체크하면 시작할 수 있습니다.' : '데이터 이름과 프로젝트 이름을 넣어 주세요.'}
                </p>
              ) : null}
              <button type="button" className="button button--primary" aria-describedby={!saving && (!independenceConfirmed || !datasetName.trim() || !projectName.trim()) ? 'upload-start-hint' : undefined} disabled={saving || !independenceConfirmed || !datasetName.trim() || !projectName.trim()} onClick={() => void save()}>{saving ? '저장 중…' : '저장하고 분석 시작'} <ArrowRight size={16} aria-hidden="true" /></button>
            </div>
          ) : null}
        </section>
      ) : null}
    </WorkspacePageFrame>
  )
}
