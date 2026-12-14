import { ChevronDown } from 'lucide-react'

/**
 * 접기·펼치기 줄 오른쪽 끝 화살표(2026-10-05 A안). <details>/<summary>는 CSS(.disc[open])가, 단추는 aria-expanded가
 * 회전을 정한다 — 이 부품은 그리기만 한다. 줄 모양은 styles.css의 `.disc`.
 */
export function DisclosureChevron() {
  return <ChevronDown className="disc__chev" size={16} aria-hidden="true" />
}
