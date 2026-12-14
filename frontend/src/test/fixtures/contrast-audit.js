// 대비 실측(브라우저에서 실행). 보이는 글자마다 실제 겹쳐 그려진 배경(조상 배경을 캔버스에 차례로 칠해 합성)과
// 글자색(투명도 포함)을 합성해 WCAG 대비를 잰다. 선(입력칸·단추·판 테두리)은 둘러싼 배경과의 대비(3:1 기준).
(() => {
  const canvas = document.createElement('canvas')
  canvas.width = 1
  canvas.height = 1
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const paint = (layers) => {
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, 1, 1)
    for (const color of layers) {
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 1, 1)
    }
    return Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3)
  }
  const transparent = (c) => !c || c === 'transparent' || /rgba\(0, 0, 0, 0\)$/.test(c) || /\/ 0\)$/.test(c)
  const bgLayers = (el) => {
    const layers = []
    for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
      const bg = getComputedStyle(node).backgroundColor
      if (!transparent(bg)) layers.unshift(bg)
      if (layers.length && paint([layers[0]]) && !/\/ 0\.|, 0\.\d+\)/.test(layers[0])) break
    }
    const root = getComputedStyle(document.documentElement).backgroundColor
    if (!transparent(root)) layers.unshift(root)
    return layers
  }
  const lum = ([r, g, b]) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
  }
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
  const visible = (el) => {
    const r = el.getBoundingClientRect()
    if (r.width < 1 || r.height < 1) return false
    const s = getComputedStyle(el)
    return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05 && !el.closest('[aria-hidden="true"] svg')
  }
  const label = (el) => {
    const cls = typeof el.className === 'string' ? el.className.split(' ').filter(Boolean)[0] : ''
    return `${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}`
  }
  const text = []
  for (const el of document.querySelectorAll('body *')) {
    if (['SCRIPT', 'STYLE', 'SVG', 'PATH'].includes(el.tagName.toUpperCase())) continue
    const own = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim()).map((n) => n.textContent.trim()).join(' ')
    if (!own || !visible(el)) continue
    const s = getComputedStyle(el)
    const bg = paint(bgLayers(el))
    const fg = paint([...bgLayers(el), s.color])
    const size = parseFloat(s.fontSize)
    const bold = Number(s.fontWeight) >= 700
    const large = size >= 24 || (bold && size >= 18.66)
    text.push({ el: label(el), t: own.slice(0, 24), r: Math.round(ratio(fg, bg) * 100) / 100, large })
  }
  const lines = []
  for (const el of document.querySelectorAll('input, select, textarea, button, .content-panel, .button, [role="tab"], .seg__btn')) {
    if (!visible(el)) continue
    const s = getComputedStyle(el)
    const w = parseFloat(s.borderTopWidth)
    if (!w || transparent(s.borderTopColor)) continue
    const parentBg = paint(bgLayers(el.parentElement || el))
    const line = paint([...bgLayers(el.parentElement || el), s.borderTopColor])
    lines.push({ el: label(el), r: Math.round(ratio(line, parentBg) * 100) / 100, w })
  }
  const failAA = text.filter((x) => x.r < (x.large ? 3 : 4.5))
  const failAAA = text.filter((x) => x.r < (x.large ? 4.5 : 7))
  const by = (list) => Object.entries(list.reduce((m, x) => { m[x.el] = (m[x.el] || 0) + 1; return m }, {})).sort((a, b) => b[1] - a[1]).slice(0, 8)
  return {
    texts: text.length,
    minText: text.reduce((m, x) => Math.min(m, x.r), 99),
    failAA: failAA.length,
    failAAA: failAAA.length,
    aaaTop: by(failAAA),
    aaSamples: failAA.slice(0, 5),
    lines: lines.length,
    linesUnder3: lines.filter((x) => x.r < 3).length,
    lineTop: by(lines.filter((x) => x.r < 3)),
  }
})()
