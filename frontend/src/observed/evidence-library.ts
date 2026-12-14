// Types and a fail-closed normalizer for the public literature-evidence library
// (`/evidence-library-v0.1.json`). The artifact backs indicator scoring candidates with
// verifiable citations; it holds no PII and no confirmed scores.

import { knownIndicator } from '../workspace/catalog'
import { indicatorDisplayName } from './indicator-names'

export type EvidenceVerification = 'verified' | 'needs_catalog_check'
export type EvidenceDomain = 'physical' | 'chemical' | 'biological' | string
export type ScoreDirection = 'more' | 'less' | 'optimum'

export interface EvidenceIdentifier {
  kind: string
  value: string
}

export interface EvidenceSource {
  id: string
  type: string
  authors: string
  year: number | null
  title: string
  venue: string
  identifier: EvidenceIdentifier
  url: string
  verification: EvidenceVerification
  role: string
  verifiedAlternative: string[]
}

export interface EvidenceChunk {
  id: string
  sourceId: string
  claimType: string
  indicators: string[]
  text: string
}

export interface ScoringCandidate {
  direction: ScoreDirection
  curve: string
  thresholdCandidate: string
  unit: string | null
  status: 'pending_expert_review'
  confirmationRequired: boolean
  note: string | null
}

export type MdsStatus = 'mds_candidate' | 'excluded_bd_collinear' | string

export interface EvidenceIndicator {
  key: string
  displayName: string
  domain: EvidenceDomain
  mdsStatus: MdsStatus
  scoringCandidate: ScoringCandidate
  evidenceIds: string[]
  evidenceCount: number
}

export interface EvidenceLibrary {
  schemaVersion: string
  generatedAtUtc: string
  status: string
  disclaimer: string
  counts: {
    sources: number
    sourcesVerified: number
    sourcesNeedsCheck: number
    chunks: number
    indicators: number
  }
  sources: EvidenceSource[]
  chunks: EvidenceChunk[]
  indicators: EvidenceIndicator[]
  contentSha256: string
}

function asRecord(value: unknown, context: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`문헌 라이브러리 형식 오류: ${context}`)
  }
  return value as Record<string, unknown>
}

function asString(value: unknown, context: string): string {
  if (typeof value !== 'string') throw new Error(`문헌 라이브러리 형식 오류: ${context}`)
  return value
}

function asStringArray(value: unknown, context: string): string[] {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
    throw new Error(`문헌 라이브러리 형식 오류: ${context}`)
  }
  return value as string[]
}

function asNumber(value: unknown, context: string): number {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    throw new Error(`문헌 라이브러리 형식 오류: ${context}`)
  }
  return value
}

export function normalizeEvidenceLibrary(payload: unknown): EvidenceLibrary {
  const root = asRecord(payload, 'root')
  const counts = asRecord(root.counts, 'counts')

  const sources = (root.sources as unknown[]).map((entry, index) => {
    const record = asRecord(entry, `sources[${index}]`)
    const identifier = asRecord(record.identifier, `sources[${index}].identifier`)
    const yearValue = record.year
    return {
      id: asString(record.id, `sources[${index}].id`),
      type: asString(record.type, `sources[${index}].type`),
      authors: asString(record.authors, `sources[${index}].authors`),
      year: yearValue === null ? null : asNumber(yearValue, `sources[${index}].year`),
      title: asString(record.title, `sources[${index}].title`),
      venue: asString(record.venue, `sources[${index}].venue`),
      identifier: {
        kind: asString(identifier.kind, `sources[${index}].identifier.kind`),
        value: asString(identifier.value, `sources[${index}].identifier.value`),
      },
      url: asString(record.url, `sources[${index}].url`),
      verification: asString(record.verification, `sources[${index}].verification`) as EvidenceVerification,
      role: asString(record.role, `sources[${index}].role`),
      verifiedAlternative: Array.isArray(record.verified_alternative)
        ? asStringArray(record.verified_alternative, `sources[${index}].verified_alternative`)
        : [],
    }
  })

  const chunks = (root.chunks as unknown[]).map((entry, index) => {
    const record = asRecord(entry, `chunks[${index}]`)
    return {
      id: asString(record.id, `chunks[${index}].id`),
      sourceId: asString(record.source_id, `chunks[${index}].source_id`),
      claimType: asString(record.claim_type, `chunks[${index}].claim_type`),
      indicators: asStringArray(record.indicators, `chunks[${index}].indicators`),
      text: asString(record.text, `chunks[${index}].text`),
    }
  })

  const indicators = (root.indicators as unknown[]).map((entry, index) => {
    const record = asRecord(entry, `indicators[${index}]`)
    const candidate = asRecord(record.scoring_candidate, `indicators[${index}].scoring_candidate`)
    const unitValue = candidate.unit
    const noteValue = candidate.note
    return {
      key: asString(record.key, `indicators[${index}].key`),
      displayName: indicatorDisplayName(asString(record.display_name, `indicators[${index}].display_name`)),
      domain: asString(record.domain, `indicators[${index}].domain`),
      mdsStatus: asString(record.mds_status, `indicators[${index}].mds_status`),
      scoringCandidate: {
        direction: asString(candidate.direction, `indicators[${index}].direction`) as ScoreDirection,
        curve: asString(candidate.curve, `indicators[${index}].curve`),
        thresholdCandidate: asString(candidate.threshold_candidate, `indicators[${index}].threshold_candidate`),
        unit: unitValue === null ? null : asString(unitValue, `indicators[${index}].unit`),
        status: 'pending_expert_review' as const,
        confirmationRequired: candidate.confirmation_required === true,
        note: noteValue === null ? null : asString(noteValue, `indicators[${index}].note`),
      },
      evidenceIds: asStringArray(record.evidence_ids, `indicators[${index}].evidence_ids`),
      evidenceCount: asNumber(record.evidence_count, `indicators[${index}].evidence_count`),
    }
  })

  return {
    schemaVersion: asString(root.schema_version, 'schema_version'),
    generatedAtUtc: asString(root.generated_at_utc, 'generated_at_utc'),
    status: asString(root.status, 'status'),
    disclaimer: asString(root.disclaimer, 'disclaimer'),
    counts: {
      sources: asNumber(counts.sources, 'counts.sources'),
      sourcesVerified: asNumber(counts.sources_verified, 'counts.sources_verified'),
      sourcesNeedsCheck: asNumber(counts.sources_needs_check, 'counts.sources_needs_check'),
      chunks: asNumber(counts.chunks, 'counts.chunks'),
      indicators: asNumber(counts.indicators, 'counts.indicators'),
    },
    sources,
    chunks,
    indicators,
    contentSha256: asString(root.content_sha256, 'content_sha256'),
  }
}

