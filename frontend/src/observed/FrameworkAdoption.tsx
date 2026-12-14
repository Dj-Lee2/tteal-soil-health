import { BadgeCheck, X } from 'lucide-react'
import { useState } from 'react'
import { SectionHeader } from '../components/States'
import { ADOPTION_REASON_MAX, type AdoptedFramework } from './framework-adoption'
import type { SavedFramework } from './shi-frameworks'

interface Props {
  frameworks: SavedFramework[]
  adoption: AdoptedFramework | null
  onAdopt: (framework: SavedFramework, reason: string) => void
  onClear: () => void
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })
}

// 프로젝트 기준안(F12) — 저장한 평가체계 중 하나를 근거와 함께 프로젝트 기준안으로 남긴다. 근거 없이 기준안을 정하지 않는다.
export function FrameworkAdoption({ frameworks, adoption, onAdopt, onClear }: Props) {
  const [pickedId, setPickedId] = useState('')
  const [reason, setReason] = useState('')
  const picked = frameworks.find((fw) => fw.id === pickedId) ?? null
  const adopted = adoption ? frameworks.find((fw) => fw.id === adoption.frameworkId) ?? null : null

  if (frameworks.length === 0) return null

  return (
    <section className="content-panel fw-adopt" aria-labelledby="fw-adopt-title">
      <SectionHeader id="fw-adopt-title" title="프로젝트 기준안" />
      {adoption && adopted ? (
        <div className="fw-adopt__current" role="status">
          <BadgeCheck size={20} aria-hidden="true" />
          <div>
            <p className="fw-adopt__name">
              <strong>{adopted.name}</strong>
              {adopted.name !== adoption.frameworkName ? <span> (기준안 지정 당시 이름: {adoption.frameworkName})</span> : null}
            </p>
            <p className="fw-adopt__reason">{adoption.reason}</p>
            <p className="fw-hint">{formatDate(adoption.adoptedAt)} 기준안 지정</p>
          </div>
          <button type="button" className="button button--quiet" onClick={onClear}>
            <X size={16} aria-hidden="true" /> 기준안 해제
          </button>
        </div>
      ) : (
        <p className="fw-hint">비교한 평가체계 중 하나를 프로젝트 기준안으로 정하고, 왜 그 체계를 골랐는지 근거를 남깁니다.</p>
      )}
      <form
        className="fw-adopt__form"
        onSubmit={(event) => {
          event.preventDefault()
          if (!picked || !reason.trim()) return
          onAdopt(picked, reason)
          setReason('')
          setPickedId('')
        }}
      >
        <label className="fw-adopt__field">
          <span>평가체계</span>
          <select value={pickedId} onChange={(event) => setPickedId(event.target.value)} required>
            <option value="">선택</option>
            {frameworks.map((fw) => (
              <option key={fw.id} value={fw.id}>{fw.name}</option>
            ))}
          </select>
        </label>
        <label className="fw-adopt__field fw-adopt__field--grow">
          <span>기준안 선택 근거</span>
          <textarea
            value={reason}
            maxLength={ADOPTION_REASON_MAX}
            rows={2}
            required
            placeholder="예: 민감도 SI가 가장 높고, 문헌 기준 지표의 비중이 큼"
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
        <button type="submit" className="button button--primary" disabled={!picked || !reason.trim()}>
          <BadgeCheck size={16} aria-hidden="true" /> {adoption ? '기준안 바꾸기' : '기준안으로 정하기'}
        </button>
      </form>
    </section>
  )
}
