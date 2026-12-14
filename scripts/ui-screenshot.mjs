// 일회성 UI 검증 스크린샷 — vite preview + chromium으로 주요 페이지를 캡처한다.
// 사용: node scripts/ui-screenshot.mjs [outDir]
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'

const port = 4177
const baseUrl = `http://localhost:${port}`
const outDir = process.argv[2] || '/tmp/soil-ui-shots'
mkdirSync(outDir, { recursive: true })

const pages = [
  ['hub', '/projects/observed-upland'],
  ['distribution', '/projects/observed-upland/distribution'],
  ['indicators', '/projects/observed-upland/indicators'],
  ['scoring', '/projects/observed-upland/scoring'],
  ['integration', '/projects/observed-upland/integration'],
  ['validation', '/projects/observed-upland/validation'],
  ['data', '/projects/observed-upland/data'],
]

const preview = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', 'localhost', '--port', String(port)], {
  stdio: 'ignore',
})

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(baseUrl)
      if (res.ok) return
    } catch {
      // Preview may refuse connections during its first startup ticks.
    }
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error('preview not ready')
}

try {
  await waitForServer()
  const executablePath = process.env.CHROMIUM_PATH || [
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
  ].find((c) => existsSync(c))
  const browser = await chromium.launch({ ...(executablePath ? { executablePath } : {}), args: ['--no-sandbox'] })
  for (const [w, h, tag] of [[1440, 900, 'd'], [390, 844, 'm']]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 })
    const page = await ctx.newPage()
    await page.route('**/health/live', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'ok',
        mode: 'public_demo',
        observed_research_enabled: false,
        observed_evaluation_enabled: false,
        qa_enabled: false,
      }),
    }))
    for (const [name, path] of pages) {
      await page.goto(`${baseUrl}${path}`, { waitUntil: 'networkidle' })
      await page.waitForTimeout(600)
      await page.screenshot({ path: `${outDir}/${name}-${tag}${w}.png`, fullPage: true })
    }
    await ctx.close()
  }
  await browser.close()
  console.log('shots saved to', outDir)
} finally {
  preview.kill('SIGTERM')
}