export type EvidenceLevel = 'strong' | 'partial' | 'none'

export interface EvidenceStrength {
  verified: number
  needsCheck: number
  total: number
  level: EvidenceLevel
}

// Count, per indicator, how many of its linked sources are verified vs. still
// pending a bibliographic check. Only ids that resolve to a known source are
// counted, so the meter always matches the citation chips rendered on screen.
// `level` is a display bucket over the verified count (not a fabricated score):
// two+ verified = strong, one = partial, none = no verified backing yet.
export function evidenceStrength(
  evidenceIds: string[],
  verificationById: Map<string, EvidenceVerification>,
): EvidenceStrength {
  let verified = 0
  let needsCheck = 0
  for (const id of evidenceIds) {
    const verification = verificationById.get(id)
    if (verification === 'verified') verified += 1
    else if (verification === 'needs_catalog_check') needsCheck += 1
  }
  const total = verified + needsCheck
  const level: EvidenceLevel = verified >= 2 ? 'strong' : verified === 1 ? 'partial' : 'none'
  return { verified, needsCheck, total, level }
}

const DIRECTION_LABEL: Record<ScoreDirection, string> = {
  more: '상향형',
  less: '하향형',
  optimum: '최적범위형',
}

export function directionLabel(direction: ScoreDirection): string {
  return DIRECTION_LABEL[direction] ?? direction
}

const DOMAIN_LABEL: Record<string, string> = {
  chemical: '화학성',
  physical: '물리성',
  biological: '생물성',
  texture: '토성',
}

export function domainLabel(domain: string): string {
  return DOMAIN_LABEL[domain] ?? domain
}

// 근거 칩용 짧은 라벨: 저자 목록은 첫 저자 + '외', 기관명은 그대로, 연도가 있으면 붙인다.
// 원문 인용은 title tooltip으로 따로 보여 준다(과장 없이 출처만 표기).
export function evidenceSourceLabel(source: EvidenceSource): string {
  const year = source.year ? ` (${source.year})` : ''
  const authors = source.authors.trim()
  if (!authors) return source.title || source.id
  if (authors.includes(',')) return `${authors.split(',')[0].trim()} 외${year}`
  return `${authors}${year}`
}

export interface EvidenceSourceRef {
  id: string
  label: string
  citation: string
  url: string
}

// source id → 표시용 참조. 알 수 없는 id는 id 자체를 라벨로 돌려주어 화면이 비지 않게 한다.
export function sourceRefsById(library: EvidenceLibrary): Map<string, EvidenceSourceRef> {
  const map = new Map<string, EvidenceSourceRef>()
  for (const source of library.sources) {
    const citation = [source.authors, source.year ? `(${source.year})` : null, source.title]
      .filter(Boolean)
      .join(' ')
    map.set(source.id, { id: source.id, label: evidenceSourceLabel(source), citation, url: source.url })
  }
  return map
}

// 지표 key → 단위. 라이브러리에 단위가 있는 지표만 담는다(없으면 지어내지 않는다).
export function unitByIndicatorKey(library: EvidenceLibrary, landUse: 'upland' | 'paddy' = 'upland'): Map<string, string> {
  const map = new Map<string, string>()
  for (const indicator of library.indicators) {
    const unit = landUse === 'paddy' ? knownIndicator(indicator.key, 'paddy')?.unit : indicator.scoringCandidate.unit
    if (unit) map.set(indicator.key, unit)
  }
  return map
}
