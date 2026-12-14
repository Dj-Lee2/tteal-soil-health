import { Component, lazy, type ComponentType, type ErrorInfo, type ReactNode } from 'react'

// Chromium·Safari·Firefox의 조각 실패 문구와, Vite가 조각의 CSS를 먼저 받다 실패할 때의 문구.
const CHUNK_ERROR = /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS|Loading chunk|ChunkLoadError/i

function failedChunkUrl(error: Error): URL | null {
  const candidate = error.message.match(/https?:\/\/[^\s"']+\/assets\/[^\s"']+\.js(?:\?[^\s"']*)?/i)?.[0]
  if (!candidate) return null
  const url = new URL(candidate)
  return url.origin === window.location.origin && url.pathname.startsWith('/assets/') ? url : null
}

/** A second request uses a different module URL: browsers cache failed module imports. */
export function lazyRoute<T>(importer: () => Promise<T>, select: (module: T) => ComponentType) {
  return lazy(async () => {
    let module: T
    try {
      module = await importer()
    } catch (reason) {
      if (!(reason instanceof Error) || !CHUNK_ERROR.test(reason.message)) throw reason
      const url = failedChunkUrl(reason)
      if (url) {
        url.searchParams.set('retry', String(Date.now()))
        module = await import(/* @vite-ignore */ url.href) as T
      } else {
        module = await importer()
      }
    }
    return { default: select(module) }
  })
}

interface BoundaryProps {
  children: ReactNode
  fallback: (error: Error) => ReactNode
  resetKey?: string
}

export class RouteErrorBoundary extends Component<BoundaryProps, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // The visible fallback is intentional; do not expose stack traces in the UI.
  }

  componentDidUpdate(previous: BoundaryProps) {
    if (previous.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null })
  }

  render() {
    return this.state.error ? this.props.fallback(this.state.error) : this.props.children
  }
}

export function RouteErrorPanel({ error, onReload = () => window.location.reload() }: { error: Error; onReload?: () => void }) {
  const chunkFailure = CHUNK_ERROR.test(error.message)
  return (
    <div className="page-state page-state--error" role="alert">
      <div>
        <h1>화면을 불러올 수 없습니다</h1>
        <p>{chunkFailure ? '사이트가 새 판으로 바뀌어 화면을 다시 불러와야 합니다.' : '화면을 표시하지 못했습니다. 새로고침해 주세요.'}</p>
        <button className="button button--secondary" type="button" onClick={onReload}>새로고침</button>
      </div>
    </div>
  )
}
