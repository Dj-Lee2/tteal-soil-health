import { describe, expect, it } from 'vitest'
import evidenceLibrary from '../../public/evidence-library-v0.1.json'
import { evidenceStrength, normalizeEvidenceLibrary, type EvidenceVerification } from '../observed/evidence-library'

const library = normalizeEvidenceLibrary(evidenceLibrary)
const verificationById = new Map<string, EvidenceVerification>(
  library.sources.map((source) => [source.id, source.verification]),
)

describe('evidenceStrength', () => {
  it('splits linked sources into verified vs. needs-check counts', () => {
    const s = evidenceStrength(['a', 'b', 'c'], new Map<string, EvidenceVerification>([
      ['a', 'verified'],
      ['b', 'verified'],
      ['c', 'needs_catalog_check'],
    ]))
    expect(s).toEqual({ verified: 2, needsCheck: 1, total: 3, level: 'strong' })
  })

  it('buckets the verified count into strong / partial / none', () => {
    const v = (verified: number): EvidenceVerification[] => Array.from({ length: verified }, () => 'verified')
    const strengthOf = (verified: number, needsCheck = 0) => {
      const ids = [...v(verified).map((_, i) => `v${i}`), ...Array.from({ length: needsCheck }, (_, i) => `c${i}`)]
      const map = new Map<string, EvidenceVerification>(
        ids.map((id) => [id, id.startsWith('v') ? 'verified' : 'needs_catalog_check']),
      )
      return evidenceStrength(ids, map).level
    }
    expect(strengthOf(2)).toBe('strong')
    expect(strengthOf(3)).toBe('strong')
    expect(strengthOf(1)).toBe('partial')
    expect(strengthOf(0, 2)).toBe('none') // only unverified sources → no verified backing yet
    expect(strengthOf(0, 0)).toBe('none')
  })

  it('ignores ids that do not resolve to a known source, matching the on-screen chips', () => {
    const s = evidenceStrength(['smaf-andrews-2004', 'does-not-exist'], verificationById)
    // 'does-not-exist' is dropped; only the resolvable verified id is counted.
    expect(s).toEqual({ verified: 1, needsCheck: 0, total: 1, level: 'partial' })
  })

  it('every indicator in the shipped library resolves to at least one verified source', () => {
    for (const indicator of library.indicators) {
      const s = evidenceStrength(indicator.evidenceIds, verificationById)
      expect(s.total).toBeGreaterThan(0)
      expect(s.verified).toBeGreaterThanOrEqual(1)
    }
  })
})
