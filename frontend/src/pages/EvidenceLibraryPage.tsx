import { ExternalLink, Search, Send, TriangleAlert } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { askLiteratureQa, getPublicEvidenceLibrary, getRuntimeStatus } from '../api/client'
import { ErrorState, PageSkeleton, StatusBadge } from '../components/States'
import { normalizeRuntimeStatus } from '../runtime'
import { knownIndicator } from '../workspace/catalog'
import { useSoilSystem } from '../context/SoilSystemContext'
import {
  directionLabel,
  domainLabel,
  evidenceStrength,
  normalizeEvidenceLibrary,
  type EvidenceLibrary,
  type EvidenceSource,
  type EvidenceVerification,
} from '../observed/evidence-library'

type Resources =
  | { status: 'loading' }
  | { status: 'error'; error: Error }
  | { status: 'ready'; library: EvidenceLibrary }

const DOMAIN_ORDER = ['chemical', 'physical', 'biological']

function useEvidenceLibrary(): { resources: Resources; reload: () => void } {
  const [resources, setResources] = useState<Resources>({ status: 'loading' })
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setResources({ status: 'loading' })
    void getPublicEvidenceLibrary(controller.signal)
      .then((payload) => {
        if (controller.signal.aborted) return
        setResources({ status: 'ready', library: normalizeEvidenceLibrary(payload) })
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return
        setResources({ status: 'error', error: reason instanceof Error ? reason : new Error('문헌 근거 로드 실패') })
      })
    return () => controller.abort()
  }, [nonce])

  return { resources, reload: () => setNonce((value) => value + 1) }
}

function SourceRef({ source }: { source: EvidenceSource }) {
  const needsCheck = source.verification === 'needs_catalog_check'
  const role = source.role.replace('SMAF 지표별 점수곡선 배정·매개변수의 운영 프로토콜.', 'SMAF 지표별 점수곡선 배정 기준입니다.')
  return (
    <li className={`evidence-source ${needsCheck ? 'evidence-source--check' : ''}`} id={`src-${source.id}`}>
      <div className="evidence-source__head">
        <span className="evidence-source__cite">
          {source.authors}{source.year ? ` (${source.year})` : ''}. <span className="evidence-source__title">{source.title}</span>. {source.venue}.
        </span>
        {needsCheck
          ? <StatusBadge tone="amber">서지 확인 필요</StatusBadge>
          : <StatusBadge tone="green">검증됨</StatusBadge>}
      </div>
      <p className="evidence-source__role">{role}</p>
      <div className="evidence-source__meta">
        {source.identifier.kind === 'doi'
          ? <a href={`https://doi.org/${source.identifier.value}`} target="_blank" rel="noopener noreferrer">DOI: {source.identifier.value} <span className="sr-only">(새 창에서 열기)</span> <ExternalLink size={13} aria-hidden="true" /></a>
          : source.url
            ? <a href={source.url} target="_blank" rel="noopener noreferrer">{source.url.replace(/^https?:\/\//, '')} <span className="sr-only">(새 창에서 열기)</span> <ExternalLink size={13} aria-hidden="true" /></a>
            : <span className="mono">{source.identifier.value}</span>}
      </div>
    </li>
  )
}

function EvidenceMeter({ evidenceIds, verificationById }: {
  evidenceIds: string[]
  verificationById: Map<string, EvidenceVerification>
}) {
  const strength = evidenceStrength(evidenceIds, verificationById)
  if (strength.total === 0) return null
  const label = `검증 근거 ${strength.verified}건${strength.needsCheck > 0 ? `, 서지 확인 필요 ${strength.needsCheck}건` : ''}`
  const pips = [
    ...Array.from({ length: strength.verified }, (_, i) => `v${i}`),
    ...Array.from({ length: strength.needsCheck }, (_, i) => `c${i}`),
  ]
  return (
    <div className="evidence-meter" data-level={strength.level}>
      <dt>근거</dt>
      <dd>
        <span className="evidence-meter__bar" role="img" aria-label={label}>
          {pips.map((key) => (
            <span
              className={`evidence-meter__pip ${key.startsWith('v') ? 'evidence-meter__pip--verified' : 'evidence-meter__pip--check'}`}
              key={key}
            />
          ))}
        </span>
        <span className="evidence-meter__text" aria-hidden="true">
          검증 {strength.verified}{strength.needsCheck > 0 ? ` · 확인필요 ${strength.needsCheck}` : ''}
        </span>
      </dd>
    </div>
  )
}

function LiteratureQa() {
  const [enabled, setEnabled] = useState(false)
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    void getRuntimeStatus(controller.signal)
      .then((payload) => setEnabled(normalizeRuntimeStatus(payload).qaEnabled))
      .catch(() => setEnabled(false))
    return () => controller.abort()
  }, [])

  if (!enabled) return null

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const trimmed = question.trim()
    if (trimmed.length < 2 || pending) return
    setPending(true)
    setError(null)
    setAnswer(null)
    void askLiteratureQa(trimmed)
      .then((result) => setAnswer(result.answer))
      .catch(() => setError('답변을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'))
      .finally(() => setPending(false))
  }

  return (
    <section className="qa-box" aria-label="문헌 근거 질문">
      <form className="qa-box__form" onSubmit={submit} aria-busy={pending}>
        <input
          type="text"
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder="지표·기준·문헌에 대해 질문하세요 (예: pH 적정 범위의 근거는 무엇인가요?)"
          maxLength={500}
          aria-label="질문"
        />
        <button className="button button--primary" type="submit" disabled={pending || question.trim().length < 2}>
          <Send size={18} aria-hidden="true" /> {pending ? '답변 중' : '질문'}
        </button>
      </form>
      {error ? <p className="qa-box__error" role="alert">{error}</p> : null}
      <div className="qa-box__result" role="status" aria-live="polite">
        {answer ? <div className="qa-box__answer">{answer}</div> : null}
      </div>
    </section>
  )
}

