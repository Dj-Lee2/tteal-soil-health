import { isValidElement, useId, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { NavLink } from 'react-router'
import './BranchedMenu.css'

// React Bits BranchedMenu(reactbits.dev/micro/branched-menu, JS-CSS 판)를 이 저장소(TypeScript·라우터)에 옮긴 것.
// 계산·그림(줄기·곡선 가지·액센트 선이 고른 항목까지 그려지는 것·열린 묶음으로 미끄러지는 표시)은 원본 그대로이고,
// 사이드바에 쓰려고 바꾼 점:
//   - 열림·선택 상태를 바깥에서 준다(open/active) — 주소가 바뀌면 선택이 따라가야 하므로.
//   - 하위 항목에 `to`가 있으면 단추 대신 NavLink(주소 링크)로 그린다.
//   - 접힌 묶음은 inert라 Tab·화면 읽기에 잡히지 않는다.
//   - 아이콘은 React 요소만 받는다(사이트 아이콘 라이브러리는 lucide).
//   - 묶음 이름 오른쪽에 열림·닫힘 화살표(>, 열리면 90° 회전 — 연구자 지시 10-03).

export interface BranchedMenuChild {
  value: string
  label: string
  icon?: ReactNode
  /** 있으면 주소 링크로 그린다 */
  to?: string
}

export interface BranchedMenuItem {
  label: string
  value?: string
  children?: BranchedMenuChild[]
}

const PAD = 6
const MARK = 16

export default function BranchedMenu({
  items,
  open,
  active,
  onToggle,
  onSelect,
  color,
  accentColor,
  lineColor,
  width = 240,
  rowHeight = 36,
  indent = 40,
  trunk = 14,
  radius = 10,
  lineWidth = 1.5,
  fontSize = 14,
  drawDuration = 400,
  foldDuration = 300,
  className = '',
  ariaLabel,
}: {
  items: BranchedMenuItem[]
  /** 펼친 묶음의 번호 */
  open: ReadonlySet<number>
  /** 고른 항목의 value */
  active: string
  onToggle: (index: number, isOpen: boolean) => void
  onSelect?: (value: string, item: BranchedMenuChild) => void
  color?: string
  accentColor?: string
  lineColor?: string
  width?: number
  rowHeight?: number
  indent?: number
  trunk?: number
  radius?: number
  lineWidth?: number
  fontSize?: number
  drawDuration?: number
  foldDuration?: number
  className?: string
  ariaLabel?: string
}) {
  const navRef = useRef<HTMLDivElement>(null)
  // aria-controls는 공백으로 여러 id를 나누므로 라벨(공백 포함)로 id를 만들지 않는다
  const idBase = `branched-menu${useId().replace(/[^\w-]/g, '')}`
  const heads = useRef<(HTMLButtonElement | null)[]>([])
  const markerRef = useRef<HTMLSpanElement>(null)

  const activeSection = items.findIndex((it) => it.children?.some((kid) => kid.value === active))
  const markerShown = activeSection >= 0 && open.has(activeSection)
  useLayoutEffect(() => {
    const place = (glide: boolean) => {
      const m = markerRef.current
      const el = heads.current[activeSection]
      if (!m) return
      const on = markerShown && el
      if (!glide) m.style.transition = 'none'
      if (on) m.style.top = `${el.offsetTop + (el.offsetHeight - MARK) / 2}px`
      m.toggleAttribute('data-on', Boolean(on))
      if (!glide) {
        void m.offsetHeight
        m.style.transition = ''
      }
    }
    place(true)
    if (typeof ResizeObserver === 'undefined') return undefined
    let first = true
    const ro = new ResizeObserver(() => {
      if (first) {
        first = false
        return
      }
      place(false)
    })
    if (navRef.current) ro.observe(navRef.current)
    return () => ro.disconnect()
  }, [activeSection, markerShown, items, fontSize, rowHeight])

  const r = Math.min(radius, rowHeight / 2 - 2)
  const endX = indent - 8
  const rowY = (k: number) => PAD + k * rowHeight + rowHeight / 2
  const branch = (k: number) => `M ${trunk} ${rowY(k) - r} A ${r} ${r} 0 0 0 ${trunk + r} ${rowY(k)} H ${endX}`
  const reach = (k: number) => `M ${trunk} 0 V ${rowY(k) - r} A ${r} ${r} 0 0 0 ${trunk + r} ${rowY(k)} H ${endX}`
  const length = (k: number) => rowY(k) - r + (Math.PI * r) / 2 + (endX - trunk - r)

  const style = {
    '--bm-w': `${width}px`,
    ...(color ? { '--bm-ink': color } : {}),
    ...(accentColor ? { '--bm-accent': accentColor } : {}),
    ...(lineColor ? { '--bm-line': lineColor } : {}),
    '--bm-font': `${fontSize}px`,
    '--bm-row': `${rowHeight}px`,
    '--bm-indent': `${indent}px`,
    '--bm-line-w': lineWidth,
    '--bm-draw': `${drawDuration}ms`,
    '--bm-fold': `${foldDuration}ms`,
  } as CSSProperties

  return (
    <div ref={navRef} className={`branched-menu${className ? ` ${className}` : ''}`} style={style} role="group" aria-label={ariaLabel}>
      <span ref={markerRef} className="branched-menu__marker" aria-hidden="true" />
      {items.map((item, i) => {
        const kids = item.children ?? []
        const isOpen = open.has(i)
        const bodyH = PAD * 2 + kids.length * rowHeight
        const bodyId = `${idBase}-${i}`
        return (
          <div key={item.value ?? item.label} className="branched-menu__section" data-open={isOpen ? '' : undefined}>
            <button
              ref={(el) => {
                heads.current[i] = el
              }}
              type="button"
              className="branched-menu__head"
              aria-expanded={isOpen}
              aria-controls={bodyId}
              onClick={() => onToggle(i, !isOpen)}
            >
              <span className="branched-menu__head-label">{item.label}</span>
              <ChevronRight size={16} aria-hidden="true" className="branched-menu__chevron" />
            </button>
            <div className="branched-menu__body" id={bodyId}>
              <div className="branched-menu__fold" inert={!isOpen}>
                <div className="branched-menu__tree" style={{ height: bodyH }}>
                  <svg className="branched-menu__lines" width={indent} height={bodyH} aria-hidden="true">
                    <path className="branched-menu__base" d={`M ${trunk} 0 V ${rowY(kids.length - 1) - r}`} />
                    {kids.map((kid, k) => (
                      <path key={kid.value} className="branched-menu__base" d={branch(k)} />
                    ))}
                    {kids.map((kid, k) => (
                      <path
                        key={kid.value}
                        className="branched-menu__reach"
                        d={reach(k)}
                        style={{ strokeDasharray: length(k), strokeDashoffset: kid.value === active ? 0 : length(k) }}
                      />
                    ))}
                  </svg>
                  {kids.map((kid) => {
                    const isActive = kid.value === active
                    const content = (
                      <>
                        {kid.icon && isValidElement(kid.icon) ? (
                          <span className="branched-menu__icon" aria-hidden="true">{kid.icon}</span>
                        ) : null}
                        <span className="branched-menu__label">{kid.label}</span>
                      </>
                    )
                    return kid.to ? (
                      <NavLink
                        key={kid.value}
                        to={kid.to}
                        end
                        className="branched-menu__item"
                        aria-current={isActive ? 'page' : undefined}
                        data-active={isActive ? '' : undefined}
                        onClick={() => onSelect?.(kid.value, kid)}
                      >
                        {content}
                      </NavLink>
                    ) : (
                      <button
                        key={kid.value}
                        type="button"
                        className="branched-menu__item"
                        aria-current={isActive ? 'true' : undefined}
                        data-active={isActive ? '' : undefined}
                        onClick={() => onSelect?.(kid.value, kid)}
                      >
                        {content}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}
