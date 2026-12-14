import { describe, expect, it, vi } from 'vitest'
import { askLiteratureQa } from '../api/client'

function response(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  }))
}

describe('QA API client', () => {
  it('posts the question to the same-origin QA endpoint and returns the typed answer', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      response({ answer: '자료 기준으로는 유기물 함량이 대표 지표입니다.', model: 'test-model' }),
    )

    const result = await askLiteratureQa('유기물 함량의 근거 문헌은?')

    expect(result).toEqual({ answer: '자료 기준으로는 유기물 함량이 대표 지표입니다.', model: 'test-model' })
    expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual(['/api/v1/qa'])
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ question: '유기물 함량의 근거 문헌은?' }),
    })
  })

  it('rejects answers that do not match the QA response contract', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => response({ answer: 42 }))

    await expect(askLiteratureQa('pH 기준은?')).rejects.toThrow('답변 응답 형식이 올바르지 않습니다.')
  })

  it('surfaces FastAPI detail messages as typed errors', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => response({ detail: '허용되지 않은 질문입니다.' }, 422))

    await expect(askLiteratureQa('')).rejects.toEqual(
      expect.objectContaining({ status: 422, message: '허용되지 않은 질문입니다.', name: 'ApiError' }),
    )
  })

  it('surfaces the backend error-envelope message without inventing a fallback result', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => response({
      error: { code: 'qa_rate_limited', message: '질문이 너무 잦습니다. 잠시 후 다시 시도해 주세요.' },
      request_id: 'request-test',
    }, 429))

    await expect(askLiteratureQa('토성 분류 기준은?')).rejects.toEqual(
      expect.objectContaining({ status: 429, message: '질문이 너무 잦습니다. 잠시 후 다시 시도해 주세요.', name: 'ApiError' }),
    )
  })
})
