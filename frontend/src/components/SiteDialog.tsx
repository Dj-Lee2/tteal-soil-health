import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useOverlayHistory } from './useOverlayHistory'

type Request = { kind: 'confirm' | 'prompt'; title: string; message?: string; value?: string; maxLength?: number; action: string }
type Pending = Request & { resolve: (value: string | boolean | null) => void; opener: HTMLElement | null }

function Dialog({ request, onFinish }: { request: Pending; onFinish: (value: string | boolean | null) => void }) {
  const titleId = useId()
  const hintId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const actionRef = useRef<HTMLButtonElement>(null)
  const [value, setValue] = useState(request.value ?? '')
  const [invalid, setInvalid] = useState(false)
  const dismiss = useOverlayHistory(() => onFinish(null))
  const close = (result: string | boolean | null) => dismiss(() => onFinish(result))
  useEffect(() => {
    const opener = request.opener
    ;(inputRef.current ?? actionRef.current)?.focus()
    if (inputRef.current) inputRef.current.select()
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); close(null); return }
      if (event.key !== 'Tab') return
      const items = [...(boxRef.current?.querySelectorAll<HTMLElement>('input:not([disabled]), button:not([disabled])') ?? [])]
      const first = items[0]
      const last = items[items.length - 1]
      const inside = document.activeElement instanceof HTMLElement && boxRef.current?.contains(document.activeElement)
      if (event.shiftKey && (!inside || document.activeElement === first)) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && (!inside || document.activeElement === last)) { event.preventDefault(); first?.focus() }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = previousOverflow
      window.setTimeout(() => { if (opener?.isConnected) opener.focus() }, 0)
    }
    // A dialog is mounted once per request; handlers are stable for its lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const submit = () => {
    if (request.kind === 'confirm') { close(true); return }
    const trimmed = value.trim()
    if (!trimmed) { setInvalid(true); inputRef.current?.focus(); return }
    close(trimmed)
  }
  return (
    <div className="dialog-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget) close(null) }}>
      <div ref={boxRef} className="dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId}>{request.title}</h2>
        {request.message ? <p className="dialog__hint">{request.message}</p> : null}
        {request.kind === 'prompt' ? (
          <label className="site-dialog__field">새 프로젝트 이름
            <input ref={inputRef} type="text" value={value} maxLength={request.maxLength} aria-invalid={invalid} aria-describedby={invalid ? hintId : undefined}
              onChange={(event) => { setValue(event.target.value); setInvalid(false) }}
              onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) { event.preventDefault(); submit() } }} />
            {invalid ? <span id={hintId} className="form-error" role="alert">프로젝트 이름을 입력해 주세요.</span> : null}
          </label>
        ) : null}
        <div className="dialog__actions">
          <button ref={actionRef} type="button" className={`button ${request.kind === 'confirm' ? 'button--danger' : 'button--primary'}`} onClick={submit}>{request.action}</button>
          <button type="button" className="button button--quiet" onClick={() => close(null)}>취소</button>
        </div>
      </div>
    </div>
  )
}

/** Shared, themed confirmation and name-input dialogs; callers await the result. */
export function useSiteDialog() {
  const [pending, setPending] = useState<Pending | null>(null)
  const ask = useCallback((request: Request) => new Promise<string | boolean | null>((resolve) => {
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const menuTrigger = active?.closest('.dropdown')?.querySelector<HTMLElement>('button[aria-haspopup="menu"]')
    setPending({ ...request, resolve, opener: menuTrigger ?? active })
  }), [])
  const confirm = useCallback((title: string, message: string, action = '삭제') =>
    ask({ kind: 'confirm', title, message, action }).then((answer) => answer === true), [ask])
  const prompt = useCallback((title: string, value: string, maxLength: number) =>
    ask({ kind: 'prompt', title, value, maxLength, action: '이름 바꾸기' }).then((answer) => typeof answer === 'string' ? answer : null), [ask])
  const finish = useCallback((answer: string | boolean | null) => {
    setPending((current) => { current?.resolve(answer); return null })
  }, [])
  return { confirm, prompt, dialog: pending ? createPortal(<Dialog key={pending.title} request={pending} onFinish={finish} />, document.body) : null }
}