export function EvidenceLibraryPage({ embedded = false }: { embedded?: boolean } = {}) {
  const system = useSoilSystem().key
  const { resources, reload } = useEvidenceLibrary()
  const [query, setQuery] = useState('')

  const sourceById = useMemo(() => {
    if (resources.status !== 'ready') return new Map<string, EvidenceSource>()
    return new Map(resources.library.sources.map((source) => [source.id, source]))
  }, [resources])

  const verificationById = useMemo(() => {
    const map = new Map<string, EvidenceVerification>()
    for (const [id, source] of sourceById) map.set(id, source.verification)
    return map
  }, [sourceById])

  const filteredIndicators = useMemo(() => {
    if (resources.status !== 'ready') return []
    const needle = query.trim().toLowerCase()
    const items = resources.library.indicators
    if (!needle) return items
    return items.filter((indicator) =>
      indicator.displayName.toLowerCase().includes(needle) ||
      indicator.key.toLowerCase().includes(needle) ||
      domainLabel(indicator.domain).toLowerCase().includes(needle) ||
      directionLabel(indicator.scoringCandidate.direction).toLowerCase().includes(needle),
    )
  }, [resources, query])

  if (resources.status === 'loading') {
    return <PageSkeleton label="문헌 근거 라이브러리를 불러오는 중입니다." />
  }
  if (resources.status === 'error') {
    return <ErrorState pageTitle={embedded ? undefined : '문헌 근거·Q&A'} title="문헌 근거 라이브러리를 불러올 수 없습니다" error={resources.error} onRetry={reload} />
  }

  const { library } = resources
  const byDomain = DOMAIN_ORDER
    .map((domain) => ({ domain, items: filteredIndicators.filter((indicator) => indicator.domain === domain) }))
    .filter((group) => group.items.length > 0)

  return (
    <div className="evidence-page">
      {embedded ? null : (
        <div className="evidence-page__head">
          <h1 className="sr-only">문헌 근거·Q&A</h1>
        </div>
      )}

      <LiteratureQa />

      <dl className="evidence-counts">
        <div><dt>문헌 출처</dt><dd>{library.counts.sources}<span>검증 {library.counts.sourcesVerified} · 확인필요 {library.counts.sourcesNeedsCheck}</span></dd></div>
        <div><dt>근거 발췌문</dt><dd>{library.counts.chunks}</dd></div>
        <div><dt>근거를 정리한 지표</dt><dd>{library.counts.indicators}</dd></div>
      </dl>

      <section className="evidence-section" aria-labelledby="evidence-indicators-title">
        <div className="evidence-section__head">
          <h2 id="evidence-indicators-title">지표별 점수 기준과 근거</h2>
          <label className="evidence-search">
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="지표·영역·방향 검색 (예: pH, 생물성, 상향형)"
              aria-label="지표 검색"
            />
          </label>
        </div>

        {byDomain.length === 0
          ? <p className="evidence-empty">검색 결과가 없습니다.</p>
          : byDomain.map((group) => (
            <div className="evidence-domain" key={group.domain}>
              <h3>{domainLabel(group.domain)}</h3>
              <ul className="evidence-indicator-list">
                {group.items.map((indicator) => (
                  <li className="evidence-indicator" key={indicator.key}>
                    <div className="evidence-indicator__top">
                      <span className="evidence-indicator__name">{indicator.displayName}</span>
                      <div className="evidence-indicator__badges">
                        <StatusBadge tone="navy">{directionLabel(indicator.scoringCandidate.direction)}</StatusBadge>
                        {indicator.mdsStatus === 'excluded_bd_collinear'
                          ? <StatusBadge tone="neutral">MDS 제외·중복</StatusBadge>
                          : null}
                      </div>
                    </div>
                    <dl className="evidence-indicator__facts">
                      <div><dt>기준값</dt><dd>{system === 'paddy' && indicator.key === 'bulk_density' ? 'CASH 토성 묶음별 관측 분포 기준(기본) · NRCS 밭작물 기준(논 적용 주의, 선택)' : indicator.scoringCandidate.thresholdCandidate}{indicator.key !== 'soil_hardness' && (system === 'paddy' ? knownIndicator(indicator.key, 'paddy')?.unit : indicator.scoringCandidate.unit) ? ` ${system === 'paddy' ? knownIndicator(indicator.key, 'paddy')?.unit : indicator.scoringCandidate.unit}` : ''}</dd></div>
                      {indicator.scoringCandidate.note ? <div><dt>비고</dt><dd>{indicator.scoringCandidate.note}</dd></div> : null}
                      <EvidenceMeter evidenceIds={indicator.evidenceIds} verificationById={verificationById} />
                    </dl>
                    <div className="evidence-indicator__refs">
                      {indicator.evidenceIds.map((id) => {
                        const source = sourceById.get(id)
                        if (!source) return null
                        const needsCheck = source.verification === 'needs_catalog_check'
                        return (
                          <a className={`evidence-chip ${needsCheck ? 'evidence-chip--check' : ''}`} href={`#src-${id}`} key={id}>
                            {needsCheck ? <TriangleAlert size={12} aria-hidden="true" /> : null}
                            {source.authors.split(',')[0]}{source.year ? ` ${source.year}` : ''}
                          </a>
                        )
                      })}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
      </section>

      <section className="evidence-section" aria-labelledby="evidence-sources-title">
        <h2 id="evidence-sources-title">참고문헌</h2>
        <ol className="evidence-source-list">
          {library.sources.map((source) => <SourceRef source={source} key={source.id} />)}
        </ol>
      </section>
    </div>
  )
}
