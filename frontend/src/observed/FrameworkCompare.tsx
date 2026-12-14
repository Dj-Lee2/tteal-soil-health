import { Download, FolderOpen, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { SectionHeader } from '../components/States'
import { useSiteDialog } from '../components/SiteDialog'
import type { ShiFields, ShiSettings } from './shi-recompute'
import {
  COMPARE_ROWS,
  EPSILON_LABEL,
  evaluateFramework,
  regionalEpsilonSquared,
  gridToCsv,
  gridToJson,
  sensitivityIndex,
  tdsReference,
  type FrameworkResult,
  type SavedFramework,
} from './shi-frameworks'
import {
  bestFiniteIndex,
  buildTdsCompareGrid,
  compareWithDefaultTds,
  TDS_R2_INTERPRETATION_LABEL,
  TDS_R2_LABEL,
  TDS_REFERENCE_DESCRIPTION,
} from './tds-validation'
import { downloadCsv, downloadText, todayStamp } from './download'

interface Props {
  data: ShiFields
  current: ShiSettings
  frameworks: SavedFramework[]
  onLoad: (framework: SavedFramework) => void
  onUndoLoad?: () => void
  onDelete: (id: string) => void
  onRename: (id: string, name: string) => void
}

const CURRENT_ID = '__current__'

export function FrameworkCompare({ data, current, frameworks, onLoad, onUndoLoad, onDelete, onRename }: Props) {
  const [selected, setSelected] = useState<Record<string, boolean>>({})
  const [draftNames, setDraftNames] = useState<Record<string, string>>({})
  const [loadedName, setLoadedName] = useState<string | null>(null)
  const { confirm, dialog } = useSiteDialog()

  const columns = useMemo<FrameworkResult[]>(() => {
    const currentFr = evaluateFramework(data, { id: CURRENT_ID, name: '현재 설정', settings: current })
    const chosen = frameworks.filter((fw) => selected[fw.id]).map((fw) => evaluateFramework(data, fw))
    return [currentFr, ...chosen]
  }, [data, current, frameworks, selected])

  // Current and saved columns share the same R² applicability and interpretation.
  const tds = useMemo(() => tdsReference(data), [data])
  const si = columns.map((col) => sensitivityIndex(col.result))
  const r2 = columns.map((col) => compareWithDefaultTds(data, col.framework.settings, col.result, tds))
  const epsilon = columns.map((col) => regionalEpsilonSquared(col.result.indices, data.regions))
  // SI는 비(ratio)라 지수 척도에 의존한다 — 통합 방법이 섞이면 '가장 큰 값' 강조를 하지 않는다(11-13).
  const mixedIntegration = new Set(columns.map((col) => col.framework.settings.integration)).size > 1
  const bestSi = mixedIntegration ? null : bestFiniteIndex(si)
  const bestEpsilon = bestFiniteIndex(epsilon)
  const bestR2 = bestFiniteIndex(r2.map((comparison) => comparison.value))

  const exportCompare = (format: 'csv' | 'json') => {
    const { headers, rows } = buildTdsCompareGrid(columns, si, r2, epsilon)
    const stamp = todayStamp()
    if (format === 'csv') {
      downloadCsv(`shi-framework-compare-${stamp}.csv`, gridToCsv(headers, rows))
    } else {
      downloadText(`shi-framework-compare-${stamp}.json`, 'application/json', gridToJson(headers, rows))
    }
  }

  if (frameworks.length === 0) {
    return (
      <section className="content-panel" aria-labelledby="fw-compare-title">
        <SectionHeader id="fw-compare-title" title="평가체계 비교" />
        <p className="shi-empty">위의 '점검 후 평가체계 저장'을 누르면 저장한 평가체계가 여기에 나란히 놓여 비교됩니다. 설정은 3 점수화·4 가중·통합에서 바꿉니다.</p>
      </section>
    )
  }

  return (
    <section className="content-panel" aria-labelledby="fw-compare-title">
      <div className="fw-compare-head">
        <SectionHeader id="fw-compare-title" title="평가체계 비교" />
        <div className="fw-export">
          <button type="button" className="fw-export__btn" onClick={() => exportCompare('csv')}>
            <Download size={16} aria-hidden="true" /> CSV
          </button>
          <button type="button" className="fw-export__btn" onClick={() => exportCompare('json')}>
            <Download size={16} aria-hidden="true" /> JSON
          </button>
        </div>
      </div>
      <p className="validation-saved" role="status">
        {loadedName && <>‘{loadedName}’을 불러왔습니다 · <button type="button" className="button button--quiet" onClick={() => { onUndoLoad?.(); setLoadedName(null) }}>되돌리기</button></>}
      </p>
      {dialog}
      <div className="fw-list">
        {frameworks.map((fw) => (
          <div key={fw.id} className={`fw-chip ${selected[fw.id] ? 'fw-chip--on' : ''}`}>
            <button type="button" className="fw-chip__toggle" aria-pressed={!!selected[fw.id]}
              aria-label={`${fw.name} ${selected[fw.id] ? '비교에서 제외' : '비교에 추가'}`}
              onClick={() => setSelected((s) => ({ ...s, [fw.id]: !s[fw.id] }))}>
              {selected[fw.id] ? '비교 중 ✓' : '+ 비교'}
            </button>
            <input className="fw-chip__name" value={draftNames[fw.id] ?? fw.name} aria-label="평가체계 이름"
              onChange={(e) => setDraftNames((s) => ({ ...s, [fw.id]: e.target.value }))}
              onBlur={() => {
                const name = (draftNames[fw.id] ?? fw.name).trim()
                if (name && name !== fw.name) onRename(fw.id, name)
                setDraftNames((s) => { const next = { ...s }; delete next[fw.id]; return next })
              }}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) e.currentTarget.blur() }} />
            <button type="button" className="fw-chip__icon" title="이 체계 불러오기" aria-label={`${fw.name} 불러오기`} onClick={() => { onLoad(fw); setLoadedName(fw.name) }}>
              <FolderOpen size={16} aria-hidden="true" />
            </button>
            <button type="button" className="fw-chip__icon" title="삭제" aria-label={`${fw.name} 삭제`}
              onClick={() => { void confirm(`“${fw.name}” 평가체계를 삭제할까요?`, '삭제하면 되돌릴 수 없습니다.').then((ok) => { if (ok) onDelete(fw.id) }) }}>
              <Trash2 size={16} aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>

      <div className="fw-matrix-scroll" role="region" aria-label="평가체계 비교표" tabIndex={0}>
        <table className="fw-matrix">
          <thead>
            <tr>
              <th scope="col">단계</th>
              {columns.map((col) => (
                <th key={col.framework.id} scope="col" className={col.framework.id === CURRENT_ID ? 'fw-col-current' : ''}>
                  {col.framework.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {COMPARE_ROWS.map((row) => {
              const values = columns.map((col) => row.value(col))
              const differs = new Set(values).size > 1
              return (
                <tr key={row.key} className={differs ? 'fw-row-diff' : ''}>
                  <th scope="row">{row.label}</th>
                  {values.map((v, i) => (
                    <td key={columns[i].framework.id}>{v}</td>
                  ))}
                </tr>
              )
            })}
            <tr className="fw-row-metric">
              <th scope="row" title="권역 지수 최대/최소 비 — 클수록 판별력 우수">5 민감도 SI ↑</th>
              {si.map((v, i) => (
                <td key={columns[i].framework.id} className={i === bestSi ? 'fw-best' : ''}>{Number.isFinite(v) ? v.toFixed(2) : '—'}</td>
              ))}
            </tr>
            <tr className="fw-row-metric">
              <th scope="row" title="Kruskal–Wallis 효과크기 ε² = H/(n−1) — 순위 기반이라 통합 방법·척도와 무관하게 비교">{EPSILON_LABEL} ↑</th>
              {epsilon.map((v, i) => (
                <td key={columns[i].framework.id} className={i === bestEpsilon ? 'fw-best' : ''}>{Number.isFinite(v) ? v.toFixed(3) : '—'}</td>
              ))}
            </tr>
            <tr className="fw-row-metric">
              <th scope="row" title="기본 TDS와 같은 포장별 지수 간 피어슨 상관의 제곱">{TDS_R2_LABEL}</th>
              {r2.map((comparison, i) => (
                <td key={columns[i].framework.id} className={i === bestR2 ? 'fw-best' : ''}>{comparison.display}</td>
              ))}
            </tr>
            <tr>
              <th scope="row">{TDS_R2_INTERPRETATION_LABEL}</th>
              {r2.map((comparison, i) => (
                <td key={columns[i].framework.id}>{comparison.explanation}</td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      <p className="fw-hint">강조한 칸은 비교한 값 중 가장 큰 값입니다. {TDS_REFERENCE_DESCRIPTION}</p>
      {mixedIntegration && <p className="fw-hint">통합 방법이 서로 달라 지수 척도가 다르므로 민감도 SI는 강조하지 않습니다 — 권역 판별력은 ε²로 비교하세요.</p>}
      {columns.length < 2 && <p className="fw-hint">저장한 평가체계의 「+ 비교」를 누르면 현재 설정 옆에 나란히 놓입니다.</p>}
    </section>
  )
}
