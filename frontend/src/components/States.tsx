import { CircleAlert, Database, FlaskConical, RotateCw } from 'lucide-react'
import type { PropsWithChildren, ReactNode } from 'react'

export function StatusBadge({ children, tone = 'neutral' }: PropsWithChildren<{ tone?: 'neutral' | 'green' | 'amber' | 'red' | 'navy' }>) {
  return <span className={`status-badge status-badge--${tone}`}>{children}</span>
}

export function PageSkeleton({ label = '데이터를 불러오는 중입니다.' }: { label?: string }) {
  return (
    <div className="page-state page-state--loading" role="status" aria-live="polite" aria-label={label}>
      <span className="sr-only">{label}</span>
      <div className="skeleton skeleton--title" />
      <div className="skeleton skeleton--line" />
      <div className="skeleton-grid" aria-hidden="true">
        <div className="skeleton skeleton--panel" />
        <div className="skeleton skeleton--panel" />
        <div className="skeleton skeleton--panel" />
      </div>
    </div>
  )
}

interface ErrorStateProps {
  error: Error
  onRetry?: () => void
  title?: string
  pageTitle?: string
}

export function ErrorState({ error, onRetry, title = '응답을 확인할 수 없습니다', pageTitle }: ErrorStateProps) {
  return (
    <>
    {pageTitle ? <h1 className="sr-only">{pageTitle}</h1> : null}
    <div className="page-state page-state--error" role="alert">
      <span className="state-icon state-icon--error" aria-hidden="true"><CircleAlert size={24} /></span>
      <div>
        <h2>{title}</h2>
        <p>{error.message}</p>
        <p className="state-hint">자료가 없는 동안에는 결과를 보여 주지 않습니다. 잠시 뒤 다시 불러와 주세요.</p>
        {onRetry ? (
          <button className="button button--secondary" type="button" onClick={onRetry}>
            <RotateCw size={18} aria-hidden="true" />
            다시 불러오기
          </button>
        ) : null}
      </div>
    </div>
    </>
  )
}

interface EmptyStateProps {
  title: string
  description: string
  action?: ReactNode
  icon?: 'data' | 'analysis'
}

export function EmptyState({ title, description, action, icon = 'analysis' }: EmptyStateProps) {
  return (
    <div className="page-state page-state--empty">
      <span className="state-icon" aria-hidden="true">
        {icon === 'data' ? <Database size={24} /> : <FlaskConical size={24} />}
      </span>
      <div>
        <h2>{title}</h2>
        <p>{description}</p>
        {action}
      </div>
    </div>
  )
}

/* 제목 위 보조 라벨은 두지 않는다. 구분이 필요하면 title 자체에 담는다. */
export function SectionHeader({ id, title, description, action, level = 2 }: {
  id?: string
  title: string
  description?: string
  action?: ReactNode
  /** 문서 안 하위 절(예: 계산 방법의 단계 절 아래)은 3 */
  level?: 2 | 3
}) {
  const Heading = level === 3 ? 'h3' : 'h2'
  return (
    <div className="section-header">
      <div>
        <Heading id={id}>{title}</Heading>
        {description ? <p>{description}</p> : null}
      </div>
      {action ? <div className="section-header__action">{action}</div> : null}
    </div>
  )
}

export function InlineNotice({ children, tone = 'info' }: PropsWithChildren<{ tone?: 'info' | 'warning' | 'success' }>) {
  return <div className={`inline-notice inline-notice--${tone}`}>{children}</div>
}
