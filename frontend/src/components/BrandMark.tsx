// 브랜드 기호 '떼알'(2026-10-05 연구자 선택): 흙 알갱이가 뭉친 떼알(입단) 구조 = 지표끼리 이어진 상관 네트워크.
// 먹색 타일 + 흰 기호, 이음선·가운데 알갱이는 농담(투명도)으로. 색은 CSS 변수(--brand-tile·--brand-glyph)라 다크 모드에서 뒤집힌다.
// 파비콘(public/favicon.svg)도 같은 도형이다 — 모양을 바꾸면 둘 다 바꾼다.
export function BrandMark({ size = 32, className }: { size?: number; className?: string }) {
  return (
    <svg className={`brand-mark${className ? ` ${className}` : ''}`} width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <rect className="brand-mark__tile" width="64" height="64" rx="14" />
      <path className="brand-mark__link" d="M21 25L33 31M39.5 19L33 31M45 36.5L33 31M26 43L33 31M21 25L26 43M39.5 19L45 36.5" />
      <circle className="brand-mark__grain" cx="21" cy="25" r="7" />
      <circle className="brand-mark__grain" cx="39.5" cy="19" r="5.2" />
      <circle className="brand-mark__grain" cx="45" cy="36.5" r="8" />
      <circle className="brand-mark__grain" cx="26" cy="43" r="6.5" />
      <circle className="brand-mark__grain brand-mark__grain--core" cx="33" cy="31" r="3.4" />
    </svg>
  )
}
