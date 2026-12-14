import { describe, expect, it } from 'vitest'
import html from '../../index.html?raw'

// 프로덕션에 서빙되는 정적 head(dist는 frontend/index.html에서 빌드).
// 합성·데모 시절 문구가 되살아나지 않도록, 실측 서비스 톤을 게이트로 고정한다.
function metaContent(source: string, matcher: RegExp): string | null {
  const tag = source.match(new RegExp(`<meta[^>]*${matcher.source}[^>]*>`, 'i'))?.[0]
  return tag?.match(/content="([^"]*)"/i)?.[1] ?? null
}

describe('frontend/index.html head', () => {
  it('한국어 문서로 선언한다', () => {
    expect(html).toMatch(/<html lang="ko">/)
  })

  it('제목과 설명에서 합성·데모 프레이밍을 제거했다', () => {
    const title = html.match(/<title>([^<]*)<\/title>/)?.[1] ?? ''
    const description = metaContent(html, /name="description"/) ?? ''
    for (const text of [title, description]) {
      expect(text).not.toMatch(/합성|데모/)
    }
    expect(title).toContain('토양건강성')
    expect(description).toContain('실측')
  })

  it('공유용 OG·트위터 메타를 제공한다', () => {
    expect(metaContent(html, /property="og:title"/)).toBeTruthy()
    expect(metaContent(html, /property="og:description"/)).toBeTruthy()
    expect(metaContent(html, /name="twitter:card"/)).toBe('summary')
  })
})
