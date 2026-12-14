import { afterEach, describe, expect, it } from 'vitest'
import {
  activeAdoption,
  ADOPTION_REASON_MAX,
  adoptionKey,
  isAdoptedFramework,
  makeAdoption,
  persistAdoption,
  readAdoption,
} from '../observed/framework-adoption'

describe('확정본(F12)', () => {
  afterEach(() => localStorage.clear())
  const fw = { id: 'fw-abc', name: '문헌형' }

  it('근거 없이는 유효한 확정본이 아니다', () => {
    expect(isAdoptedFramework(makeAdoption(fw, 'sha', '   '))).toBe(false)
    const record = makeAdoption(fw, 'sha', '민감도가 가장 높음')
    expect(isAdoptedFramework(record)).toBe(true)
    expect(makeAdoption(fw, 'sha', 'x'.repeat(ADOPTION_REASON_MAX + 50)).reason.length).toBe(ADOPTION_REASON_MAX)
  })

  it('저장 후 다시 읽고, 해제하면 지운다', () => {
    const key = adoptionKey('upland')
    const record = makeAdoption(fw, 'sha', '민감도가 가장 높음', new Date('2026-10-02T00:00:00Z'))
    persistAdoption(key, record)
    expect(readAdoption(key)).toEqual(record)
    persistAdoption(key, null)
    expect(readAdoption(key)).toBeNull()
  })

  it('밭·논 기록을 나눠 저장한다', () => {
    expect(adoptionKey('upland')).not.toBe(adoptionKey('paddy'))
  })

  it('가리키는 체계가 없거나 자료가 다르면 확정본을 보이지 않는다', () => {
    const record = makeAdoption(fw, 'sha-1', '근거')
    expect(activeAdoption(record, [{ id: 'fw-abc' }], 'sha-1')).toEqual(record)
    expect(activeAdoption(record, [{ id: 'fw-other' }], 'sha-1')).toBeNull()
    expect(activeAdoption(record, [{ id: 'fw-abc' }], 'sha-2')).toBeNull()
    expect(activeAdoption(null, [{ id: 'fw-abc' }], 'sha-1')).toBeNull()
  })

  it('형식이 다른 기록은 읽지 않는다', () => {
    const key = adoptionKey('upland')
    localStorage.setItem(key, JSON.stringify({ frameworkId: 'x' }))
    expect(readAdoption(key)).toBeNull()
    localStorage.setItem(key, '{not json')
    expect(readAdoption(key)).toBeNull()
  })
})
