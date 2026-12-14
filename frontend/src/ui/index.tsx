import { useId, type ButtonHTMLAttributes, type ReactNode } from 'react'

// 토양건강성 평가 공용 화면 부품(2026-10-02 디자인 시스템 통일). 순수 CSS(ui.css) + React, 새 의존성 없음.
// 모든 화면은 머리·절·카드·단추·선택·안내를 여기 부품으로 그린다. 견본은 /design-system(운영에서도 주소로만 여는 내부 화면,
// 메뉴에는 없음).

/** 쪽 머리: 제목(h1) · 한 줄 설명 · 오른쪽 동작. 모든 화면이 같은 머리를 쓴다.
 *  쪽 제목은 화면에 쓰지 않는다(2026-10-03 연구자 지시, ORFA와 같음) — 지금 위치는 사이드바·머리띠 경로·단계 줄이 보여 주고,
 *  h1은 화면 읽기·문서 구조용으로 sr-only로 둔다. 묶음 이름 줄(eyebrow)은 머리띠 경로와 겹쳐 없앴다. */
export function PageHeader({ title, description, actions, children }: {
  title: string
  description?: ReactNode
  actions?: ReactNode
  /** 설명 아래 덧붙일 짧은 줄(예: 자료 상태 한 줄) */
  children?: ReactNode
}) {
  return (
    <div className={`ui-page-header${actions ? ' ui-page-header--actions' : ''}`}>
      <div className="ui-page-header__text">
        <h1 className="sr-only">{title}</h1>
        {description ? <p className="ui-page-header__lead">{description}</p> : null}
        {children}
      </div>
      {actions ? <div className="ui-page-header__actions">{actions}</div> : null}
    </div>
  )
}

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive'

const BUTTON_CLASS: Record<ButtonVariant, string> = {
  primary: 'button button--primary',
  secondary: 'button button--secondary',
  ghost: 'button button--quiet',
  destructive: 'button button--danger',
}

/** 단추 4종. 기존 `.button--*` 클래스와 같은 모양이라 부품을 안 쓰는 옛 코드와도 섞여도 같다. */
export function Button({ variant = 'secondary', size = 'md', className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant
  size?: 'sm' | 'md'
}) {
  return (
    <button
      type="button"
      {...props}
      className={`${BUTTON_CLASS[variant]}${size === 'sm' ? ' button--sm' : ''}${className ? ` ${className}` : ''}`}
    />
  )
}

/** 선택 단추 묶음(하나만 고름). 접근 이름은 label, 각 단추는 aria-pressed. */
export function SegmentedControl<T extends string>({ label, value, options, onChange, disabled }: {
  label: string
  value: T
  options: readonly { key: T; label: ReactNode; disabled?: boolean }[]
  onChange: (value: T) => void
  disabled?: boolean
}) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.key}
          type="button"
          className={`seg__btn${value === option.key ? ' seg__btn--active' : ''}`}
          aria-pressed={value === option.key}
          disabled={disabled || option.disabled}
          onClick={() => onChange(option.key)}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

export type BadgeTone = 'neutral' | 'success' | 'warning' | 'destructive'

export function Badge({ tone = 'neutral', children }: { tone?: BadgeTone; children: ReactNode }) {
  return <span className={`ui-badge ui-badge--${tone}`}>{children}</span>
}

/** 안내 상자: 정보(회색) · 경고(노랑, 사용자가 행동을 바꿔야 할 때만) · 위험(빨강, 오류). */
export function Callout({ tone = 'info', title, children }: { tone?: 'info' | 'warning' | 'destructive'; title?: ReactNode; children?: ReactNode }) {
  return (
    <div className={`ui-callout ui-callout--${tone}`} role={tone === 'destructive' ? 'alert' : undefined}>
      {title ? <p className="ui-callout__title">{title}</p> : null}
      {children ? <div className="ui-callout__body">{children}</div> : null}
    </div>
  )
}

/** 숫자 요약 카드(개요·검증 등): 라벨 · 값 · 보조 설명. */
export function StatCard({ label, value, hint, icon }: { label: ReactNode; value: ReactNode; hint?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="docs-card">
      <span className="docs-card__label">{icon}{label}</span>
      <strong className="docs-card__value">{value}</strong>
      {hint ? <span className="docs-card__hint">{hint}</span> : null}
    </div>
  )
}

/** 절(카드 판): 제목 · 설명 · 오른쪽 동작 + 본문. */
export function Section({ title, description, actions, children, level = 2, className }: {
  title: string
  description?: ReactNode
  actions?: ReactNode
  children?: ReactNode
  level?: 2 | 3
  className?: string
}) {
  const id = useId()
  const Heading = level === 3 ? 'h3' : 'h2'
  return (
    <section className={`content-panel${className ? ` ${className}` : ''}`} aria-labelledby={id}>
      <div className="section-header">
        <div>
          <Heading id={id}>{title}</Heading>
          {description ? <p>{description}</p> : null}
        </div>
        {actions ? <div className="section-header__action">{actions}</div> : null}
      </div>
      {children}
    </section>
  )
}
