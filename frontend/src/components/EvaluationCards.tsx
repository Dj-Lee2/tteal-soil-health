import { Lock } from 'lucide-react'
import type { EvaluationMethod, EvaluationStageGate } from '../observed/evaluation-types'
import {
  evaluationGateStatusLabel,
  evaluationGateStatusTone,
  methodStatusHint,
  methodStatusLabel,
  methodStatusTone,
} from '../observed/evaluation-presentation'
import { StatusBadge } from './States'

function displayRequirement(requirement: string) {
  return requirement
    .replace('SHI 개발 게이트 통과', 'SHI 검토 기준 통과')
    .replace('독립 외부검증', '독립 외부 검증')
}

export function MethodCard({ method }: { method: EvaluationMethod }) {
  return (
    <article className="method-card">
      <div className="method-card__head">
        <h4>{method.name}</h4>
        <StatusBadge tone={methodStatusTone(method.status, method.family)}>{methodStatusLabel(method.status, method.family)}</StatusBadge>
      </div>
      <p className="method-card__summary">{method.summary}</p>
      {method.formulaReference ? (
        <p className="method-card__formula">
          <code>{method.formulaReference}</code>
        </p>
      ) : null}
      <p className="method-card__hint">{methodStatusHint(method.status, method.family)}</p>
      <ul className="method-card__caveats">
        {method.caveats.map((caveat) => (
          <li key={caveat}>{caveat}</li>
        ))}
      </ul>
    </article>
  )
}

export function EvaluationStageGateCard({ gate }: { gate: EvaluationStageGate }) {
  return (
    <article className="evaluation-gate-card">
      <div className="evaluation-gate-card__head">
        <span className="evaluation-gate-card__order" aria-hidden="true">
          {gate.order}
        </span>
        <h4>{gate.label}</h4>
        <StatusBadge tone={evaluationGateStatusTone(gate.status)}>
          {evaluationGateStatusLabel(gate.status)}
        </StatusBadge>
      </div>
      <p>{gate.summary}</p>
      <div className="evaluation-gate-card__unlock">
        <Lock size={16} aria-hidden="true" />
        <span>검토 조건</span>
      </div>
      <ul>
        {gate.unlockRequirements.map((requirement) => (
          <li key={requirement}>{displayRequirement(requirement)}</li>
        ))}
      </ul>
    </article>
  )
}
