import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router'

// shadcn DropdownMenu 자리를 대신하는 작은 메뉴(새 의존성 없이). 단추를 누르면 열리고, 바깥 클릭·Esc·항목 선택으로
// 닫힌다. ↑↓·Home·End로 항목을 옮기고, 열 때 첫 항목에 초점을 둔다. 메뉴는 단추 기준 아래(side=bottom) 또는
// 오른쪽(side=right)에 뜬다. 사이드바처럼 overflow로 잘리는 상자 안에서도 보이도록 화면 기준(fixed) 좌표로 놓고,
// 화면 밖으로 나가면 안쪽으로 당긴다(오른쪽 자리가 없으면 아래로).

export interface MenuEntry {
  key: string
  label: ReactNode
  icon?: ReactNode
  to?: string
  onSelect?: () => void
  /** 위 항목과 선으로 나눈다 */
  separated?: boolean
  muted?: boolean
  /** 삭제처럼 되돌릴 수 없는 동작(빨간 글자) */
  destructive?: boolean
}

export function DropdownMenu({ trigger, triggerClassName, triggerLabel, heading, entries, side = 'bottom', align = 'start', onNavigate }: {
  trigger: ReactNode
  triggerClassName: string
  triggerLabel?: string
  heading?: string
  entries: MenuEntry[]
  side?: 'bottom' | 'right'
  align?: 'start' | 'end'
  onNavigate?: () => void
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuId = useId()
  const contentRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<CSSProperties>({ position: 'fixed', visibility: 'hidden', top: 0, left: 0 })

  useLayoutEffect(() => {
    if (!open) return undefined
    const place = () => {
      const trigger = buttonRef.current?.getBoundingClientRect()
      const content = contentRef.current
      if (!trigger || !content) return
      const margin = 8
      const minWidth = Math.max(trigger.width, 224)
      content.style.minWidth = `${Math.min(minWidth, window.innerWidth - margin * 2)}px`
      const width = content.offsetWidth
      const height = content.offsetHeight
      let left: number
      let top: number
      if (side === 'right' && trigger.right + 4 + width <= window.innerWidth - margin) {
        left = trigger.right + 4
        top = align === 'end' ? trigger.bottom - height : trigger.top
      } else {
        left = align === 'end' ? trigger.right - width : trigger.left
        top = trigger.bottom + 4
        if (top + height > window.innerHeight - margin && trigger.top - 4 - height >= margin) top = trigger.top - 4 - height
      }
      left = Math.min(Math.max(margin, left), window.innerWidth - width - margin)
      top = Math.min(Math.max(margin, top), window.innerHeight - height - margin)
      setPosition({ position: 'fixed', top, left })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [align, open, side])

  useEffect(() => {
    if (!open) return undefined
    const items = () => Array.from(rootRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])
    // 첫 배치 전에는 메뉴가 visibility:hidden이라 초점을 받지 못한다 — 배치가 끝난 다음 프레임에 옮긴다.
    const frame = requestAnimationFrame(() => items()[0]?.focus())
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        setOpen(false)
        buttonRef.current?.focus()
        return
      }
      const list = items()
      const index = list.indexOf(document.activeElement as HTMLElement)
      let next = -1
      if (event.key === 'ArrowDown') next = (index + 1) % list.length
      else if (event.key === 'ArrowUp') next = (index - 1 + list.length) % list.length
      else if (event.key === 'Home') next = 0
      else if (event.key === 'End') next = list.length - 1
      else if (event.key === 'Tab') setOpen(false)
      if (next >= 0) {
        event.preventDefault()
        list[next]?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey, true)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  const close = (navigate = true) => {
    setOpen(false)
    setPosition({ position: 'fixed', visibility: 'hidden', top: 0, left: 0 })
    if (navigate) onNavigate?.()
  }

  return (
    <div className="dropdown" ref={rootRef} data-state={open ? 'open' : 'closed'}>
      <button
        ref={buttonRef}
        type="button"
        className={triggerClassName}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={triggerLabel}
        data-state={open ? 'open' : 'closed'}
        onClick={() => setOpen((value) => !value)}
      >
        {trigger}
      </button>
      {open ? (
        <div ref={contentRef} id={menuId} className="dropdown__content" role="menu" data-side={side} data-align={align} aria-label={heading ?? triggerLabel} style={position}>
          {heading ? <p className="dropdown__label" aria-hidden="true">{heading}</p> : null}
          {entries.map((entry) => (
            <div key={entry.key} className={entry.separated ? 'dropdown__group dropdown__group--separated' : 'dropdown__group'}>
              {entry.to ? (
                <Link role="menuitem" tabIndex={-1} className={`dropdown__item${entry.muted ? ' dropdown__item--muted' : ''}`} to={entry.to} onClick={() => close()}>
                  {entry.icon}
                  <span>{entry.label}</span>
                </Link>
              ) : (
                <button role="menuitem" tabIndex={-1} type="button" className={`dropdown__item${entry.muted ? ' dropdown__item--muted' : ''}${entry.destructive ? ' dropdown__item--destructive' : ''}`} onClick={() => { close(false); entry.onSelect?.() }}>
                  {entry.icon}
                  <span>{entry.label}</span>
                </button>
              )}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
