import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import axe from 'axe-core'
import { strToU8, zipSync } from 'fflate'
import { chromium } from 'playwright-core'

const port = Number(process.env.SOIL_SMOKE_PORT ?? 41_000 + (process.pid % 20_000))
const externalBaseUrl = process.env.SOIL_SMOKE_BASE_URL?.replace(/\/$/, '')
const baseUrl = externalBaseUrl || `http://127.0.0.1:${port}`
const projectRoutes = [
  ['/projects/observed-upland', '개요'],
  ['/projects/observed-upland/overview', '개요'],
  ['/projects/observed-upland/data', '0 자료 확인'],
  ['/projects/observed-upland/distribution', '1 분포·전처리'],
  ['/projects/observed-upland/indicators', '2 대표지표 선발'],
  ['/projects/observed-upland/flow', '노드 흐름'],
  ['/projects/observed-upland/scoring', '3 점수화'],
  ['/projects/observed-upland/integration', '4 가중·통합'],
  ['/projects/observed-upland/validation', '5 검증·저장'],
  ['/projects/observed-upland/assessment', '6 건강성 평가'],
  ['/projects/observed-upland/compare', '점수화 함수 비교'],
  ['/projects/observed-upland/diagnosis', '내 포장 진단'],
  ['/projects/observed-upland/methods', '계산 방법'],
  ['/projects/observed-upland/evidence', '문헌 근거·Q&A'],
  ['/projects/observed-upland/regions', '권역 자료'],
  ['/projects/observed-upland/methods?tab=regions', '권역 자료'],
]
const workspaceRoutes = [
  ['/home', '프로젝트'],
  ['/new', '새 분석'],
  ['/evaluate', '평가체계로 평가'],
  ['/projects', '프로젝트'],
  ['/data/mine', '새 분석'],
  ['/data/provided', '새 분석'],
  ['/guide', '토양 측정 자료로 토양건강성 평가체계를 만들고 비교합니다'],
  ['/methods', '계산 방법'],
  ['/methods/evidence', '문헌 근거·Q&A'],
  ['/methodology', '계산 방법'],
  ['/design-system', '디자인 시스템'],
]

/** 새 분석 안 '내가 올린 자료'의 '분석 열기' — 같은 자료 프로젝트가 있으면 확인 창에서 '새 프로젝트로 처음부터'를 눌러 저장 변경을 일으킨다. */
async function createFromMyData(page) {
  await page.getByRole('button', { name: '분석 열기' }).first().click()
  const fresh = page.getByRole('dialog', { name: '이 자료로 만든 프로젝트가 있습니다' }).getByRole('button', { name: '새 프로젝트로 처음부터' })
  if (await fresh.waitFor({ timeout: 3_000 }).then(() => true, () => false)) await fresh.click()
}

/** 새 분석에서 제공 자료로 프로젝트를 만든다. 같은 자료 프로젝트가 있으면 '새 프로젝트로 처음부터'를 고른다. */
async function startProvided(page, land = '밭') {
  await page.goto(`${baseUrl}/new`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('heading', { name: '새 분석', level: 1 }).waitFor({ timeout: 15_000 })
  const before = new URL(page.url()).pathname
  await page.getByRole('button', { name: `전국 유기농 ${land} 연구자료로 시작` }).click()
  const dialog = page.getByRole('dialog', { name: '이 자료로 만든 프로젝트가 있습니다' })
  await Promise.race([
    dialog.waitFor({ timeout: 15_000 }).then(() => dialog.getByRole('button', { name: '새 프로젝트로 처음부터' }).click()),
    page.waitForURL((url) => url.pathname !== before && url.pathname.startsWith('/projects/'), { timeout: 15_000 }),
  ])
  await page.getByRole('heading', { name: '개요', level: 1 }).waitFor({ timeout: 15_000 })
  return new URL(page.url()).pathname.replace(/\/overview$/, '')
}
const UPLAND_HEADERS = [
  'URE', '미생물체 질소', '치환성 칼슘', '총질소', '치환성 나트륨', '내수성입단율', '용적밀도',
  'β-Glu', 'DHA', 'EC', 'pH', '유기물', '미생물체 탄소', 'AP', '토양호흡', '치환성 마그네슘',
  '치환성 칼륨', '유효인산', '양이온교환용량', '경도', '수분보유력',
]
const LOCAL_MATRIX_SENTINEL = '987654.321'

const preview = externalBaseUrl ? null : spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
  { cwd: process.cwd(), env: process.env, stdio: ['ignore', 'pipe', 'pipe'] },
)
let previewLog = ''
for (const stream of [preview?.stdout, preview?.stderr]) {
  stream?.on('data', (chunk) => { previewLog = `${previewLog}${String(chunk)}`.slice(-4_000) })
}

async function waitForServer() {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    if (preview && preview.exitCode !== null) {
      throw new Error(`Vite preview exited before readiness (${preview.exitCode}): ${previewLog}`)
    }
    try {
      const response = await fetch(baseUrl)
      if (response.ok) return
    } catch {
      // Vite has not bound the port yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`${baseUrl} did not become ready.`)
}

async function verifyPreviewProvenance() {
  if (preview && preview.exitCode !== null) throw new Error(`Vite preview exited before provenance check: ${previewLog}`)
  const expected = createHash('sha256').update(readFileSync('dist/index.html')).digest('hex')
  const response = await fetch(`${baseUrl}/?smoke_provenance=${expected}`, { cache: 'no-store' })
  if (!response.ok) throw new Error(`Preview provenance HTTP ${response.status}`)
  const actual = createHash('sha256').update(await response.text()).digest('hex')
  if (actual !== expected) throw new Error(`Preview provenance mismatch: expected ${expected}, got ${actual}`)
}

async function stopPreview() {
  if (!preview || preview.exitCode !== null) return
  const stopped = new Promise((resolve) => preview.once('exit', resolve))
  preview.kill('SIGTERM')
  await Promise.race([stopped, new Promise((resolve) => setTimeout(resolve, 5_000))])
}

function json(body) {
  return { status: 200, contentType: 'application/json', body: JSON.stringify(body) }
}

async function configurePublicRuntime(page) {
  await page.route('**/health/live', (route) => route.fulfill(json({
    status: 'ok',
    mode: 'public_demo',
    observed_research_enabled: false,
    observed_evaluation_enabled: false,
    qa_enabled: false,
  })))
}

function watchErrors(page) {
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  return errors
}

function workspaceTestDigest(value) {
  const serialized = JSON.stringify(value)
  let hash = 0xcbf29ce484222325n
  const prime = 0x100000001b3n
  const mask = 0xffffffffffffffffn
  for (let index = 0; index < serialized.length; index += 1) {
    const codeUnit = serialized.charCodeAt(index)
    hash = ((hash ^ BigInt(codeUnit & 0xff)) * prime) & mask
    hash = ((hash ^ BigInt(codeUnit >>> 8)) * prime) & mask
  }
  return hash.toString(16).padStart(16, '0')
}

function serializeWorkspaceCommit(workspace) {
  const manifestEntries = (records, id, sortById = true) => {
    const entries = records.map((record) => ({ id: id(record), digest: workspaceTestDigest(record) }))
    return sortById
      ? entries.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
      : entries
  }
  const manifest = {
    projects: workspace.projects
      .map((project) => ({
        id: project.id,
        digest: workspaceTestDigest(project),
        datasetId: project.datasetId,
      }))
      .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)),
    localDatasets: manifestEntries(workspace.localDatasets, (dataset) => dataset.id, false),
    datasetTombstones: manifestEntries(
      workspace.datasetTombstones,
      (tombstone) => tombstone.datasetId,
      false,
    ),
  }
  return JSON.stringify({
    schemaVersion: 'soil-workspace-authority-v3',
    revision: workspace.revision,
    digest: workspaceTestDigest(workspace),
    phase: 'committed',
    manifest,
    manifestDigest: workspaceTestDigest(manifest),
    previous: null,
  })
}

function serializeWorkspacePending(workspace, previous) {
  const top = JSON.parse(serializeWorkspaceCommit(workspace))
  const prior = JSON.parse(serializeWorkspaceCommit(previous))
  return JSON.stringify({
    ...top,
    phase: 'pending',
    previous: {
      revision: prior.revision,
      digest: prior.digest,
      manifest: prior.manifest,
      manifestDigest: prior.manifestDigest,
    },
  })
}

async function acceptLocalDatasetDeletion(page) {
  await page.getByRole('button', { name: '브라우저토양 삭제' }).click()
  const dialog = page.getByRole('dialog', { name: /브라우저토양.*자료와 이 자료로 만든 프로젝트를 삭제할까요/ })
  await dialog.getByRole('button', { name: '삭제' }).click()
}

async function workspaceFailureState(page) {
  return page.evaluate(() => {
    const raw = window.localStorage.getItem('soil.workspace.v2') ?? ''
    const commit = window.localStorage.getItem('soil.workspace.v2.commit') ?? ''
    let state = null
    let authority = null
    try { state = JSON.parse(raw); authority = JSON.parse(commit) } catch { /* preserve unreadable evidence */ }
    return {
      url: location.href,
      body: document.body.innerText.slice(0, 3500),
      rawLength: raw.length,
      revision: state?.revision,
      datasets: state?.localDatasets?.map((item) => item.id),
      projects: state?.projects?.map((item) => item.id),
      tombstones: state?.datasetTombstones?.map((item) => item.datasetId),
      authority,
    }
  })
}

function installWorkspaceStorageGate(page) {
  return page.addInitScript(() => {
    const nativeAddEventListener = window.addEventListener
    const nativeRemoveEventListener = window.removeEventListener
    const storageWrappers = new WeakMap()
    window.__workspaceStorageGate = {
      drop: false,
      hold: false,
      events: 0,
      removals: 0,
      held: [],
      seenEvents: new WeakSet(),
      seenRemovalEvents: new WeakSet(),
    }
    window.__releaseWorkspaceStorageEvents = () => {
      const held = window.__workspaceStorageGate.held.splice(0)
      window.__workspaceStorageGate.hold = false
      for (const invoke of held) invoke()
    }
    window.addEventListener = function gatedAddEventListener(type, listener, options) {
      if (type !== 'storage') return nativeAddEventListener.call(this, type, listener, options)
      const wrapped = (event) => {
        const gate = window.__workspaceStorageGate
        if (
          (event.key === 'soil.workspace.v2'
            || event.key === 'soil.workspace.v1'
            || event.key === 'soil.workspace.v2.commit'
            || event.key === 'soil.workspace.v2.authority'
            || event.key === null)
          && !gate.seenEvents.has(event)
        ) {
          gate.seenEvents.add(event)
          gate.events += 1
        }
        if (
          event.key === 'soil.workspace.v2'
          && event.newValue === null
          && !gate.seenRemovalEvents.has(event)
        ) {
          gate.seenRemovalEvents.add(event)
          gate.removals += 1
        }
        if (gate.drop) return
        const invoke = () => {
          if (typeof listener === 'function') listener.call(window, event)
          else listener.handleEvent(event)
        }
        if (gate.hold) gate.held.push(invoke)
        else invoke()
      }
      storageWrappers.set(listener, wrapped)
      return nativeAddEventListener.call(this, type, wrapped, options)
    }
    window.removeEventListener = function gatedRemoveEventListener(type, listener, options) {
      if (type !== 'storage') return nativeRemoveEventListener.call(this, type, listener, options)
      const wrapped = storageWrappers.get(listener) ?? listener
      storageWrappers.delete(listener)
      return nativeRemoveEventListener.call(this, type, wrapped, options)
    }
  })
}

async function assertNoHorizontalOverflow(page, label) {
  const result = await page.evaluate(() => ({
    viewport: window.innerWidth,
    body: document.body.scrollWidth,
    document: document.documentElement.scrollWidth,
    offenders: [...document.querySelectorAll('*')]
      .map((element) => ({ element, rect: element.getBoundingClientRect(), style: getComputedStyle(element) }))
      .filter(({ rect, style }) => style.display !== 'none' && rect.width > 0 && (rect.right > window.innerWidth + 1 || rect.left < -1))
      .slice(0, 5)
      .map(({ element, rect }) => `${element.tagName.toLowerCase()}.${String(element.className)}:${Math.round(rect.left)}..${Math.round(rect.right)}`),
  }))
  if (Math.max(result.body, result.document) > result.viewport + 1) {
    throw new Error(`${label}: horizontal overflow ${JSON.stringify(result)}`)
  }
}

async function assertMobileTouchTargets(page, label) {
  const undersized = await page.evaluate(() => [...new Set([...document.querySelectorAll('a, button:not([disabled]), summary, input[type="file"], input[type="number"], input[type="text"], input[type="search"], input:not([type]), label:has(input[type="checkbox"])')]
    .map((element) => element.matches('input') ? element.closest('label') ?? element : element))]
    .map((element) => ({ element, rect: element.getBoundingClientRect(), style: getComputedStyle(element) }))
    .filter(({ rect, style }) => style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0)
    .filter(({ rect }) => rect.width < 43.5 || rect.height < 43.5)
    .map(({ element, rect }) => `${element.tagName.toLowerCase()}[${element.getAttribute('aria-label') || element.textContent?.trim() || ''}] ${rect.width.toFixed(1)}x${rect.height.toFixed(1)}`))
  if (undersized.length) throw new Error(`${label}: touch targets below 44px: ${undersized.join(', ')}`)
}

async function assertAxe(page, label) {
  await page.evaluate(axe.source)
  const violations = await page.evaluate(async () => {
    const result = await window.axe.run(document)
    return result.violations.map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      nodes: violation.nodes.map((node) => ({ target: node.target, summary: node.failureSummary })),
    }))
  })
  if (violations.length) throw new Error(`${label}: Axe violations ${JSON.stringify(violations)}`)
}

function assertNear(actual, expected, label, tolerance = 1) {
  if (Math.abs(actual - expected) > tolerance) throw new Error(`${label}: expected ${expected}±${tolerance}, got ${actual}`)
}

async function assertAriaReferences(page, label) {
  const invalid = await page.evaluate(() => {
    const results = []
    for (const attribute of ['aria-labelledby', 'aria-controls', 'aria-describedby', 'aria-owns', 'aria-activedescendant', 'aria-details', 'aria-errormessage']) {
      for (const element of document.querySelectorAll(`[${attribute}]`)) {
        const ids = (element.getAttribute(attribute) ?? '').trim().split(/\s+/).filter(Boolean)
        for (const id of ids) {
          if (!document.getElementById(id)) {
            results.push(`${attribute}=${id} on ${element.tagName.toLowerCase()}[${element.getAttribute('aria-label') ?? element.textContent?.trim().slice(0, 40) ?? ''}]`)
          }
        }
      }
    }
    for (const element of document.querySelectorAll('label[for]')) {
      const id = element.getAttribute('for')
      if (id && !document.getElementById(id)) results.push(`for=${id} on label[${element.textContent?.trim().slice(0, 40) ?? ''}]`)
    }
    for (const element of document.querySelectorAll('td[headers], th[headers]')) {
      for (const id of (element.getAttribute('headers') ?? '').trim().split(/\s+/).filter(Boolean)) {
        if (!document.getElementById(id)) results.push(`headers=${id} on ${element.tagName.toLowerCase()}`)
      }
    }
    return results
  })
  if (invalid.length) throw new Error(`${label}: broken ARIA IDREF: ${invalid.join(' | ')}`)
}

async function assertPcaScrollableRegions(page, label) {
  const regions = page.locator('.scree-wrap[aria-label], .fw-matrix-scroll[aria-label]')
  await regions.first().waitFor({ timeout: 15_000 })
  const stats = await regions.evaluateAll((elements) => elements.map((element) => ({
    label: element.getAttribute('aria-label'),
    tabIndex: element.tabIndex,
    clientWidth: element.clientWidth,
    scrollWidth: element.scrollWidth,
  })))
  if (stats.length !== 3 || stats.some((entry) => entry.tabIndex !== 0 || entry.scrollWidth <= entry.clientWidth)) {
    throw new Error(`${label}: PCA scroll regions not keyboard-accessible ${JSON.stringify(stats)}`)
  }
  for (let index = 0; index < stats.length; index += 1) {
    await regions.nth(index).focus()
    if (!await regions.nth(index).evaluate((element) => element === document.activeElement)) {
      throw new Error(`${label}: PCA scroll region ${index + 1} did not receive keyboard focus`)
    }
  }
}

async function newPage(browser, viewport, theme = 'light') {
  const mobile = viewport.width <= 820
  const context = await browser.newContext({ viewport, colorScheme: theme, ...(mobile ? { isMobile: true, hasTouch: true } : {}) })
  const page = await context.newPage()
  const errors = watchErrors(page)
  if (theme === 'dark') await page.addInitScript(() => window.localStorage.setItem('soil.theme', 'dark'))
  await configurePublicRuntime(page)
  return { context, page, errors }
}

async function verifyWorkspaceRoutes(browser, viewport, label, theme = 'light') {
  const { context, page, errors } = await newPage(browser, viewport, theme)
  let privateRequests = 0
  page.on('request', (request) => {
    if (request.url().includes('/api/v1/research/')) privateRequests += 1
  })
  try {
    for (const [path, heading] of [...workspaceRoutes, ...projectRoutes]) {
      const response = await page.goto(`${baseUrl}${path}`, { waitUntil: 'domcontentloaded' })
      if (!response?.ok()) throw new Error(`${label} ${path}: HTTP ${response?.status()}`)
      await page.getByRole('heading', { name: heading, level: 1 }).waitFor({ timeout: 15_000 })
      await page.evaluate(() => document.fonts.ready)
      await assertNoHorizontalOverflow(page, `${label} ${path}`)
      await assertAriaReferences(page, `${label} ${path}`)
      await assertAxe(page, `${label} ${path}`)
      if (viewport.width <= 820 && path.endsWith('/indicators')) await assertPcaScrollableRegions(page, `${label} ${path}`)
      if (viewport.width <= 820) await assertMobileTouchTargets(page, `${label} ${path}`)
    }
    if (privateRequests !== 0) throw new Error(`${label}: public runtime called private research API ${privateRequests} time(s)`)
    const body = await page.locator('body').innerText()
    if (/UF-\d{4}|PF-\d{4}|source_excel_row|row_level_records|certification_number/.test(body)) {
      throw new Error(`${label}: row-level/PII marker rendered`)
    }

    if (errors.length) throw new Error(`${label}: browser errors: ${errors.join(' | ')}`)
  } finally {
    await context.close()
  }
}

/** 도구 안내(첫 방문): 프로젝트 0개 표시 없음, 브랜드(홈) 말고 /home 링크 0개, 시작 단추가 첫 화면 안, 미리보기 탭 전환, 제공 자료로 바로 시작. */
async function verifyGuideLanding(browser) {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const { context, page, errors } = await newPage(browser, viewport)
    const label = `${viewport.width}px guide`
    try {
      await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' })
      await page.getByRole('heading', { name: '토양 측정 자료로 토양건강성 평가체계를 만들고 비교합니다', level: 1 }).waitFor({ timeout: 15_000 })
      await page.evaluate(() => document.fonts.ready)
      if (new URL(page.url()).pathname !== '/guide') throw new Error(`${label}: first visit landed on ${page.url()}`)
      const layout = await page.evaluate(() => {
        const visible = (element) => { const rect = element.getBoundingClientRect(); return rect.width > 0 && rect.height > 0 }
        const bottom = (selector) => document.querySelector(selector)?.getBoundingClientRect().bottom ?? Infinity
        const bottomOfButton = (text) => [...document.querySelectorAll('button')].find((button) => button.textContent?.includes(text))?.getBoundingClientRect().bottom ?? Infinity
        return {
          homeLinks: [...document.querySelectorAll('a[href="/home"]:not(.sb-home)')].filter(visible).length,
          zeroCount: /프로젝트 0개/.test(document.body.innerText),
          projectsGroup: !!document.querySelector('[role="group"][aria-label="프로젝트"]'),
          uplandBottom: bottomOfButton('전국 유기농 밭 연구자료로 시작'),
          uploadBottom: bottom('a[href="/new?upload=1"]'),
          viewport: window.innerHeight,
        }
      })
      if (layout.homeLinks !== 0 || layout.zeroCount || layout.projectsGroup) throw new Error(`${label}: first visit shows project list entry ${JSON.stringify(layout)}`)
      if (layout.uplandBottom > layout.viewport || layout.uploadBottom > layout.viewport) throw new Error(`${label}: start buttons below the first screen ${JSON.stringify(layout)}`)
      // 무엇이 계산되나요: 노드 흐름 크게 + 단계 화면 넷 작은 그림. 넓은 화면은 제목부터 끝까지 한 화면 높이 안.
      const tryFlow = page.getByRole('button', { name: /밭 자료로 직접 바꿔 보기/ })
      await tryFlow.waitFor()
      if (await tryFlow.count() !== 1) throw new Error(`${label}: try-flow buttons ${await tryFlow.count()}`)
      if (viewport.width <= 820) {
        const box = await tryFlow.boundingBox()
        if (!box || box.height < 44) throw new Error(`${label}: try-flow button too small ${JSON.stringify(box)}`)
      }
      await page.waitForFunction(() => [...document.querySelectorAll('.guide-gallery img')].every((image) => image.complete && image.naturalWidth > 0))
      const gallery = await page.evaluate(() => {
        const section = document.querySelector('.guide-gallery').closest('section')
        const head = section.querySelector('h2').getBoundingClientRect()
        const body = document.querySelector('.guide-gallery').getBoundingClientRect()
        return { height: Math.round(body.bottom - head.top), viewport: window.innerHeight, shots: document.querySelectorAll('.guide-shot').length, more: [...document.querySelectorAll('button')].some((button) => /전체 보기|접기/.test(button.textContent ?? '')) }
      })
      if (gallery.shots !== 4 || gallery.more || (viewport.width > 900 && gallery.height > gallery.viewport)) throw new Error(`${label}: preview gallery ${JSON.stringify(gallery)}`)
      // 작은 그림을 누르면 크게 보기 → ←로 넘기고 Esc로 닫으면 그 그림으로 초점이 돌아간다
      const shiShot = page.getByRole('button', { name: 'SHI·등급 분포 화면 크게 보기' })
      await shiShot.click()
      const lightbox = page.getByRole('dialog', { name: 'SHI·등급 분포' })
      await lightbox.getByRole('img', { name: /전체 SHI 평균 53.8/ }).waitFor()
      const loaded = await lightbox.getByRole('img', { name: /전체 SHI 평균 53.8/ }).evaluate((image) => image.complete && image.naturalWidth > 0)
      if (!loaded) throw new Error(`${label}: preview image did not load`)
      const fits = await page.evaluate(() => { const box = document.querySelector('.guide-lightbox__box').getBoundingClientRect(); return box.top >= -1 && box.bottom <= window.innerHeight + 1 && box.right <= window.innerWidth + 1 })
      if (!fits) throw new Error(`${label}: lightbox does not fit the screen`)
      await assertAxe(page, `${label} lightbox`)
      await page.keyboard.press('ArrowLeft')
      await page.getByRole('dialog', { name: '대표지표 선발' }).waitFor()
      await page.keyboard.press('Escape')
      await page.getByRole('dialog').waitFor({ state: 'detached' })
      // 초점은 창이 닫힌 다음 프레임에 돌아간다
      await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'SHI·등급 분포 화면 크게 보기', null, { timeout: 3_000 })
        .catch(async () => { throw new Error(`${label}: focus did not return to the shot (${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120))})`) })
      await assertNoHorizontalOverflow(page, label)
      await assertAxe(page, label)
      if (viewport.width <= 820) await assertMobileTouchTargets(page, label)
      // 미리보기 단추 한 번으로 밭 자료 프로젝트의 노드 흐름(개요를 거치지 않음)
      await page.getByRole('button', { name: /밭 자료로 직접 바꿔 보기/ }).click()
      await page.getByRole('heading', { name: '노드 흐름', level: 1 }).waitFor({ timeout: 15_000 })
      if (!/^\/projects\/project-[^/]+\/flow$/.test(new URL(page.url()).pathname)) throw new Error(`${label}: try-flow landed on ${page.url()}`)
      await page.locator('.flow-edge').nth(5).waitFor({ state: 'attached', timeout: 15_000 })
      await page.goto(`${baseUrl}/guide`, { waitUntil: 'domcontentloaded' })
      await page.getByText('이어서 하기').waitFor({ timeout: 15_000 })
      const homeLinks = await page.evaluate(() => [...document.querySelectorAll('a[href="/home"]:not(.sb-home)')].filter((element) => element.getBoundingClientRect().width > 0).map((element) => element.textContent))
      const expected = viewport.width <= 1100 ? [] : ['모든 프로젝트 1개']
      if (JSON.stringify(homeLinks) !== JSON.stringify(expected)) throw new Error(`${label}: /home entry points after a project ${JSON.stringify(homeLinks)}`)
      if (errors.length) throw new Error(`${label}: browser errors: ${errors.join(' | ')}`)
    } finally {
      await context.close()
    }
  }
}

async function verifyDesktopSidebar(browser) {
  const { context, page, errors } = await newPage(browser, { width: 1440, height: 900 })
  try {
    await page.goto(`${baseUrl}/projects/observed-upland/scoring`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: '3 점수화', level: 1 }).waitFor({ timeout: 15_000 })
    await page.evaluate(() => document.fonts.ready)
    const geometry = await page.evaluate(() => {
      const rect = (selector) => {
        const value = document.querySelector(selector).getBoundingClientRect()
        return { x: value.x, y: value.y, width: value.width, height: value.height }
      }
      const sidebar = document.querySelector('.app-sidebar--desktop')
      const bar = document.querySelector('nav.stage-bar')
      const scroll = bar.querySelector('.stage-bar__scroll')
      return {
        state: sidebar.dataset.state,
        panel: rect('.app-sidebar--desktop .app-sidebar__panel'),
        main: rect('.app-main'),
        topbar: rect('.page-topbar'),
        bar: rect('nav.stage-bar'),
        barFits: scroll.scrollWidth <= scroll.clientWidth + 1,
        barSteps: [...bar.querySelectorAll('.stage-bar__step')].map((node) => node.textContent),
        barActive: bar.querySelector('.stage-bar__step[aria-current="page"]')?.textContent,
        barInSidebar: sidebar.contains(bar),
        globalNavInSidebar: !!sidebar.querySelector('nav[aria-label="전체 메뉴"]'),
        referenceLinks: [...sidebar.querySelectorAll('nav[aria-label="전체 메뉴"] .branched-menu__item')].map((node) => [node.textContent, new URL(node.href).pathname]),
        currentProject: sidebar.querySelector('[role="group"][aria-label="프로젝트"] a[aria-current="true"]')?.textContent,
        home: sidebar.querySelector('.sb-home')?.getBoundingClientRect().height,
        railOrPanel: document.querySelectorAll('.home-rail, .sb-project-head, nav.stage-nav').length,
        groupTitles: [...sidebar.querySelectorAll('nav .branched-menu__head')].map((node) => node.textContent),
        subGuide: sidebar.querySelectorAll('nav .branched-menu__section[data-open] .branched-menu__base').length > 0 ? '1px' : 'none',
        menuButtonHeight: sidebar.querySelector('nav .branched-menu__item').getBoundingClientRect().height,
        crumbs: [...document.querySelectorAll('.page-crumbs li')].map((node) => node.textContent),
        trigger: getComputedStyle(document.querySelector('.menu-trigger')).display,
        sidebarTrigger: getComputedStyle(document.querySelector('.sidebar-trigger')).display,
        topbarHeight: document.querySelector('.page-topbar').getBoundingClientRect().height,
      }
    })
    // 프로젝트 안: 홈 사이드바(256) 하나 + 본문 위 단계 줄(머리띠 바로 아래)
    if (geometry.state !== 'expanded') throw new Error(`desktop sidebar starts ${geometry.state}`)
    assertNear(geometry.panel.x, 0, 'desktop sidebar x')
    // ORFA와 같은 폭 16.5rem(264px)
    assertNear(geometry.panel.width, 264, 'desktop sidebar width (16.5rem, ORFA)')
    assertNear(geometry.main.x, 264, 'desktop main x')
    assertNear(geometry.topbar.x, 264, 'desktop topbar x')
    assertNear(geometry.bar.x, 264, 'stage bar x')
    assertNear(geometry.bar.y, geometry.topbar.y + geometry.topbar.height, 'stage bar sits under the topbar')
    if (!geometry.barFits) throw new Error('stage bar overflows at 1440')
    if (geometry.barInSidebar || geometry.railOrPanel !== 0) throw new Error(`project chrome must be one sidebar + stage bar ${JSON.stringify(geometry)}`)
    const expectedSteps = ['개요', '0자료 확인', '1분포·전처리', '2대표지표 선발', '3점수화', '4가중·통합', '5검증·저장', '6건강성 평가', '내 포장 진단', '권역 자료']
    if (JSON.stringify(geometry.barSteps) !== JSON.stringify(expectedSteps)) throw new Error(`stage bar steps ${JSON.stringify(geometry.barSteps)}`)
    if (geometry.barActive !== '3점수화') throw new Error(`stage bar active ${geometry.barActive}`)
    if (!geometry.globalNavInSidebar) throw new Error('home sidebar menu missing inside a project')
    const expectedRefs = [['도구 안내', '/guide'], ['새 분석', '/new'], ['평가체계로 평가', '/evaluate'], ['계산 방법', '/projects/observed-upland/methods'], ['문헌 근거·Q&A', '/projects/observed-upland/evidence']]
    if (JSON.stringify(geometry.referenceLinks) !== JSON.stringify(expectedRefs)) throw new Error(`sidebar links inside a project ${JSON.stringify(geometry.referenceLinks)}`)
    if (geometry.currentProject !== '전국 유기농 밭 연구자료') throw new Error(`current project highlight ${geometry.currentProject}`)
    assertNear(geometry.home, 48, 'sidebar header home link height (size=lg)')
    assertNear(geometry.menuButtonHeight, 36, 'branched menu row height')
    assertNear(geometry.topbarHeight, 64, 'inset header height (h-16)')
    if (geometry.groupTitles.join('|') !== '시작하기|참고') throw new Error(`sidebar groups ${JSON.stringify(geometry.groupTitles)}`)
    if (geometry.subGuide !== '1px') throw new Error(`sidebar sub-menu guide line missing ${geometry.subGuide}`)
    const type = await page.evaluate(() => {
      const f = (selector) => { const e = document.querySelector(selector); if (!e) return null; const s = getComputedStyle(e); return `${s.fontSize}/${s.fontWeight}` }
      return {
        body: f('body'),
        h1Hidden: (() => { const h = document.querySelector('main h1'); if (!h) return false; const r = h.getBoundingClientRect(); return r.width <= 1 && r.height <= 1 })(),
        visibleEyebrows: document.querySelectorAll('.ui-page-header__eyebrow, .docs-page__eyebrow').length,
        label: f('.app-sidebar--desktop .sb-group-label'),
        item: f('.app-sidebar--desktop .branched-menu__item'),
        project: f('.app-sidebar--desktop .sb-group--projects .sb-menu-button'),
        brand: f('.app-sidebar--desktop .sb-home strong'),
        geist: [...document.fonts].some((face) => /geist/i.test(face.family)),
        itemIcon: !!document.querySelector('.app-sidebar--desktop .branched-menu__item svg'),
      }
    })
    // 쪽 제목은 화면에 쓰지 않는다(ORFA와 같음) — h1은 화면 읽기용 sr-only, 묶음 이름 줄 없음
    const expectedType = { body: '17px/400', h1Hidden: true, visibleEyebrows: 0, label: '14px/600', item: '15px/400', project: '16px/500', brand: '16px/600', geist: false, itemIcon: true }
    if (JSON.stringify(type) !== JSON.stringify(expectedType)) throw new Error(`ORFA type scale ${JSON.stringify(type)}`)
    if (geometry.crumbs.join('|') !== '전국 유기농 밭 연구자료|평가체계 만들기|3 점수화') throw new Error(`topbar breadcrumb ${JSON.stringify(geometry.crumbs)}`)
    if (geometry.trigger !== 'none' || geometry.sidebarTrigger === 'none') throw new Error(`desktop topbar triggers ${JSON.stringify(geometry)}`)
    if (await page.getByRole('group', { name: '작목 체계' }).count()) throw new Error('desktop retained the manual paddy/upland switch')
    const darkToggles = page.getByRole('button', { name: '다크 모드로 전환' })
    if (await darkToggles.count() !== 1) throw new Error('desktop must render exactly one theme toggle (sidebar)')
    await darkToggles.first().click()
    await page.waitForFunction(() => [...document.querySelectorAll('button')].filter((button) => button.getAttribute('aria-label')?.includes('모드로 전환')).every((button) => button.getAttribute('aria-label') === '라이트 모드로 전환'))
    await page.getByRole('button', { name: '라이트 모드로 전환' }).last().click()
    await page.waitForFunction(() => [...document.querySelectorAll('button')].filter((button) => button.getAttribute('aria-label')?.includes('모드로 전환')).every((button) => button.getAttribute('aria-label') === '다크 모드로 전환') && !document.documentElement.classList.contains('dark'))

    // 단계 줄로 다음 단계, 보기 전환으로 노드 흐름, 사이드바 '계산 방법'은 프로젝트 안 주소(단계 줄 유지)
    await page.getByRole('navigation', { name: '프로젝트 단계' }).getByRole('link', { name: /가중·통합$/ }).click()
    await page.getByRole('heading', { name: '4 가중·통합', level: 1 }).waitFor({ timeout: 15_000 })
    await page.getByRole('navigation', { name: '프로젝트 단계' }).getByRole('group', { name: '보기' }).getByRole('link', { name: '노드 흐름' }).click()
    await page.getByRole('heading', { name: '노드 흐름', level: 1 }).waitFor({ timeout: 15_000 })
    await page.locator('.app-sidebar--desktop').getByRole('link', { name: '계산 방법' }).click()
    await page.getByRole('heading', { name: '계산 방법', level: 1 }).waitFor({ timeout: 15_000 })
    if (new URL(page.url()).pathname !== '/projects/observed-upland/methods') throw new Error(`sidebar methods went to ${page.url()}`)
    await page.locator('nav.stage-bar').waitFor()

    // 홈: 메뉴 없이 홈(프로젝트 목록)
    await page.getByRole('link', { name: '떼알 홈' }).click()
    await page.getByRole('heading', { name: '프로젝트', level: 1 }).waitFor({ timeout: 15_000 })
    if (new URL(page.url()).pathname !== '/home') throw new Error(`home link went to ${page.url()}`)
    if (await page.getByRole('menu').count()) throw new Error('home link opened a menu')
    if (await page.locator('nav.stage-bar').count()) throw new Error('stage bar must only appear inside a project')
    // 프로젝트 주소는 마지막에 본 화면으로 열리므로 개요를 직접 연다
    await page.goto(`${baseUrl}/projects/observed-upland/overview`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: '개요', level: 1 }).waitFor({ timeout: 15_000 })

    // collapsible="icon": 접으면 48px 아이콘 줄, 단계 줄은 그대로
    await page.getByRole('button', { name: '사이드바 닫기' }).click()
    await page.waitForFunction(() => document.querySelector('.app-sidebar--desktop').dataset.state === 'collapsed' && Math.round(document.querySelector('.app-main').getBoundingClientRect().x) === 48)
    const icon = await page.evaluate(() => {
      const sidebar = document.querySelector('.app-sidebar--desktop')
      return {
        labels: [...sidebar.querySelectorAll('.sb-label')].filter((node) => node.getBoundingClientRect().width > 0).length,
        links: [...sidebar.querySelectorAll('nav a[data-tooltip]')].map((node) => node.dataset.tooltip),
        width: sidebar.querySelector('.app-sidebar__panel').getBoundingClientRect().width,
        bar: Math.round(document.querySelector('nav.stage-bar').getBoundingClientRect().x),
      }
    })
    if (icon.labels !== 0 || icon.links.join('|') !== '시작하기|참고') throw new Error(`icon sidebar ${JSON.stringify(icon)}`)
    assertNear(icon.width, 48, 'icon sidebar width (3rem)')
    assertNear(icon.bar, 48, 'stage bar follows the collapsed sidebar')
    await page.screenshot({ path: '/tmp/soil-sidebar-closed-1440x900.png', fullPage: false })

    await page.keyboard.press('Control+b')
    await page.waitForFunction(() => document.querySelector('.app-sidebar--desktop').dataset.state === 'expanded' && Math.round(document.querySelector('.app-main').getBoundingClientRect().x) === 264)
    await page.screenshot({ path: '/tmp/soil-dataset-workspace-desktop-1440x900.png', fullPage: false })
    await assertNoHorizontalOverflow(page, 'desktop sidebar shell')
    if (errors.length) throw new Error(`desktop shell browser errors: ${errors.join(' | ')}`)
  } finally {
    await context.close()
  }
}

/** 단계 줄이 넘치는 폭(1101·390): 가로로 밀리고 지금 단계가 보이며 터치 대상 44px. */
async function verifyStageBarNarrow(browser) {
  for (const viewport of [{ width: 1101, height: 844 }, { width: 390, height: 844 }]) {
    const { context, page, errors } = await newPage(browser, viewport)
    const label = `${viewport.width}px stage bar`
    try {
      await page.goto(`${baseUrl}/projects/observed-upland/validation`, { waitUntil: 'domcontentloaded' })
      await page.getByRole('heading', { name: '5 검증·저장', level: 1 }).waitFor({ timeout: 15_000 })
      await page.waitForTimeout(150)
      const state = await page.evaluate(() => {
        const scroll = document.querySelector('.stage-bar__scroll')
        const active = scroll.querySelector('[aria-current="page"]').getBoundingClientRect()
        const box = scroll.getBoundingClientRect()
        return { overflowing: scroll.scrollWidth > scroll.clientWidth, activeVisible: active.left >= box.left - 1 && active.right <= box.right + 1, fade: Boolean(scroll.dataset.fadeStart || scroll.dataset.fadeEnd) }
      })
      if (!state.overflowing || !state.activeVisible || !state.fade) throw new Error(`${label}: ${JSON.stringify(state)}`)
      await assertNoHorizontalOverflow(page, label)
      if (viewport.width <= 820) await assertMobileTouchTargets(page, label)
      if (errors.length) throw new Error(`${label}: browser errors: ${errors.join(' | ')}`)
    } finally {
      await context.close()
    }
  }
}

async function verifyResponsiveDrawers(browser) {
  for (const width of [1000, 390]) {
    const { context, page, errors } = await newPage(browser, { width, height: 844 })
    try {
      await page.goto(`${baseUrl}/projects/observed-upland`, { waitUntil: 'domcontentloaded' })
      await page.getByRole('heading', { name: '개요', level: 1 }).waitFor({ timeout: 15_000 })
      const desktopDisplay = await page.locator('.app-sidebar--desktop').evaluate((element) => getComputedStyle(element).display)
      if (desktopDisplay !== 'none') throw new Error(`${width}px desktop sidebar remained visible`)
      await page.getByRole('button', { name: '메뉴 열기' }).click()
      const drawer = page.getByRole('dialog', { name: '모바일 메뉴' })
      await drawer.waitFor({ state: 'visible' })
      const drawerWidth = await drawer.evaluate((element) => element.getBoundingClientRect().width)
      assertNear(drawerWidth, Math.min(288, Math.round(width * 0.86)), `${width}px drawer width`, 1.5)
      const activeLabel = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))
      if (activeLabel !== '떼알 홈') throw new Error(`${width}px drawer focus ${activeLabel}`)
      // 닫기 아이콘 없음(ORFA와 같음) — 바깥 어두운 판·Esc로 닫는다
      if (await drawer.getByRole('button', { name: '메뉴 닫기' }).count()) throw new Error(`${width}px drawer still has a close icon`)
      // 드로어도 홈 사이드바(전체 메뉴 + 프로젝트 묶음), 단계는 본문 위 단계 줄
      await drawer.getByRole('navigation', { name: '전체 메뉴' }).waitFor()
      await drawer.getByRole('link', { name: /^모든 프로젝트/ }).waitFor()
      if (await drawer.getByRole('navigation', { name: '프로젝트 단계' }).count()) throw new Error(`${width}px drawer must not repeat the stage bar`)
      if (width <= 820) await assertMobileTouchTargets(page, `${width}px open drawer`)
      await page.keyboard.press('Escape')
      await drawer.waitFor({ state: 'detached' })
      if (width <= 820) await assertMobileTouchTargets(page, `${width}px project shell`)
      await assertNoHorizontalOverflow(page, `${width}px responsive shell`)
      if (width === 390) await page.screenshot({ path: '/tmp/soil-dataset-workspace-mobile-390x844.png', fullPage: false })
      if (errors.length) throw new Error(`${width}px responsive browser errors: ${errors.join(' | ')}`)
    } finally {
      await context.close()
    }
  }
}

async function verifyDrawerResizeCleanup(browser) {
  const { context, page, errors } = await newPage(browser, { width: 1000, height: 844 })
  try {
    await page.goto(`${baseUrl}/projects/observed-upland`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: '개요', level: 1 }).waitFor({ timeout: 15_000 })
    await page.getByRole('button', { name: '메뉴 열기' }).click()
    await page.getByRole('dialog', { name: '모바일 메뉴' }).waitFor()
    await page.setViewportSize({ width: 1101, height: 844 })
    await page.waitForFunction(() => !document.querySelector('[role="dialog"][aria-label="모바일 메뉴"]') && document.body.style.overflow !== 'hidden' && document.activeElement?.tagName === 'MAIN')
    // 데스크톱으로 돌아오면 홈 사이드바가 다시 보인다(단계 줄은 본문 위 그대로)
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.app-sidebar--desktop')).display !== 'none' && !!document.querySelector('nav.stage-bar'))

    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('button', { name: '메뉴 열기' }).click()
    await page.getByRole('dialog', { name: '모바일 메뉴' }).waitFor()
    await page.setViewportSize({ width: 1101, height: 844 })
    await page.waitForFunction(() => !document.querySelector('[role="dialog"][aria-label="모바일 메뉴"]') && document.body.style.overflow !== 'hidden' && document.activeElement?.tagName === 'MAIN')
    if (errors.length) throw new Error(`drawer resize browser errors: ${errors.join(' | ')}`)
  } finally {
    await context.close()
  }
}

async function verifySharedLoadNavigation(browser) {
  const { context, page, errors } = await newPage(browser, { width: 1280, height: 900 })
  let releaseRequest = () => {}
  try {
    let markStarted
    const started = new Promise((resolve) => { markStarted = resolve })
    const hold = new Promise((resolve) => { releaseRequest = resolve })
    await page.route('**/shi-fields-v0.1.json', async (route) => {
      markStarted()
      await hold
      await route.continue().catch(() => undefined)
    })
    await page.goto(`${baseUrl}/projects/observed-upland/distribution`, { waitUntil: 'domcontentloaded' })
    await Promise.race([
      started,
      new Promise((_, reject) => setTimeout(() => reject(new Error('delayed SHI request did not start')), 10_000)),
    ])
    await page.getByRole('navigation', { name: '프로젝트 단계' }).getByRole('link', { name: /점수화$/ }).click()
    releaseRequest()
    await page.getByRole('heading', { name: '3 점수화', level: 1 }).waitFor({ timeout: 15_000 })
    if (await page.getByRole('heading', { name: '지표 점수화를 불러올 수 없습니다' }).count()) {
      throw new Error('route cleanup aborted a shared cached dataset request')
    }
    if (errors.length) throw new Error(`shared load navigation browser errors: ${errors.join(' | ')}`)
  } finally {
    releaseRequest()
    await context.close()
  }
}

async function verifyProjectScopeIsolation(browser) {
  const { context, page, errors } = await newPage(browser, { width: 1280, height: 900 })
  try {
    const createUplandProject = () => startProvided(page, '밭')

    const projectA = await createUplandProject()
    await page.getByRole('navigation', { name: '프로젝트 단계' }).getByRole('link', { name: /점수화$/ }).click()
    await page.getByRole('heading', { name: '3 점수화', level: 1 }).waitFor({ timeout: 15_000 })
    await page.getByRole('button', { name: '해제', exact: true }).click()
    await page.getByRole('checkbox').first().check()
    await page.getByRole('heading', { name: '지표 선택 · 점수 (1/21)', level: 2 }).waitFor()

    const projectB = await createUplandProject()
    if (projectA === projectB) throw new Error('project creation reused the same project id')
    await page.getByRole('navigation', { name: '프로젝트 단계' }).getByRole('link', { name: /점수화$/ }).click()
    await page.getByRole('heading', { name: '3 점수화', level: 1 }).waitFor({ timeout: 15_000 })
    await page.getByRole('heading', { name: '지표 선택 · 점수 (21/21)', level: 2 }).waitFor({ timeout: 15_000 })

    await page.evaluate((path) => {
      window.history.pushState({}, '', `${path}/scoring`)
      window.dispatchEvent(new PopStateEvent('popstate'))
    }, projectA)
    await page.getByRole('heading', { name: '지표 선택 · 점수 (1/21)', level: 2 }).waitFor({ timeout: 15_000 })

    const counts = await page.evaluate(([a, b]) => {
      const count = (path) => {
        const id = path.split('/').pop()
        const raw = window.localStorage.getItem(`soil.working.${id}.v3`)
        return raw ? JSON.parse(raw).settings.included.filter(Boolean).length : null
      }
      return { a: count(a), b: count(b) }
    }, [projectA, projectB])
    if (counts.a !== 1 || counts.b !== 21) throw new Error(`project settings crossed storage scopes: ${JSON.stringify(counts)}`)
    if (errors.length) throw new Error(`project isolation browser errors: ${errors.join(' | ')}`)
  } finally {
    await context.close()
  }
}

async function verifyMobileProjectCard(browser) {
  const { context, page, errors } = await newPage(browser, { width: 390, height: 844 })
  try {
    await startProvided(page, '밭')
    await page.goto(`${baseUrl}/home`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: '프로젝트', level: 1 }).waitFor({ timeout: 15_000 })
    const row = page.getByRole('list', { name: '프로젝트 목록' }).getByRole('link').first()
    const geometry = await row.evaluate((element) => {
      const rect = element.getBoundingClientRect()
      const name = element.querySelector('.project-row__main strong').getBoundingClientRect()
      return { width: rect.width, height: rect.height, nameHeight: name.height }
    })
    if (geometry.width < 340 || geometry.height < 44 || geometry.nameHeight > 30) {
      throw new Error(`390px project row collapsed: ${JSON.stringify(geometry)}`)
    }
    await assertMobileTouchTargets(page, '390px populated project library')
    await assertNoHorizontalOverflow(page, '390px populated project library')
    if (errors.length) throw new Error(`mobile project card browser errors: ${errors.join(' | ')}`)
  } finally {
    await context.close()
  }
}

// 열끼리 상관이 낮은 결정적 값. 모든 열이 같은 순서로 늘면 업로드 중복 점검(ADR 0006)이
// 대부분의 열을 빼자고 제안해 21지표 흐름을 검증할 수 없다.
function variedValue(row, column) {
  return ((row + 1) * (column + 3) * 7919 + column * 104729) % 997 / 10 + column + 0.25
}

// 올리기는 물리적으로 불가능한 값(pH 14 초과, 백분율 100 초과)이 있는 행을 제외하므로 그 열만 가능한 범위로 접는다.
const PERCENT_HEADERS = new Set(['총질소', '내수성입단율', '수분보유력'])
function plausibleValue(row, column) {
  const value = variedValue(row, column)
  const header = UPLAND_HEADERS[column]
  if (header === 'pH') return Number((4 + (value % 5)).toFixed(3))
  if (PERCENT_HEADERS.has(header)) return Number((value % 100).toFixed(3))
  return value
}

function uploadCsv() {
  const headers = ['토지이용', '권역', ...UPLAND_HEADERS, '농가명']
  const rows = Array.from({ length: 32 }, (_, row) => [
    '밭',
    row % 2 === 0 ? '충청' : '호남',
    ...UPLAND_HEADERS.map((_, column) => column === 0
      ? (row === 0 ? LOCAL_MATRIX_SENTINEL : '1')
      : String(plausibleValue(row, column))),
    '브라우저검증민감농가',
  ])
  return [headers, ...rows].map((row) => row.join(',')).join('\n')
}

function xmlEscape(value) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function cellRef(columnIndex, rowIndex) {
  let n = columnIndex + 1
  let letters = ''
  while (n > 0) {
    const mod = (n - 1) % 26
    letters = String.fromCharCode(65 + mod) + letters
    n = Math.floor((n - 1) / 26)
  }
  return `${letters}${rowIndex}`
}

function xlsxBufferForCsv(csv) {
  const rows = csv.split('\n').map((row) => row.split(','))
  const sheetRows = rows.map((row, rowIndex) => {
    const cells = row.map((value, columnIndex) => {
      const ref = cellRef(columnIndex, rowIndex + 1)
      return `<c r="${ref}" t="inlineStr"><is><t>${xmlEscape(value)}</t></is></c>`
    }).join('')
    return `<row r="${rowIndex + 1}">${cells}</row>`
  }).join('')
  return Buffer.from(zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8('<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="자료" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`),
  }))
}

async function verifyLocalUploadJourney(browser) {
  const { context, page, errors } = await newPage(browser, { width: 1280, height: 900 })
  const matrixEgress = []
  page.on('request', (request) => {
    if ((request.postData() ?? '').includes(LOCAL_MATRIX_SENTINEL)) {
      matrixEgress.push(`${request.method()} ${request.url()}`)
    }
  })
  try {
    await page.goto(`${baseUrl}/new`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: '새 분석', level: 1 }).waitFor({ timeout: 15_000 })
    await page.getByRole('button', { name: /파일 올리기/ }).click()
    const rawCsvBytes = Buffer.from(`\uFEFF${uploadCsv()}`, 'utf8')
    const expectedSourceSha256 = createHash('sha256').update(rawCsvBytes).digest('hex')
    await page.getByLabel('파일 선택').setInputFiles({ name: '브라우저토양.csv', mimeType: 'text/csv', buffer: rawCsvBytes })
    await page.getByText('분석 가능한 파일입니다', { exact: true }).waitFor({ timeout: 15_000 })
    await page.getByText('완전사례 32 · 제외 0', { exact: true }).waitFor()
    await page.getByRole('checkbox', { name: /한 행이 한 개의 독립 포장시료/ }).check()
    await page.getByRole('button', { name: /저장하고 분석 시작/ }).click()
    await page.getByRole('heading', { name: '개요', level: 1 }).waitFor({ timeout: 15_000 })
    const headerDataset = page.locator('.page-topbar').getByText('밭 · 완전사례 32', { exact: true })
    await headerDataset.waitFor()
    if (await headerDataset.getAttribute('title') !== '밭 · 내 자료 · 완전사례 32') {
      throw new Error('uploaded project header lost source context')
    }
    const projectPath = new URL(page.url()).pathname.replace(/\/(data|overview)$/, '')
    if (!/^\/projects\/project-[^/]+$/.test(projectPath)) throw new Error(`upload project path ${projectPath}`)
    const { storage, storedCommit } = await page.evaluate(() => ({
      storage: window.localStorage.getItem('soil.workspace.v2') ?? '',
      storedCommit: window.localStorage.getItem('soil.workspace.v2.commit') ?? '',
    }))
    const storedWorkspace = JSON.parse(storage)
    if (!storage.includes('브라우저토양.csv')) throw new Error('uploaded dataset was not persisted')
    if (storage.includes('브라우저검증민감농가')) throw new Error('ignored sensitive column value was persisted')
    if (!storage.includes('independent_plot_row')) throw new Error('independence confirmation was not persisted')
    if (storedWorkspace.localDatasets[0]?.sourceSha256 !== expectedSourceSha256) throw new Error('source SHA-256 did not cover original file bytes')

    const legacyContext = await browser.newContext({ viewport: { width: 900, height: 760 } })
    const legacyPage = await legacyContext.newPage()
    const legacyErrors = watchErrors(legacyPage)
    try {
      await configurePublicRuntime(legacyPage)
      const legacyDataset = { ...storedWorkspace.localDatasets[0], id: 'custom-local-id' }
      const legacyUnsafeDataset = {
        ...legacyDataset,
        id: 'dataset-legacy-unsafe',
        name: '이전 허용 대형값',
        values: legacyDataset.values.map((row, rowIndex) => rowIndex === 0 ? [1e13, ...row.slice(1)] : [...row]),
      }
      const legacyWorkspace = {
        schemaVersion: 'soil-workspace-v1',
        projects: [
          { ...storedWorkspace.projects[0], datasetId: legacyDataset.id },
          {
            ...storedWorkspace.projects[0],
            id: 'project-legacy-unsafe',
            name: '격리 대상 프로젝트',
            datasetId: legacyUnsafeDataset.id,
          },
          {
            schemaVersion: 'analysis-project-v1',
            id: 'project-unrelated-provided',
            name: '제공 자료 보존 검증',
            datasetId: 'provided-upland-v1',
            createdAt: '2026-08-30T09:00:00.000Z',
            updatedAt: '2026-08-30T09:00:00.000Z',
          },
        ],
        localDatasets: [legacyDataset, legacyUnsafeDataset],
      }
      await legacyPage.addInitScript((legacy) => {
        if (window.sessionStorage.getItem('legacy-workspace-seeded') === '1') return
        window.sessionStorage.setItem('legacy-workspace-seeded', '1')
        window.localStorage.removeItem('soil.workspace.v2')
        window.localStorage.setItem('soil.workspace.v1', JSON.stringify(legacy))
      }, legacyWorkspace)
      await legacyPage.goto(`${baseUrl}/new`, { waitUntil: 'domcontentloaded' })
      await legacyPage.getByRole('main').getByText('브라우저토양', { exact: true }).waitFor({ timeout: 15_000 })
      await legacyPage.waitForFunction(() => {
        try {
          const state = JSON.parse(window.localStorage.getItem('soil.workspace.v2') ?? '{}')
          const authority = JSON.parse(window.localStorage.getItem('soil.workspace.v2.commit') ?? '{}')
          return window.localStorage.getItem('soil.workspace.v1') === null
            && authority.schemaVersion === 'soil-workspace-authority-v3'
            && authority.revision === state.revision
            && /^[a-f0-9]{16}$/.test(authority.digest ?? '')
        } catch {
          return false
        }
      })
      const afterMigration = await legacyPage.evaluate(() => JSON.parse(window.localStorage.getItem('soil.workspace.v2') ?? '{}'))
      if (
        afterMigration.localDatasets?.length !== 1
        || afterMigration.localDatasets?.[0]?.id !== 'custom-local-id'
        || afterMigration.projects?.length !== 2
        || afterMigration.projects?.some((project) => project.id === 'project-legacy-unsafe')
        || !afterMigration.datasetTombstones?.some((entry) => entry.datasetId === 'dataset-legacy-unsafe')
      ) {
        throw new Error(`partial legacy migration failed: ${JSON.stringify(afterMigration)}`)
      }

      await legacyPage.evaluate((legacy) => {
        const serialized = JSON.stringify(legacy)
        window.localStorage.setItem('soil.workspace.v1', serialized)
        window.dispatchEvent(new StorageEvent('storage', { key: 'soil.workspace.v1', newValue: serialized }))
      }, legacyWorkspace)
      await legacyPage.waitForFunction(() => window.localStorage.getItem('soil.workspace.v1') === null)

      const legacyProjectId = legacyWorkspace.projects[0].id
      await legacyPage.evaluate((projectId) => {
        const scopedKeys = [
          `soil.working.${projectId}.v3`,
          `shi.frameworks.${projectId}.v2`,
          `shi.frameworks.${projectId}.v1`,
          `shi.mds.selection.${projectId}.v2`,
          `soil.mds.pca-options.${projectId}.v1`,
          `soil.mds.method.${projectId}.v1`,
          `soil.mds.input-mode.${projectId}.v1`,
          `soil.prep.${projectId}.v1`,
          `soil.project.last-stage.${projectId}`,
        ]
        for (const key of scopedKeys) window.localStorage.setItem(key, 'remove-me')
        window.localStorage.setItem(`unrelated.${projectId}.preference`, 'keep-me')
      }, legacyProjectId)

      await legacyPage.getByRole('button', { name: '브라우저토양 삭제' }).click()
      await legacyPage.getByRole('dialog', { name: /브라우저토양.*자료와 이 자료로 만든 프로젝트를 삭제할까요/ }).getByRole('button', { name: '삭제' }).click()
      await legacyPage.getByRole('heading', { name: '새 분석', level: 1 }).waitFor({ timeout: 15_000 })
      await legacyPage.getByRole('heading', { name: '내가 올린 자료', level: 2 }).waitFor({ state: 'detached', timeout: 15_000 })
      const afterDelete = await legacyPage.evaluate((projectId) => ({
        v1: window.localStorage.getItem('soil.workspace.v1'),
        authority: JSON.parse(window.localStorage.getItem('soil.workspace.v2.commit') ?? '{}'),
        v2: JSON.parse(window.localStorage.getItem('soil.workspace.v2') ?? '{}'),
        scopedPreferenceCount: [
          `soil.working.${projectId}.v3`,
          `shi.frameworks.${projectId}.v2`,
          `shi.frameworks.${projectId}.v1`,
          `shi.mds.selection.${projectId}.v2`,
          `soil.mds.pca-options.${projectId}.v1`,
          `soil.mds.method.${projectId}.v1`,
          `soil.mds.input-mode.${projectId}.v1`,
          `soil.prep.${projectId}.v1`,
          `soil.project.last-stage.${projectId}`,
        ].filter((key) => window.localStorage.getItem(key) !== null).length,
        substringDecoy: window.localStorage.getItem(`unrelated.${projectId}.preference`),
      }), legacyProjectId)
      if (
        afterDelete.v1 !== null
        || afterDelete.authority.schemaVersion !== 'soil-workspace-authority-v3'
        || afterDelete.authority.revision !== afterDelete.v2.revision
        || !/^[a-f0-9]{16}$/.test(afterDelete.authority.digest ?? '')
        || afterDelete.v2.localDatasets?.length
        || afterDelete.v2.projects?.length !== 1
        || afterDelete.v2.projects?.[0]?.id !== 'project-unrelated-provided'
        || afterDelete.v2.datasetTombstones?.length !== 2
        || !afterDelete.v2.datasetTombstones?.some((entry) => entry.datasetId === 'custom-local-id')
        || !afterDelete.v2.datasetTombstones?.some((entry) => entry.datasetId === 'dataset-legacy-unsafe')
        || afterDelete.scopedPreferenceCount !== 0
        || afterDelete.substringDecoy !== 'keep-me'
      ) {
        throw new Error(`legacy deletion lifecycle failed: ${JSON.stringify(afterDelete)}`)
      }

      const staleWriterPage = await legacyContext.newPage()
      const staleWriterErrors = watchErrors(staleWriterPage)
      try {
        await configurePublicRuntime(staleWriterPage)
        await staleWriterPage.goto(`${baseUrl}/home`, { waitUntil: 'domcontentloaded' })
        await staleWriterPage.getByRole('heading', { name: '프로젝트', level: 1 }).waitFor({ timeout: 15_000 })
        // The shell heading renders before WorkspaceProvider finishes its asynchronous storage
        // verification. Mutating storage earlier can race that initial refresh and let the new tab
        // persist an empty state. A known authoritative project proves hydration has completed.
        await staleWriterPage.getByRole('main').getByText('제공 자료 보존 검증', { exact: true }).waitFor({ timeout: 15_000 })
        await legacyPage.evaluate(() => {
          window.__workspaceV2RemovalObserved = false
          const observeRemoval = (event) => {
            if (event.key !== 'soil.workspace.v2' || event.newValue !== null) return
            window.__workspaceV2RemovalObserved = true
            window.removeEventListener('storage', observeRemoval)
          }
          window.addEventListener('storage', observeRemoval)
        })
        await staleWriterPage.evaluate(() => {
          window.localStorage.removeItem('soil.workspace.v2')
        })
        // Cross-page acknowledgment makes the old failure deterministic: the receiving tab must
        // observe and resolve the missing-v2 event before the obsolete writer resumes with v1.
        await legacyPage.waitForFunction(() => window.__workspaceV2RemovalObserved === true
          && window.localStorage.getItem('soil.workspace.v2') !== null, undefined, { timeout: 15_000 })
        await staleWriterPage.evaluate((legacy) => {
          window.localStorage.setItem('soil.workspace.v1', JSON.stringify(legacy))
        }, legacyWorkspace)
        await legacyPage.waitForFunction(() => {
          const state = JSON.parse(window.localStorage.getItem('soil.workspace.v2') ?? '{}')
          const authority = JSON.parse(window.localStorage.getItem('soil.workspace.v2.commit') ?? '{}')
          return window.localStorage.getItem('soil.workspace.v1') === null
            && authority.schemaVersion === 'soil-workspace-authority-v3'
            && authority.revision === state.revision
            && /^[a-f0-9]{16}$/.test(authority.digest ?? '')
            && state.localDatasets?.length === 0
            && state.projects?.length === 1
            && state.datasetTombstones?.some((entry) => entry.datasetId === 'custom-local-id')
        }, undefined, { timeout: 30_000 }).catch(async () => {
          const diagnostics = await legacyPage.evaluate(() => ({
            v1: window.localStorage.getItem('soil.workspace.v1'),
            v2: window.localStorage.getItem('soil.workspace.v2'),
            authority: window.localStorage.getItem('soil.workspace.v2.authority'),
          }))
          throw new Error(`stale writer recovery timed out: ${JSON.stringify({ diagnostics, legacyErrors, staleWriterErrors })}`)
        })

        const priorRevision = await staleWriterPage.evaluate(() => {
          const current = JSON.parse(window.localStorage.getItem('soil.workspace.v2') ?? '{}')
          return Number.isInteger(current.revision) ? current.revision : -1
        })
        const explicitEmpty = {
          schemaVersion: 'soil-workspace-v2',
          revision: priorRevision + 1,
          projects: [],
          localDatasets: [],
          datasetTombstones: [],
        }
        await staleWriterPage.evaluate(({ state, commit }) => {
          // Supported clear protocol: publish an explicit empty v2 state and its bound commit.
          // Removing only v2 while the commit remains is interrupted/obsolete and must be recovered.
          window.localStorage.setItem('soil.workspace.v2.commit', commit)
          window.localStorage.setItem('soil.workspace.v2', JSON.stringify(state))
          window.localStorage.setItem('soil.workspace.v2.authority', 'v2-authoritative')
          window.localStorage.removeItem('soil.workspace.v1')
        }, { state: explicitEmpty, commit: serializeWorkspaceCommit(explicitEmpty) })
        await legacyPage.waitForFunction(() => {
          try {
            const state = JSON.parse(window.localStorage.getItem('soil.workspace.v2') ?? '{}')
            const authority = JSON.parse(window.localStorage.getItem('soil.workspace.v2.commit') ?? '{}')
            return window.localStorage.getItem('soil.workspace.v1') === null
              && authority.schemaVersion === 'soil-workspace-authority-v3'
              && authority.revision === state.revision
              && /^[a-f0-9]{16}$/.test(authority.digest ?? '')
              && state.localDatasets?.length === 0
              && state.projects?.length === 0
              && state.datasetTombstones?.length === 0
          } catch {
            return false
          }
        }, undefined, { timeout: 15_000 }).catch(async () => {
          const diagnostics = await legacyPage.evaluate(() => ({
            v1: window.localStorage.getItem('soil.workspace.v1'),
            v2: window.localStorage.getItem('soil.workspace.v2'),
            commit: window.localStorage.getItem('soil.workspace.v2.commit'),
            authority: window.localStorage.getItem('soil.workspace.v2.authority'),
          }))
          throw new Error(`explicit empty adoption timed out: ${JSON.stringify({ diagnostics, legacyErrors, staleWriterErrors })}`)
        })
        if (staleWriterErrors.length) throw new Error(`stale writer browser errors: ${staleWriterErrors.join(' | ')}`)
      } finally {
        await staleWriterPage.close()
      }

      await legacyPage.evaluate(() => window.localStorage.removeItem('soil.workspace.v2'))
      await legacyPage.reload({ waitUntil: 'domcontentloaded' })
      await legacyPage.getByRole('heading', { name: '새 분석', level: 1 }).waitFor({ timeout: 15_000 })
      await legacyPage.getByRole('heading', { name: '내가 올린 자료', level: 2 }).waitFor({ state: 'detached', timeout: 15_000 })
      const afterV2Loss = await legacyPage.evaluate(() => ({
        v1: window.localStorage.getItem('soil.workspace.v1'),
        v2: JSON.parse(window.localStorage.getItem('soil.workspace.v2') ?? '{}'),
      }))
      if (afterV2Loss.v1 !== null || afterV2Loss.v2.localDatasets?.length || afterV2Loss.v2.projects?.length) {
        throw new Error(`legacy workspace resurrected after v2 loss: ${JSON.stringify(afterV2Loss)}`)
      }
      if (legacyErrors.length) throw new Error(`legacy lifecycle browser errors: ${legacyErrors.join(' | ')}`)
    } finally {
      await legacyContext.close()
    }

    const recoveryBase = {
      schemaVersion: 'soil-workspace-v2',
      revision: 10,
      projects: [{
        schemaVersion: 'analysis-project-v1',
        id: 'project-recovery-base',
        name: '복구 기준 프로젝트',
        datasetId: 'provided-upland-v1',
        createdAt: '2026-08-30T00:00:00.000Z',
        updatedAt: '2026-08-30T00:00:00.000Z',
      }],
      localDatasets: [],
      datasetTombstones: [],
    }
    const recoveryLatest = {
      ...recoveryBase,
      revision: 11,
      projects: [...recoveryBase.projects, {
        schemaVersion: 'analysis-project-v1',
        id: 'project-recovery-latest',
        name: '최신 복구 프로젝트',
        datasetId: 'provided-paddy-v1',
        createdAt: '2026-08-30T00:01:00.000Z',
        updatedAt: '2026-08-30T00:01:00.000Z',
      }],
    }
    for (const recoveryOrder of ['stale-first', 'latest-first']) {
      const recoveryContext = await browser.newContext({ viewport: { width: 1000, height: 760 } })
      const sourcePage = await recoveryContext.newPage()
      const staleRecoveryPage = await recoveryContext.newPage()
      const latestRecoveryPage = await recoveryContext.newPage()
      const recoveryErrorSinks = [
        watchErrors(sourcePage),
        watchErrors(staleRecoveryPage),
        watchErrors(latestRecoveryPage),
      ]
      try {
        await Promise.all([
          configurePublicRuntime(sourcePage),
          configurePublicRuntime(staleRecoveryPage),
          configurePublicRuntime(latestRecoveryPage),
          installWorkspaceStorageGate(staleRecoveryPage),
          installWorkspaceStorageGate(latestRecoveryPage),
        ])
        // Keep the writer on a same-origin static resource so it cannot become a third recovery peer.
        await sourcePage.goto(`${baseUrl}/observed-snapshot-public-v0.1.json`, { waitUntil: 'domcontentloaded' })
        await sourcePage.evaluate((workspace) => {
          window.localStorage.clear()
          window.localStorage.setItem('soil.workspace.v2', JSON.stringify(workspace))
          window.localStorage.setItem('soil.workspace.v2.authority', 'v2-authoritative')
        }, recoveryBase)
        await Promise.all([
          staleRecoveryPage.goto(`${baseUrl}/home`, { waitUntil: 'domcontentloaded' }),
          latestRecoveryPage.goto(`${baseUrl}/home`, { waitUntil: 'domcontentloaded' }),
        ])
        await Promise.all([
          staleRecoveryPage.getByRole('main').getByText('복구 기준 프로젝트', { exact: true }).waitFor({ timeout: 15_000 }),
          latestRecoveryPage.getByRole('main').getByText('복구 기준 프로젝트', { exact: true }).waitFor({ timeout: 15_000 }),
        ])
        await staleRecoveryPage.evaluate(() => { window.__workspaceStorageGate.drop = true })
        await sourcePage.evaluate(({ workspace, commit }) => {
          window.localStorage.setItem('soil.workspace.v2.commit', commit)
          window.localStorage.setItem('soil.workspace.v2', JSON.stringify(workspace))
          window.localStorage.setItem('soil.workspace.v2.authority', 'v2-authoritative')
        }, { workspace: recoveryLatest, commit: serializeWorkspaceCommit(recoveryLatest) })
        await latestRecoveryPage.getByRole('main').getByText('최신 복구 프로젝트', { exact: true }).waitFor({ timeout: 15_000 })
        await sourcePage.waitForFunction(() => {
          const authority = JSON.parse(window.localStorage.getItem('soil.workspace.v2.commit') ?? '{}')
          return authority.schemaVersion === 'soil-workspace-authority-v3'
            && authority.revision === 11
            && /^[a-f0-9]{16}$/.test(authority.digest ?? '')
        }, undefined, { timeout: 15_000 })
        if (await staleRecoveryPage.getByRole('main').getByText('최신 복구 프로젝트', { exact: true }).count()) {
          throw new Error(`${recoveryOrder}: stale recovery peer unexpectedly accepted revision 11`)
        }
        await staleRecoveryPage.evaluate((hold) => {
          window.__workspaceStorageGate.drop = false
          window.__workspaceStorageGate.hold = hold
        }, recoveryOrder === 'latest-first')
        await latestRecoveryPage.evaluate((hold) => {
          window.__workspaceStorageGate.hold = hold
        }, recoveryOrder === 'stale-first')
        await sourcePage.evaluate(() => {
          window.__workspaceRecoveryWrites = []
          window.addEventListener('storage', (event) => {
            if (event.key === 'soil.workspace.v2' && event.newValue !== null) {
              window.__workspaceRecoveryWrites.push(event.newValue)
            }
          })
        })
        await Promise.all([staleRecoveryPage, latestRecoveryPage].map((gatedPage) => gatedPage.evaluate(() => {
          if (window.__workspaceStorageGate.held.length !== 0) throw new Error('storage gate was not empty before removal')
          window.__workspaceStorageGate.removals = 0
        })))
        await sourcePage.evaluate(() => window.localStorage.removeItem('soil.workspace.v2'))

        if (recoveryOrder === 'stale-first') {
          await staleRecoveryPage.waitForFunction(() => {
            return window.__workspaceStorageGate.removals === 1
              && window.localStorage.getItem('soil.workspace.v2') === null
          }, undefined, { timeout: 15_000 }).catch(async () => {
            const diagnostics = await staleRecoveryPage.evaluate(() => ({
              gate: {
                drop: window.__workspaceStorageGate.drop,
                hold: window.__workspaceStorageGate.hold,
                removals: window.__workspaceStorageGate.removals,
                held: window.__workspaceStorageGate.held.length,
              },
              v2: window.localStorage.getItem('soil.workspace.v2'),
              commit: window.localStorage.getItem('soil.workspace.v2.commit'),
            }))
            throw new Error(`stale-first suppression timed out: ${JSON.stringify(diagnostics)}`)
          })
          await staleRecoveryPage.getByRole('main').getByText('복구 기준 프로젝트', { exact: true }).waitFor({ state: 'detached', timeout: 15_000 })
          await latestRecoveryPage.evaluate(() => window.__releaseWorkspaceStorageEvents())
        } else {
          await latestRecoveryPage.waitForFunction(() => {
            const state = JSON.parse(window.localStorage.getItem('soil.workspace.v2') ?? '{}')
            return window.__workspaceStorageGate.removals === 1 && state.revision === 11
          }, undefined, { timeout: 15_000 }).catch(async () => {
            const diagnostics = await latestRecoveryPage.evaluate(() => ({
              gate: {
                drop: window.__workspaceStorageGate.drop,
                hold: window.__workspaceStorageGate.hold,
                removals: window.__workspaceStorageGate.removals,
                held: window.__workspaceStorageGate.held.length,
              },
              v2: window.localStorage.getItem('soil.workspace.v2'),
            }))
            throw new Error(`latest-first recovery timed out: ${JSON.stringify(diagnostics)}`)
          })
          await staleRecoveryPage.evaluate(() => window.__releaseWorkspaceStorageEvents())
        }

        await sourcePage.waitForFunction(() => {
          const state = JSON.parse(window.localStorage.getItem('soil.workspace.v2') ?? '{}')
          return state.revision === 11
            && state.projects?.some((project) => project.id === 'project-recovery-latest')
        }, undefined, { timeout: 15_000 })
        await Promise.all([staleRecoveryPage, latestRecoveryPage].map((recoveryPage) => recoveryPage.evaluate(async () => {
          await navigator.locks.request('soil.workspace.v2.mutation', async () => {})
        })))
        const finalRecoveryState = await sourcePage.evaluate(() => JSON.parse(window.localStorage.getItem('soil.workspace.v2') ?? '{}'))
        if (JSON.stringify(finalRecoveryState) !== JSON.stringify(recoveryLatest)) {
          throw new Error(`${recoveryOrder}: final recovery state was lossy ${JSON.stringify(finalRecoveryState)}`)
        }
        await sourcePage.waitForFunction(() => window.__workspaceRecoveryWrites.length >= 1, undefined, { timeout: 15_000 })
        const recoveryWriteRevisions = await sourcePage.evaluate(() => window.__workspaceRecoveryWrites.map((raw) => {
          try {
            return JSON.parse(raw).revision
          } catch {
            return null
          }
        }))
        if (recoveryWriteRevisions.some((revision) => revision !== 11)) {
          throw new Error(`${recoveryOrder}: observed transient unbound workspace writes ${JSON.stringify(recoveryWriteRevisions)}`)
        }
        await Promise.all([
          staleRecoveryPage.getByRole('main').getByText('복구 기준 프로젝트', { exact: true }).waitFor({ timeout: 15_000 }),
          staleRecoveryPage.getByRole('main').getByText('최신 복구 프로젝트', { exact: true }).waitFor({ timeout: 15_000 }),
          latestRecoveryPage.getByRole('main').getByText('복구 기준 프로젝트', { exact: true }).waitFor({ timeout: 15_000 }),
          latestRecoveryPage.getByRole('main').getByText('최신 복구 프로젝트', { exact: true }).waitFor({ timeout: 15_000 }),
        ])
        const recoveryErrors = recoveryErrorSinks.flat()
        if (recoveryErrors.length) throw new Error(`${recoveryOrder} recovery browser errors: ${recoveryErrors.join(' | ')}`)
      } finally {
        await recoveryContext.close()
      }
    }

    const revisionZeroContext = await browser.newContext({ viewport: { width: 1000, height: 760 } })
    const revisionZeroPage = await revisionZeroContext.newPage()
    const revisionZeroErrors = watchErrors(revisionZeroPage)
    const revisionZeroWorkspace = {
      schemaVersion: 'soil-workspace-v2',
      revision: 0,
      projects: [{
        schemaVersion: 'analysis-project-v1',
        id: 'project-rev-zero-witness',
        name: 'revision 0 witness',
        datasetId: 'provided-upland-v1',
        createdAt: '2026-08-30T00:00:00.000Z',
        updatedAt: '2026-08-30T00:00:00.000Z',
      }],
      localDatasets: [],
      datasetTombstones: [],
    }
    try {
      await configurePublicRuntime(revisionZeroPage)
      await revisionZeroPage.addInitScript((workspace) => {
        if (window.localStorage.getItem('soil.browser-smoke.revision-zero-seeded') !== null) return
        window.localStorage.setItem('soil.workspace.v2', JSON.stringify(workspace))
        window.localStorage.setItem('soil.workspace.v2.authority', 'v2-authoritative')
        window.localStorage.setItem('soil.browser-smoke.revision-zero-seeded', '1')
      }, revisionZeroWorkspace)
      await revisionZeroPage.goto(`${baseUrl}/home`, { waitUntil: 'domcontentloaded' })
      await revisionZeroPage.getByRole('main').getByText('revision 0 witness', { exact: true }).waitFor({ timeout: 15_000 })
      await revisionZeroPage.waitForFunction(() => {
        try {
          const authority = JSON.parse(window.localStorage.getItem('soil.workspace.v2.commit') ?? '{}')
          return authority.schemaVersion === 'soil-workspace-authority-v3' && authority.revision === 0
        } catch {
          return false
        }
      }, undefined, { timeout: 15_000 })
      const malformedRaw = await revisionZeroPage.evaluate(() => {
        const malformed = JSON.parse(window.localStorage.getItem('soil.workspace.v2') ?? '{}')
        malformed.projects = 'malformed'
        const serialized = JSON.stringify(malformed)
        window.localStorage.setItem('soil.workspace.v2', serialized)
        window.dispatchEvent(new StorageEvent('storage', { key: 'soil.workspace.v2', newValue: serialized }))
        return serialized
      })
      await revisionZeroPage.waitForTimeout(100)
      const malformedPreservation = await revisionZeroPage.evaluate((expectedRaw) => ({
        rawPreserved: window.localStorage.getItem('soil.workspace.v2') === expectedRaw,
        authorityRevision: JSON.parse(window.localStorage.getItem('soil.workspace.v2.commit') ?? '{}').revision,
      }), malformedRaw)
      if (!malformedPreservation.rawPreserved || malformedPreservation.authorityRevision !== 0) {
        throw new Error(`revision-zero malformed raw was overwritten ${JSON.stringify(malformedPreservation)}`)
      }
      await revisionZeroPage.getByRole('main').getByText('revision 0 witness', { exact: true }).waitFor({ timeout: 15_000 })

      await revisionZeroPage.goto(`${baseUrl}/new`, { waitUntil: 'domcontentloaded' })
      // 논에는 기존 프로젝트가 없어 확인 창 없이 곧바로 생성(저장 변경)을 시도한다
      const freshMutationButton = revisionZeroPage.getByRole('button', { name: '전국 유기농 논 연구자료로 시작' })
      await freshMutationButton.waitFor({ timeout: 15_000 })
      const beforeFreshMutation = await revisionZeroPage.evaluate(() => ({
        raw: window.localStorage.getItem('soil.workspace.v2'),
        commit: window.localStorage.getItem('soil.workspace.v2.commit'),
      }))
      if (beforeFreshMutation.raw !== malformedRaw) {
        throw new Error('fresh reader overwrote revision-zero malformed raw before mutation')
      }
      await freshMutationButton.click()
      await revisionZeroPage.waitForTimeout(100)
      const afterFreshMutation = await revisionZeroPage.evaluate(() => ({
        raw: window.localStorage.getItem('soil.workspace.v2'),
        commit: window.localStorage.getItem('soil.workspace.v2.commit'),
      }))
      if (
        afterFreshMutation.raw !== beforeFreshMutation.raw
        || afterFreshMutation.commit !== beforeFreshMutation.commit
      ) {
        throw new Error('fresh reader mutated a revision-zero malformed workspace')
      }

      await revisionZeroPage.goto(`${baseUrl}/home`, { waitUntil: 'domcontentloaded' })

      await revisionZeroPage.evaluate(() => {
        const explicitEmpty = JSON.stringify({
          schemaVersion: 'soil-workspace-v2',
          revision: 0,
          projects: [],
          localDatasets: [],
          datasetTombstones: [],
        })
        window.localStorage.setItem('soil.workspace.v2', explicitEmpty)
        // A legacy marker is intentionally used to exercise its one-time upgrade to an empty-bound
        // revision-0 marker; the verified non-empty fallback must not win a same-revision tie.
        window.localStorage.removeItem('soil.workspace.v2.commit')
        window.localStorage.setItem('soil.workspace.v2.authority', 'v2-authoritative')
        window.dispatchEvent(new StorageEvent('storage', { key: 'soil.workspace.v2', newValue: explicitEmpty }))
      })
      await revisionZeroPage.getByRole('heading', { name: '아직 만든 프로젝트가 없습니다', level: 2 }).waitFor({ timeout: 15_000 })
      await revisionZeroPage.waitForFunction(() => {
        try {
          const state = JSON.parse(window.localStorage.getItem('soil.workspace.v2') ?? '{}')
          const authority = JSON.parse(window.localStorage.getItem('soil.workspace.v2.commit') ?? '{}')
          return state.revision === 0
            && state.projects?.length === 0
            && authority.schemaVersion === 'soil-workspace-authority-v3'
            && authority.revision === 0
        } catch {
          return false
        }
      }, undefined, { timeout: 15_000 })
      if (revisionZeroErrors.length) throw new Error(`revision-zero browser errors: ${revisionZeroErrors.join(' | ')}`)
    } finally {
      await revisionZeroContext.close()
    }

    const clearRecoveryContext = await browser.newContext({ viewport: { width: 1000, height: 760 } })
    const clearSourcePage = await clearRecoveryContext.newPage()
    const clearStalePage = await clearRecoveryContext.newPage()
    const clearLatestPage = await clearRecoveryContext.newPage()
    const clearErrorSinks = [
      watchErrors(clearSourcePage),
      watchErrors(clearStalePage),
      watchErrors(clearLatestPage),
    ]
    try {
      await Promise.all([
        configurePublicRuntime(clearSourcePage),
        configurePublicRuntime(clearStalePage),
        configurePublicRuntime(clearLatestPage),
        installWorkspaceStorageGate(clearStalePage),
      ])
      await clearSourcePage.goto(`${baseUrl}/observed-snapshot-public-v0.1.json`, { waitUntil: 'domcontentloaded' })
      await clearSourcePage.evaluate((workspace) => {
        window.localStorage.clear()
        window.localStorage.setItem('soil.workspace.v2', JSON.stringify(workspace))
        window.localStorage.setItem('soil.workspace.v2.authority', 'v2-authoritative')
      }, recoveryBase)
      await Promise.all([
        clearStalePage.goto(`${baseUrl}/home`, { waitUntil: 'domcontentloaded' }),
        clearLatestPage.goto(`${baseUrl}/home`, { waitUntil: 'domcontentloaded' }),
      ])
      await Promise.all([
        clearStalePage.getByRole('main').getByText('복구 기준 프로젝트', { exact: true }).waitFor({ timeout: 15_000 }),
        clearLatestPage.getByRole('main').getByText('복구 기준 프로젝트', { exact: true }).waitFor({ timeout: 15_000 }),
      ])
      await clearStalePage.evaluate(() => { window.__workspaceStorageGate.drop = true })
      const clearExplicitEmpty = {
        schemaVersion: 'soil-workspace-v2',
        revision: 11,
        projects: [],
        localDatasets: [],
        datasetTombstones: [],
      }
      await clearSourcePage.evaluate(({ state, commit }) => {
        window.localStorage.setItem('soil.workspace.v2.commit', commit)
        window.localStorage.setItem('soil.workspace.v2', JSON.stringify(state))
        window.localStorage.setItem('soil.workspace.v2.authority', 'v2-authoritative')
      }, { state: clearExplicitEmpty, commit: serializeWorkspaceCommit(clearExplicitEmpty) })
      await clearLatestPage.getByRole('heading', { name: '아직 만든 프로젝트가 없습니다', level: 2 }).waitFor({ timeout: 15_000 })
      await clearSourcePage.waitForFunction(() => {
        try {
          const state = JSON.parse(window.localStorage.getItem('soil.workspace.v2') ?? '{}')
          const authority = JSON.parse(window.localStorage.getItem('soil.workspace.v2.commit') ?? '{}')
          return state.revision === 11
            && state.projects?.length === 0
            && authority.schemaVersion === 'soil-workspace-authority-v3'
            && authority.revision === 11
        } catch {
          return false
        }
      }, undefined, { timeout: 15_000 })
      await clearLatestPage.close()
      await clearSourcePage.evaluate(() => window.localStorage.removeItem('soil.workspace.v2'))

      const clearReloadPage = await clearRecoveryContext.newPage()
      const clearReloadErrors = watchErrors(clearReloadPage)
      clearErrorSinks.push(clearReloadErrors)
      await configurePublicRuntime(clearReloadPage)
      await clearReloadPage.goto(`${baseUrl}/home`, { waitUntil: 'domcontentloaded' })
      await clearReloadPage.getByRole('heading', { name: '아직 만든 프로젝트가 없습니다', level: 2 }).waitFor({ timeout: 15_000 })
      if (await clearReloadPage.getByRole('main').getByText('복구 기준 프로젝트', { exact: true }).count()) {
        throw new Error('explicit-empty reload resurrected the stale project')
      }
      if (await clearSourcePage.evaluate(() => window.localStorage.getItem('soil.workspace.v2') !== null)) {
        throw new Error('synthetic authority empty was incorrectly persisted after reload')
      }

      await clearStalePage.evaluate(() => {
        window.__workspaceStorageGate.drop = false
        window.dispatchEvent(new StorageEvent('storage', { key: 'soil.workspace.v2', newValue: null }))
      })
      await clearStalePage.getByRole('heading', { name: '아직 만든 프로젝트가 없습니다', level: 2 }).waitFor({ timeout: 15_000 })
      if (await clearStalePage.getByRole('main').getByText('복구 기준 프로젝트', { exact: true }).count()) {
        throw new Error('stale peer resurrected data after explicit-empty reload')
      }
      if (await clearSourcePage.evaluate(() => window.localStorage.getItem('soil.workspace.v2') !== null)) {
        throw new Error('stale peer re-persisted data after explicit-empty reload')
      }
      const clearErrors = clearErrorSinks.flat()
      if (clearErrors.length) throw new Error(`explicit-empty recovery browser errors: ${clearErrors.join(' | ')}`)
    } finally {
      await clearRecoveryContext.close()
    }

    const syntheticMutationContext = await browser.newContext({ viewport: { width: 1000, height: 820 } })
    const syntheticMutationPage = await syntheticMutationContext.newPage()
    const syntheticMutationErrors = watchErrors(syntheticMutationPage)
    try {
      await configurePublicRuntime(syntheticMutationPage)
      const protectedCommit = serializeWorkspaceCommit(recoveryBase)
      await syntheticMutationPage.addInitScript(({ commit }) => {
        window.localStorage.clear()
        window.localStorage.setItem('soil.workspace.v2.commit', commit)
        window.localStorage.setItem('soil.workspace.v2.authority', 'v2-authoritative')
      }, { commit: protectedCommit })
      await syntheticMutationPage.goto(`${baseUrl}/new`, { waitUntil: 'domcontentloaded' })
      await syntheticMutationPage.getByRole('heading', { name: '새 분석', level: 1 }).waitFor({ timeout: 15_000 })
      await syntheticMutationPage.getByRole('button', { name: /파일 올리기/ }).click()
      await syntheticMutationPage.getByLabel('파일 선택').setInputFiles({
        name: 'synthetic-mutation.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(uploadCsv(), 'utf8'),
      })
      await syntheticMutationPage.getByText('완전사례 32 · 제외 0', { exact: true }).waitFor({ timeout: 15_000 })
      await syntheticMutationPage.getByRole('checkbox', { name: /한 행이 한 개의 독립 포장시료/ }).check()
      await syntheticMutationPage.getByRole('button', { name: /저장하고 분석 시작/ }).click()
      await syntheticMutationPage.getByText('저장된 작업공간을 확인할 수 없어 변경을 중단했습니다', { exact: false }).waitFor({ timeout: 15_000 })
      const protectedAfterMutation = await syntheticMutationPage.evaluate(() => ({
        commit: window.localStorage.getItem('soil.workspace.v2.commit'),
        workspace: window.localStorage.getItem('soil.workspace.v2'),
      }))
      if (protectedAfterMutation.commit !== protectedCommit || protectedAfterMutation.workspace !== null) {
        throw new Error(`synthetic empty issued workspace authority: ${JSON.stringify(protectedAfterMutation)}`)
      }
      if (syntheticMutationErrors.length) throw new Error(`synthetic mutation browser errors: ${syntheticMutationErrors.join(' | ')}`)
    } finally {
      await syntheticMutationContext.close()
    }

    const legacyDeletionContext = await browser.newContext({ viewport: { width: 1000, height: 760 } })
    const legacyDeletionSource = await legacyDeletionContext.newPage()
    const legacyDeletionModern = await legacyDeletionContext.newPage()
    const legacyDeletionErrors = [watchErrors(legacyDeletionSource), watchErrors(legacyDeletionModern)]
    try {
      await Promise.all([
        configurePublicRuntime(legacyDeletionSource),
        configurePublicRuntime(legacyDeletionModern),
      ])
      await legacyDeletionSource.goto(`${baseUrl}/favicon.svg`, { waitUntil: 'domcontentloaded' })
      await legacyDeletionSource.evaluate(({ workspace, commit }) => {
        window.localStorage.clear()
        window.localStorage.setItem('soil.workspace.v2.commit', commit)
        window.localStorage.setItem('soil.workspace.v2', JSON.stringify(workspace))
        window.localStorage.setItem('soil.workspace.v2.authority', 'v2-authoritative')
      }, { workspace: storedWorkspace, commit: storedCommit })
      await legacyDeletionModern.goto(`${baseUrl}/new`, { waitUntil: 'domcontentloaded' })
      await legacyDeletionModern.getByRole('main').getByText('브라우저토양', { exact: true }).waitFor({ timeout: 15_000 })

      const deletedDatasetId = storedWorkspace.localDatasets[0].id
      const legacyDeletion = {
        ...storedWorkspace,
        revision: storedWorkspace.revision + 1,
        projects: storedWorkspace.projects.filter((project) => project.datasetId !== deletedDatasetId),
        localDatasets: storedWorkspace.localDatasets.filter((dataset) => dataset.id !== deletedDatasetId),
        datasetTombstones: [{
          schemaVersion: 'dataset-tombstone-v1',
          datasetId: deletedDatasetId,
          deletedAt: '2026-08-31T00:00:00.000Z',
          revision: storedWorkspace.revision + 1,
        }, ...storedWorkspace.datasetTombstones],
      }
      await legacyDeletionSource.evaluate((workspace) => {
        // Exact pre-upgrade writer contract: v2 + legacy marker, without the new commit key.
        window.localStorage.setItem('soil.workspace.v2', JSON.stringify(workspace))
        window.localStorage.setItem('soil.workspace.v2.authority', 'v2-authoritative')
      }, legacyDeletion)
      await legacyDeletionModern.getByRole('main').getByText('브라우저토양', { exact: true }).waitFor({ state: 'detached', timeout: 15_000 })
      await legacyDeletionSource.waitForFunction((expectedRevision) => {
        try {
          const state = JSON.parse(window.localStorage.getItem('soil.workspace.v2') ?? '{}')
          const authority = JSON.parse(window.localStorage.getItem('soil.workspace.v2.commit') ?? '{}')
          return state.revision === expectedRevision
            && state.localDatasets?.length === 0
            && state.projects?.length === 0
            && authority.schemaVersion === 'soil-workspace-authority-v3'
            && authority.phase === 'committed'
            && authority.revision === expectedRevision
        } catch {
          return false
        }
      }, legacyDeletion.revision, { timeout: 15_000 })
      const postDeletionStorage = await legacyDeletionSource.evaluate(() => JSON.stringify({ ...window.localStorage }))
      if (postDeletionStorage.includes('브라우저토양') || postDeletionStorage.includes('"values"')) {
        throw new Error('cached legacy deletion left private workspace matrix/name in localStorage')
      }
      const deletionErrors = legacyDeletionErrors.flat()
      if (deletionErrors.length) throw new Error(`cached legacy deletion browser errors: ${deletionErrors.join(' | ')}`)
    } finally {
      await legacyDeletionContext.close()
    }

    const freshLegacyDeletionContext = await browser.newContext({ viewport: { width: 1000, height: 760 } })
    const freshLegacyDeletionPage = await freshLegacyDeletionContext.newPage()
    const freshLegacyDeletionErrors = watchErrors(freshLegacyDeletionPage)
    const deletedLegacyProject = {
      schemaVersion: 'analysis-project-v1',
      id: 'project-fresh-legacy-deleted',
      name: 'fresh legacy 삭제 대상',
      datasetId: 'provided-upland-v1',
      createdAt: '2026-08-30T09:00:00.000Z',
      updatedAt: '2026-08-30T09:00:00.000Z',
    }
    const retainedLegacyProject = {
      ...deletedLegacyProject,
      id: 'project-fresh-legacy-retained',
      name: 'fresh legacy 보존 프로젝트',
    }
    const freshLegacyBase = {
      schemaVersion: 'soil-workspace-v2',
      revision: 20,
      projects: [deletedLegacyProject, retainedLegacyProject],
      localDatasets: [],
      datasetTombstones: [],
    }
    const freshLegacyDeletion = {
      ...freshLegacyBase,
      revision: 21,
      projects: [retainedLegacyProject],
    }
    try {
      await configurePublicRuntime(freshLegacyDeletionPage)
      await freshLegacyDeletionPage.addInitScript(({ deletion, commit }) => {
        window.localStorage.clear()
        window.localStorage.setItem('soil.workspace.v2.commit', commit)
        window.localStorage.setItem('soil.workspace.v2', JSON.stringify(deletion))
        window.localStorage.setItem('soil.workspace.v2.authority', 'v2-authoritative')
      }, { deletion: freshLegacyDeletion, commit: serializeWorkspaceCommit(freshLegacyBase) })
      await freshLegacyDeletionPage.goto(`${baseUrl}/home`, { waitUntil: 'domcontentloaded' })
      await freshLegacyDeletionPage.getByRole('main').getByText('fresh legacy 보존 프로젝트', { exact: true }).waitFor({ timeout: 15_000 })
      if (await freshLegacyDeletionPage.getByRole('main').getByText('fresh legacy 삭제 대상', { exact: true }).count()) {
        throw new Error('fresh upgraded reader revived a project deleted by the exact predecessor')
      }
      await freshLegacyDeletionPage.waitForFunction(({ retainedId }) => {
        const state = JSON.parse(window.localStorage.getItem('soil.workspace.v2') ?? '{}')
        const authority = JSON.parse(window.localStorage.getItem('soil.workspace.v2.commit') ?? '{}')
        return state.revision === 21
          && state.projects?.length === 1
          && state.projects[0]?.id === retainedId
          && authority.schemaVersion === 'soil-workspace-authority-v3'
          && authority.phase === 'committed'
          && authority.revision === 21
      }, { retainedId: retainedLegacyProject.id }, { timeout: 15_000 })
      if (freshLegacyDeletionErrors.length) {
        throw new Error(`fresh legacy deletion browser errors: ${freshLegacyDeletionErrors.join(' | ')}`)
      }
    } finally {
      await freshLegacyDeletionContext.close()
    }

    const cappedLegacyDeletionContext = await browser.newContext({ viewport: { width: 1000, height: 760 } })
    const cappedLegacyDeletionPage = await cappedLegacyDeletionContext.newPage()
    const cappedLegacyDeletionErrors = watchErrors(cappedLegacyDeletionPage)
    const cappedPriorTombstones = Array.from({ length: 512 }, (_, index) => ({
      schemaVersion: 'dataset-tombstone-v1',
      datasetId: `dataset-capped-prior-${String(index).padStart(3, '0')}`,
      deletedAt: '2026-08-30T00:00:00.000Z',
      revision: 1,
    }))
    const cappedDatasetId = storedWorkspace.localDatasets[0].id
    const cappedLegacyBase = {
      ...storedWorkspace,
      revision: 30,
      datasetTombstones: cappedPriorTombstones,
    }
    const cappedLegacyDeletion = {
      ...cappedLegacyBase,
      revision: 31,
      projects: cappedLegacyBase.projects.filter((project) => project.datasetId !== cappedDatasetId),
      localDatasets: cappedLegacyBase.localDatasets.filter((dataset) => dataset.id !== cappedDatasetId),
      datasetTombstones: [{
        schemaVersion: 'dataset-tombstone-v1',
        datasetId: cappedDatasetId,
        deletedAt: '2026-08-31T00:02:00.000Z',
        revision: 31,
      }, ...cappedPriorTombstones].slice(0, 512),
    }
    try {
      await configurePublicRuntime(cappedLegacyDeletionPage)
      await cappedLegacyDeletionPage.addInitScript(({ deletion, commit }) => {
        window.localStorage.clear()
        window.localStorage.setItem('soil.workspace.v2.commit', commit)
        window.localStorage.setItem('soil.workspace.v2', JSON.stringify(deletion))
        window.localStorage.setItem('soil.workspace.v2.authority', 'v2-authoritative')
      }, { deletion: cappedLegacyDeletion, commit: serializeWorkspaceCommit(cappedLegacyBase) })
      await cappedLegacyDeletionPage.goto(`${baseUrl}/new`, { waitUntil: 'domcontentloaded' })
      await cappedLegacyDeletionPage.waitForFunction(({ datasetId }) => {
        const state = JSON.parse(window.localStorage.getItem('soil.workspace.v2') ?? '{}')
        const authority = JSON.parse(window.localStorage.getItem('soil.workspace.v2.commit') ?? '{}')
        return state.revision === 31
          && state.localDatasets?.length === 0
          && state.datasetTombstones?.length === 512
          && state.datasetTombstones.some((entry) => entry.datasetId === datasetId)
          && authority.schemaVersion === 'soil-workspace-authority-v3'
          && authority.phase === 'committed'
          && authority.revision === 31
      }, { datasetId: cappedDatasetId }, { timeout: 15_000 })
      if (await cappedLegacyDeletionPage.getByRole('main').getByText('브라우저토양', { exact: true }).count()) {
        throw new Error('fresh upgraded reader revived a local dataset deleted at the predecessor tombstone cap')
      }
      const cappedStorage = await cappedLegacyDeletionPage.evaluate(() => JSON.stringify({ ...window.localStorage }))
      if (cappedStorage.includes('브라우저토양') || cappedStorage.includes('"values"')) {
        throw new Error('capped predecessor deletion left private workspace matrix/name in localStorage')
      }
      if (cappedLegacyDeletionErrors.length) {
        throw new Error(`capped legacy deletion browser errors: ${cappedLegacyDeletionErrors.join(' | ')}`)
      }
    } finally {
      await cappedLegacyDeletionContext.close()
    }

    const predecessorAdditionBase = {
      ...storedWorkspace,
      revision: 50,
      projects: [],
      localDatasets: [],
      datasetTombstones: [],
    }
    const predecessorAddition = {
      ...predecessorAdditionBase,
      revision: 51,
      projects: [storedWorkspace.projects[0]],
      localDatasets: [storedWorkspace.localDatasets[0]],
    }
    const predecessorAdditionBaseCommit = serializeWorkspaceCommit(predecessorAdditionBase)
    const cachedAdditionContext = await browser.newContext({ viewport: { width: 1000, height: 760 } })
    await cachedAdditionContext.addInitScript(({ base, commit }) => {
      window.localStorage.clear()
      window.localStorage.setItem('soil.workspace.v2', JSON.stringify(base))
      window.localStorage.setItem('soil.workspace.v2.commit', commit)
      window.localStorage.setItem('soil.workspace.v2.authority', 'v2-authoritative')
    }, { base: predecessorAdditionBase, commit: predecessorAdditionBaseCommit })
    const cachedAdditionSource = await cachedAdditionContext.newPage()
    const cachedAdditionReader = await cachedAdditionContext.newPage()
    const cachedAdditionSourceErrors = watchErrors(cachedAdditionSource)
    const cachedAdditionReaderErrors = watchErrors(cachedAdditionReader)
    try {
      await Promise.all([
        configurePublicRuntime(cachedAdditionSource),
        configurePublicRuntime(cachedAdditionReader),
      ])
      await installWorkspaceStorageGate(cachedAdditionReader)
      await Promise.all([
        cachedAdditionSource.goto(`${baseUrl}/new`, { waitUntil: 'domcontentloaded' }),
        cachedAdditionReader.goto(`${baseUrl}/new`, { waitUntil: 'domcontentloaded' }),
      ])
      await cachedAdditionReader.getByRole('heading', { name: '새 분석', level: 1 }).waitFor({ timeout: 15_000 })
      await cachedAdditionReader.getByRole('heading', { name: '내가 올린 자료', level: 2 }).waitFor({ state: 'detached', timeout: 15_000 })
      await cachedAdditionSource.evaluate((candidate) => {
        window.localStorage.setItem('soil.workspace.v2', JSON.stringify(candidate))
        window.localStorage.setItem('soil.workspace.v2.authority', 'v2-authoritative')
      }, predecessorAddition)
      await cachedAdditionReader.waitForFunction(() => window.__workspaceStorageGate.events >= 1, undefined, { timeout: 15_000 })
      await cachedAdditionReader.evaluate(async () => {
        await navigator.locks.request('soil.workspace.v2.mutation', async () => {})
      })
      const cachedAdditionStorage = await cachedAdditionReader.evaluate(() => ({
        raw: window.localStorage.getItem('soil.workspace.v2') ?? '',
        commit: window.localStorage.getItem('soil.workspace.v2.commit') ?? '',
      }))
      if (cachedAdditionStorage.raw !== JSON.stringify(predecessorAddition)) {
        throw new Error('cached predecessor upload bytes were overwritten or removed')
      }
      if (cachedAdditionStorage.commit !== predecessorAdditionBaseCommit) {
        throw new Error('cached predecessor upload minted current authority')
      }
      if (!cachedAdditionStorage.raw.includes('브라우저토양.csv')) {
        throw new Error('cached predecessor private upload is not recoverable')
      }
      if (await cachedAdditionReader.getByRole('main').getByText('브라우저토양', { exact: true }).count()) {
        throw new Error('unbound predecessor upload was projected after explicit authority')
      }
      const cachedAdditionErrors = [...cachedAdditionSourceErrors, ...cachedAdditionReaderErrors]
      if (cachedAdditionErrors.length) {
        throw new Error(`cached predecessor addition browser errors: ${cachedAdditionErrors.join(' | ')}`)
      }
    } finally {
      await cachedAdditionContext.close()
    }

    const freshAdditionContext = await browser.newContext({ viewport: { width: 1000, height: 760 } })
    await freshAdditionContext.addInitScript(({ candidate, commit }) => {
      window.localStorage.clear()
      window.localStorage.setItem('soil.workspace.v2', JSON.stringify(candidate))
      window.localStorage.setItem('soil.workspace.v2.commit', commit)
      window.localStorage.setItem('soil.workspace.v2.authority', 'v2-authoritative')
    }, { candidate: predecessorAddition, commit: predecessorAdditionBaseCommit })
    const freshAdditionPage = await freshAdditionContext.newPage()
    const freshAdditionErrors = watchErrors(freshAdditionPage)
    try {
      await configurePublicRuntime(freshAdditionPage)
      await freshAdditionPage.goto(`${baseUrl}/new`, { waitUntil: 'domcontentloaded' })
      await freshAdditionPage.getByRole('heading', { name: '새 분석', level: 1 }).waitFor({ timeout: 15_000 })
      await freshAdditionPage.getByRole('heading', { name: '내가 올린 자료', level: 2 }).waitFor({ state: 'detached', timeout: 15_000 })
      await freshAdditionPage.evaluate(async () => {
        await navigator.locks.request('soil.workspace.v2.mutation', async () => {})
      })
      const freshAdditionStorage = await freshAdditionPage.evaluate(() => ({
        raw: window.localStorage.getItem('soil.workspace.v2') ?? '',
        commit: window.localStorage.getItem('soil.workspace.v2.commit') ?? '',
      }))
      if (freshAdditionStorage.raw !== JSON.stringify(predecessorAddition)) {
        throw new Error('fresh predecessor upload bytes were overwritten or removed')
      }
      if (freshAdditionStorage.commit !== predecessorAdditionBaseCommit) {
        throw new Error('fresh predecessor upload minted current authority')
      }
      if (!freshAdditionStorage.raw.includes('브라우저토양.csv')) {
        throw new Error('fresh predecessor private upload is not recoverable')
      }
      if (freshAdditionErrors.length) {
        throw new Error(`fresh predecessor addition browser errors: ${freshAdditionErrors.join(' | ')}`)
      }
    } finally {
      await freshAdditionContext.close()
    }

    const pendingPreviousBase = {
      ...storedWorkspace,
      revision: 60,
      projects: [storedWorkspace.projects[0]],
      localDatasets: [storedWorkspace.localDatasets[0]],
      datasetTombstones: [],
    }
    const pendingPreviousTop = {
      ...pendingPreviousBase,
      revision: 61,
      projects: [{
        ...storedWorkspace.projects[0],
        id: 'project-browser-pending-interrupted',
        datasetId: 'provided-upland-v1',
        name: '중단된 후보 프로젝트',
      }, ...pendingPreviousBase.projects],
    }
    const pendingPreviousDeletion = {
      ...predecessorAdditionBase,
      revision: 61,
      datasetTombstones: [{
        schemaVersion: 'dataset-tombstone-v1',
        datasetId: storedWorkspace.localDatasets[0].id,
        deletedAt: '2026-08-31T00:02:00.000Z',
        revision: 61,
      }],
    }
    const pendingPreviousContext = await browser.newContext({ viewport: { width: 1000, height: 760 } })
    await pendingPreviousContext.addInitScript(({ candidate, pending }) => {
      window.localStorage.clear()
      window.localStorage.setItem('soil.workspace.v2', JSON.stringify(candidate))
      window.localStorage.setItem('soil.workspace.v2.commit', pending)
      window.localStorage.setItem('soil.workspace.v2.authority', 'v2-authoritative')
    }, {
      candidate: pendingPreviousDeletion,
      pending: serializeWorkspacePending(pendingPreviousTop, pendingPreviousBase),
    })
    const pendingPreviousPage = await pendingPreviousContext.newPage()
    const pendingPreviousErrors = watchErrors(pendingPreviousPage)
    try {
      await configurePublicRuntime(pendingPreviousPage)
      await pendingPreviousPage.goto(`${baseUrl}/new`, { waitUntil: 'domcontentloaded' })
      await pendingPreviousPage.getByRole('heading', { name: '새 분석', level: 1 }).waitFor({ timeout: 15_000 })
      await pendingPreviousPage.getByRole('heading', { name: '내가 올린 자료', level: 2 }).waitFor({ state: 'detached', timeout: 15_000 })
      await pendingPreviousPage.waitForFunction((datasetId) => {
        const state = JSON.parse(window.localStorage.getItem('soil.workspace.v2') ?? '{}')
        const authority = JSON.parse(window.localStorage.getItem('soil.workspace.v2.commit') ?? '{}')
        return state.revision === 61
          && state.localDatasets?.length === 0
          && state.datasetTombstones?.some((entry) => entry.datasetId === datasetId)
          && authority.phase === 'committed'
          && authority.revision === 61
      }, storedWorkspace.localDatasets[0].id, { timeout: 15_000 })
      const pendingPreviousStorage = await pendingPreviousPage.evaluate(() => JSON.stringify({ ...window.localStorage }))
      if (pendingPreviousStorage.includes('브라우저토양.csv')) {
        throw new Error('pending.previous deletion resurrected private upload bytes')
      }
      if (pendingPreviousErrors.length) {
        throw new Error(`pending.previous deletion browser errors: ${pendingPreviousErrors.join(' | ')}`)
      }
    } finally {
      await pendingPreviousContext.close()
    }

    const raceContext = await browser.newContext({ viewport: { width: 1000, height: 760 } })
    const racePageA = await raceContext.newPage()
    const racePageB = await raceContext.newPage()
    const raceErrorsA = watchErrors(racePageA)
    const raceErrorsB = watchErrors(racePageB)
    try {
      await configurePublicRuntime(racePageA)
      await configurePublicRuntime(racePageB)
      await racePageA.goto(`${baseUrl}/home`, { waitUntil: 'domcontentloaded' })
      await racePageA.evaluate(({ workspace, commit }) => {
        window.localStorage.setItem('soil.workspace.v2.commit', commit)
        window.localStorage.setItem('soil.workspace.v2', JSON.stringify(workspace))
        window.localStorage.setItem('soil.workspace.v2.authority', 'v2-authoritative')
      }, { workspace: storedWorkspace, commit: storedCommit })
      await Promise.all([
        racePageA.goto(`${baseUrl}/new`, { waitUntil: 'domcontentloaded' }),
        racePageB.goto(`${baseUrl}/new`, { waitUntil: 'domcontentloaded' }),
      ])
      await Promise.all([
        racePageA.getByRole('main').getByText('브라우저토양', { exact: true }).waitFor({ timeout: 15_000 }),
        racePageB.getByRole('main').getByText('브라우저토양', { exact: true }).waitFor({ timeout: 15_000 }),
      ])
      const hasWebLocks = await racePageB.evaluate(() => Boolean(navigator.locks))
      if (!hasWebLocks) throw new Error('Chromium did not expose Web Locks for cross-tab workspace serialization')
      await racePageB.evaluate(async () => {
        // Drain startup work, then pause the create operation only after it
        // really owns the mutation lock. A digest call alone proves no order.
        const lockName = 'soil.workspace.v2.mutation'
        await navigator.locks.request(lockName, async () => {})
        const nativeRequest = navigator.locks.request.bind(navigator.locks)
        let held = false
        navigator.locks.request = (name, ...args) => {
          if (name !== lockName) return nativeRequest(name, ...args)
          const callback = args.pop()
          args.push(async (lock) => {
            if (!held) {
              held = true
              window.__workspaceMutationHeld = true
              await new Promise((resolve) => { window.__releaseWorkspaceMutation = resolve })
            }
            return callback(lock)
          })
          return nativeRequest(name, ...args)
        }
      })
      await createFromMyData(racePageB)
      await racePageB.waitForFunction(() => window.__workspaceMutationHeld === true)
      await acceptLocalDatasetDeletion(racePageA)
      await racePageB.evaluate(() => window.__releaseWorkspaceMutation())
      await racePageA.waitForFunction(({ datasetId, minRevision }) => {
        const state = JSON.parse(window.localStorage.getItem('soil.workspace.v2') ?? '{}')
        return state.revision >= minRevision
          && state.localDatasets?.length === 0
          && state.projects?.length === 0
          && state.datasetTombstones?.some((entry) => entry.datasetId === datasetId)
      }, { datasetId: storedWorkspace.localDatasets[0].id, minRevision: storedWorkspace.revision + 2 }, { timeout: 15_000 })
      const raceState = await racePageA.evaluate(() => JSON.parse(window.localStorage.getItem('soil.workspace.v2') ?? '{}'))
      if (raceState.revision < storedWorkspace.revision + 2) throw new Error(`cross-tab revisions did not serialize: ${raceState.revision}`)
      const raceErrors = [...raceErrorsA, ...raceErrorsB]
      if (raceErrors.length) throw new Error(`cross-tab serialization browser errors: ${raceErrors.join(' | ')}`)
    } finally {
      await raceContext.close()
    }

    const navigation = page.getByRole('navigation', { name: '프로젝트 단계' })
    await navigation.getByRole('link', { name: /자료 확인$/ }).click()
    await page.getByRole('heading', { name: '0 자료 확인', level: 1 }).waitFor()
    await navigation.getByRole('link', { name: /분포·전처리$/ }).click()
    await page.getByRole('heading', { name: '1 분포·전처리', level: 1 }).waitFor({ timeout: 15_000 })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: '1 분포·전처리', level: 1 }).waitFor({ timeout: 15_000 })
    if (new URL(page.url()).pathname !== `${projectPath}/distribution`) throw new Error('local project did not survive reload')
    const ureCard = page.locator('.dist-card').filter({ hasText: 'URE' })
    await ureCard.getByText('전처리 조정').click()
    await ureCard
      .getByRole('group', { name: '우레아제(URE) 이상치 처리' })
      .getByRole('button', { name: '윈저 5%' })
      .click()
    await assertNoHorizontalOverflow(page, 'local upload journey')
    await page.screenshot({ path: '/tmp/soil-local-upload-distribution-1280x900.png', fullPage: false })
    const localStages = [
      ['indicators', '2 대표지표 선발'],
      ['scoring', '3 점수화'],
      ['integration', '4 가중·통합'],
      ['validation', '5 검증·저장'],
      ['assessment', '6 건강성 평가'],
      ['compare', '점수화 함수 비교'],
      ['diagnosis', '내 포장 진단'],
      ['methods', '계산 방법'],
      ['evidence', '문헌 근거·Q&A'],
    ]
    for (const [suffix, heading] of localStages) {
      await page.goto(`${baseUrl}${projectPath}/${suffix}`, { waitUntil: 'domcontentloaded' })
      await page.getByRole('heading', { name: heading, level: 1 }).waitFor({ timeout: 15_000 })
      if (suffix === 'indicators') {
        await page.getByText(/포장\(행\) 단위 부트스트랩/).waitFor({ timeout: 15_000 })
        await page.getByText('전처리 후 상수열 제외', { exact: false }).waitFor({ timeout: 15_000 }).catch(async () => {
          const diagnostics = await page.evaluate(() => ({
            prep: Object.fromEntries(Object.entries(window.localStorage).filter(([key]) => key.startsWith('soil.prep.'))),
            inputMode: Object.fromEntries(Object.entries(window.localStorage).filter(([key]) => key.startsWith('soil.mds.input.'))),
            body: document.body.innerText.slice(0, 4000),
          }))
          throw new Error(`post-preprocessing constant UI missing: ${JSON.stringify(diagnostics)}`)
        })
        // 내 자료 안정성은 브라우저에서 계산한다 — 눌러서 결과가 나오고, 행렬이 어떤 요청에도 실리지 않아야 한다.
        const egressBefore = matrixEgress.length
        // 설정이 멈추면 저절로 계산한다(11-13) — 결과가 나오고 칩에 재선발 비율이 붙는다
        await page.getByLabel('안정성 요약').waitFor({ timeout: 120_000 })
        await page.getByText(/^안정성 \d+%$/).first().waitFor({ timeout: 15_000 })
        if (matrixEgress.length !== egressBefore) throw new Error(`local stability sent the matrix: ${matrixEgress.join(', ')}`)
      }
      if (suffix === 'integration') {
        await page.getByText(/선택한 21개 지표 모두 이 자료의 관측 분포 기준/).waitFor({ timeout: 15_000 })
        if (await page.getByText(/화학성은 문헌 기준/).count()) throw new Error('local cohort was mislabeled as literature-based')
      }
      await assertNoHorizontalOverflow(page, `local ${suffix}`)
    }
    // 내 자료 프로젝트에는 권역 집계가 없다 — 권역 주소는 계산 방법으로 가고 사이드바에 권역 자료가 없다
    await page.goto(`${baseUrl}${projectPath}/regions`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: '계산 방법', level: 1 }).waitFor({ timeout: 15_000 })
    if (new URL(page.url()).pathname !== `${projectPath}/methods`) throw new Error('local regions route did not redirect to methods')
    if (await page.getByRole('navigation', { name: '프로젝트 단계' }).getByRole('link', { name: '권역 자료' }).count()) throw new Error('local project exposed the provided-only regions link')

    const tamperContext = await browser.newContext({ viewport: { width: 900, height: 760 } })
    const tamperPage = await tamperContext.newPage()
    await configurePublicRuntime(tamperPage)
    const tamperErrors = watchErrors(tamperPage)
    await tamperPage.addInitScript((workspace) => {
      window.localStorage.setItem('soil.workspace.v2', JSON.stringify(workspace))
    }, storedWorkspace)
    await tamperPage.goto(`${baseUrl}/new`, { waitUntil: 'domcontentloaded' })
    await tamperPage.getByRole('main').getByText('브라우저토양', { exact: true }).waitFor({ timeout: 15_000 })
    await tamperPage.evaluate(() => {
      const workspace = JSON.parse(window.localStorage.getItem('soil.workspace.v2') ?? '{}')
      workspace.localDatasets[0].values[0][0] += 1_000_000
      const serialized = JSON.stringify(workspace)
      window.localStorage.setItem('soil.workspace.v2', serialized)
      window.dispatchEvent(new StorageEvent('storage', { key: 'soil.workspace.v2', newValue: serialized }))
    })
    const tamperedMatrixValue = storedWorkspace.localDatasets[0].values[0][0] + 1_000_000
    await tamperPage.evaluate(async () => {
      await navigator.locks.request('soil.workspace.v2.mutation', async () => {})
    })
    await tamperPage.getByRole('main').getByText('브라우저토양', { exact: true }).waitFor({ timeout: 15_000 })
    if (new URL(tamperPage.url()).pathname !== '/new') throw new Error('same-tab tamper changed route')
    const sameTabAfterTamper = await tamperPage.evaluate(() => ({
      state: JSON.parse(window.localStorage.getItem('soil.workspace.v2') ?? '{}'),
      commit: window.localStorage.getItem('soil.workspace.v2.commit') ?? '',
    }))
    if (
      sameTabAfterTamper.state.localDatasets?.length !== 1
      || sameTabAfterTamper.state.localDatasets[0].values[0][0] !== tamperedMatrixValue
      || sameTabAfterTamper.state.localDatasets[0].contentSha256 !== storedWorkspace.localDatasets[0].contentSha256
      || sameTabAfterTamper.state.projects?.length !== storedWorkspace.projects.length
      || sameTabAfterTamper.commit !== storedCommit
    ) throw new Error('same-tab unbound tamper was overwritten, deleted, or granted authority')
    if (tamperErrors.length) throw new Error(`same-tab tamper browser errors: ${tamperErrors.join(' | ')}`)
    await tamperContext.close()

    const sibling = await context.newPage()
    await installWorkspaceStorageGate(sibling)
    await configurePublicRuntime(sibling)
    sibling.on('pageerror', (error) => errors.push(`sibling page: ${error.message}`))
    sibling.on('console', (message) => {
      if (message.type() === 'error') errors.push(`sibling console: ${message.text()}`)
    })
    await sibling.goto(`${baseUrl}/new`, { waitUntil: 'domcontentloaded' })
    await sibling.getByRole('main').getByText('브라우저토양', { exact: true }).waitFor({ timeout: 15_000 })
    const staleCreate = { click: () => createFromMyData(sibling) }
    await sibling.evaluate(() => { window.__workspaceStorageGate.hold = true })
    try {
      await page.goto(`${baseUrl}/new`, { waitUntil: 'domcontentloaded' })
      await acceptLocalDatasetDeletion(page)
      await page.getByRole('heading', { name: '새 분석', level: 1 }).waitFor({ timeout: 15_000 })
      await page.getByRole('heading', { name: '내가 올린 자료', level: 2 }).waitFor({ state: 'detached', timeout: 15_000 })
      await page.waitForFunction((datasetId) => {
        const state = JSON.parse(window.localStorage.getItem('soil.workspace.v2') ?? '{}')
        const authority = JSON.parse(window.localStorage.getItem('soil.workspace.v2.commit') ?? '{}')
        return state.localDatasets?.length === 0 && state.projects?.length === 0
          && state.datasetTombstones?.some((item) => item.datasetId === datasetId)
          && authority.phase === 'committed' && authority.revision === state.revision
      }, storedWorkspace.localDatasets[0].id)
      // The held storage callbacks keep B's real button stale until this click.
      // A swallowed locator timeout is not evidence that a mutation ran.
      await staleCreate.click()
      await sibling.getByRole('heading', { name: '새 분석', level: 1 }).waitFor({ timeout: 15_000 })
      await sibling.getByRole('heading', { name: '내가 올린 자료', level: 2 }).waitFor({ state: 'detached', timeout: 15_000 })
    } catch (error) {
      console.error('WORKSPACE_DELETE_FAILURE', JSON.stringify(await Promise.all([workspaceFailureState(page), workspaceFailureState(sibling)])))
      throw error
    } finally {
      await sibling.evaluate(() => window.__releaseWorkspaceStorageEvents()).catch(() => undefined)
    }
    await sibling.close()

    const removedStorage = await page.evaluate(() => ({
      raw: window.localStorage.getItem('soil.workspace.v2') ?? '',
      commit: window.localStorage.getItem('soil.workspace.v2.commit') ?? '',
    }))
    if (removedStorage.raw.includes('브라우저토양.csv') || removedStorage.raw.includes(projectPath.split('/').pop())) {
      throw new Error('deleted local dataset or project remained in browser storage')
    }

    const tamperedWorkspace = structuredClone(storedWorkspace)
    tamperedWorkspace.localDatasets[0].values[0][0] += 1_000_000
    await page.evaluate((workspace) => {
      window.localStorage.setItem('soil.workspace.v2', JSON.stringify(workspace))
    }, tamperedWorkspace)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: '새 분석', level: 1 }).waitFor({ timeout: 15_000 })
      await page.getByRole('heading', { name: '내가 올린 자료', level: 2 }).waitFor({ state: 'detached', timeout: 15_000 })
    const afterTamper = await page.evaluate(() => ({
      raw: window.localStorage.getItem('soil.workspace.v2') ?? '',
      commit: window.localStorage.getItem('soil.workspace.v2.commit') ?? '',
    }))
    if (afterTamper.raw !== JSON.stringify(tamperedWorkspace) || afterTamper.commit !== removedStorage.commit) {
      throw new Error('tampered payload was overwritten, removed, or granted authority')
    }

    if (matrixEgress.length) throw new Error(`local matrix left the browser: ${matrixEgress.join(' | ')}`)
    if (errors.length) throw new Error(`local upload browser errors: ${errors.join(' | ')}`)
  } finally {
    await context.close()
  }
}

async function verifyPaddyReadOnly(browser) {
  const { context, page, errors } = await newPage(browser, { width: 1280, height: 900 })
  try {
    await page.goto(`${baseUrl}/projects/observed-paddy/scoring`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: '3 점수화', level: 1 }).waitFor({ timeout: 15_000 })
    await page.getByRole('button', { name: '문헌 기준', pressed: true }).first().waitFor({ timeout: 15_000 })
    const bulk = page.getByRole('group', { name: '용적밀도 점수 기준' })
    await bulk.getByRole('button', { name: '관측 분포 기준', pressed: true }).waitFor({ timeout: 15_000 })
    await page.getByRole('table', { name: /CASH 토성 묶음별 관측 분포/ }).waitFor({ timeout: 15_000 })
    await bulk.getByRole('button', { name: '문헌 기준' }).click()
    await page.getByRole('table', { name: /밭작물 기준\(논 적용 주의\)/ }).waitFor({ timeout: 15_000 })
    await bulk.getByRole('button', { name: '관측 분포 기준' }).click()
    if (await page.getByRole('group', { name: '작목 체계' }).count()) throw new Error('paddy project rendered a manual land-use switch')
    const headerDataset = page.locator('.page-topbar').getByText('논 · 완전사례 799', { exact: true })
    await headerDataset.waitFor()
    if (await headerDataset.getAttribute('title') !== '논 · 제공 자료 · 완전사례 799') {
      throw new Error('paddy project header lost source context')
    }
    if (errors.length) throw new Error(`paddy browser errors: ${errors.join(' | ')}`)
  } finally {
    await context.close()
  }
}

async function verifyUploadErrorIsolation(browser) {
  const { context, page, errors } = await newPage(browser, { width: 390, height: 844 })
  try {
    await page.goto(`${baseUrl}/new`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: /파일 올리기/ }).click()
    const input = page.getByLabel('파일 선택')
    const unknownCsv = uploadCsv().replace(/\n밭,/g, '\n과수원,')
    await input.setInputFiles({ name: '미지파일.csv', mimeType: 'text/csv', buffer: Buffer.from(unknownCsv, 'utf8') })
    await page.getByRole('alert').filter({ hasText: '확인할 수 없는 값' }).waitFor({ timeout: 15_000 })
    if (await page.locator('.custom-indicators, .redundancy-review').count() || await page.getByRole('main').getByText('과수원', { exact: true }).count()) {
      throw new Error('unknown land-use detail was mislabeled as an indicator review')
    }

    await input.setInputFiles({ name: '큰파일.csv', mimeType: 'text/csv', buffer: Buffer.alloc(2 * 1024 * 1024 + 1) })
    await page.getByRole('alert').filter({ hasText: '2MB 이하' }).waitFor({ timeout: 15_000 })
    if (await page.locator('.custom-indicators, .redundancy-review').count() || await page.getByRole('main').getByText('과수원', { exact: true }).count()) {
      throw new Error('previous upload details leaked into the oversized-file error')
    }
    if (errors.length) throw new Error(`upload error isolation browser errors: ${errors.join(' | ')}`)
  } finally {
    await context.close()
  }
}

async function verifyBrowserXlsxUpload(browser) {
  const { context, page, errors } = await newPage(browser, { width: 1000, height: 760 })
  try {
    const xlsxBytes = xlsxBufferForCsv(uploadCsv())
    const expectedSourceSha256 = createHash('sha256').update(xlsxBytes).digest('hex')
    await page.goto(`${baseUrl}/new`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: /파일 올리기/ }).click()
    await page.getByLabel('파일 선택').setInputFiles({
      name: '브라우저엑셀.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: xlsxBytes,
    })
    await page.getByText('분석 가능한 파일입니다', { exact: true }).waitFor({ timeout: 15_000 })
    await page.getByText('완전사례 32 · 제외 0', { exact: true }).waitFor()
    await page.getByRole('checkbox', { name: /한 행이 한 개의 독립 포장시료/ }).check()
    await page.getByRole('button', { name: /저장하고 분석 시작/ }).click()
    await page.getByRole('heading', { name: '개요', level: 1 }).waitFor({ timeout: 15_000 })
    const storage = await page.evaluate(() => window.localStorage.getItem('soil.workspace.v2') ?? '')
    const workspace = JSON.parse(storage)
    if (!storage.includes('브라우저엑셀.xlsx')) throw new Error('xlsx upload was not persisted locally')
    if (storage.includes('브라우저검증민감농가')) throw new Error('xlsx ignored sensitive column value was persisted')
    if (workspace.localDatasets[0]?.sourceSha256 !== expectedSourceSha256) throw new Error('xlsx source SHA-256 did not cover original file bytes')
    const privateRequests = await page.evaluate(() => window.__privateResearchRequests?.length ?? 0)
    if (privateRequests !== 0) throw new Error(`xlsx upload triggered private API requests: ${privateRequests}`)
    if (errors.length) throw new Error(`browser xlsx upload errors: ${errors.join(' | ')}`)
  } finally {
    await context.close()
  }
}

async function verifyUploadCommitAtomicity(browser) {
  const quotaContext = await browser.newContext({ viewport: { width: 1000, height: 820 } })
  const quotaPage = await quotaContext.newPage()
  const quotaErrors = watchErrors(quotaPage)
  try {
    await configurePublicRuntime(quotaPage)
    await quotaPage.goto(`${baseUrl}/new`, { waitUntil: 'domcontentloaded' })
    await quotaPage.getByRole('heading', { name: '새 분석', level: 1 }).waitFor({ timeout: 15_000 })
    await quotaPage.getByRole('button', { name: /파일 올리기/ }).click()
    await quotaPage.getByLabel('파일 선택').setInputFiles({ name: 'atomic.csv', mimeType: 'text/csv', buffer: Buffer.from(uploadCsv(), 'utf8') })
    await quotaPage.getByText('완전사례 32 · 제외 0', { exact: true }).waitFor({ timeout: 15_000 })
    await quotaPage.getByLabel('데이터 이름').fill('atomic 자료')
    await quotaPage.getByLabel('프로젝트 이름').fill('atomic 프로젝트')
    await quotaPage.getByRole('checkbox', { name: /한 행이 한 개의 독립 포장시료/ }).check()
    const beforeQuotaFault = await quotaPage.evaluate(() => ({
      workspace: window.localStorage.getItem('soil.workspace.v2'),
      commit: window.localStorage.getItem('soil.workspace.v2.commit'),
      legacyAuthority: window.localStorage.getItem('soil.workspace.v2.authority'),
    }))
    await quotaPage.evaluate(() => {
      const originalSetItem = Storage.prototype.setItem
      Object.defineProperty(Storage.prototype, 'setItem', {
        configurable: true,
        value(key, value) {
          if (key === 'soil.workspace.v2') {
            const state = JSON.parse(String(value))
            if (state.localDatasets?.length && state.projects?.length) throw new DOMException('synthetic atomic quota fault', 'QuotaExceededError')
          }
          return originalSetItem.call(this, key, value)
        },
      })
    })
    await quotaPage.getByRole('button', { name: /저장하고 분석 시작/ }).click()
    await quotaPage.getByText('synthetic atomic quota fault', { exact: false }).waitFor({ timeout: 15_000 })
    const afterQuotaFault = await quotaPage.evaluate(() => ({
      workspace: window.localStorage.getItem('soil.workspace.v2'),
      commit: window.localStorage.getItem('soil.workspace.v2.commit'),
      legacyAuthority: window.localStorage.getItem('soil.workspace.v2.authority'),
    }))
    const afterFaultState = JSON.parse(afterQuotaFault.workspace ?? '{}')
    if (afterFaultState.localDatasets?.length || afterFaultState.projects?.length) {
      throw new Error(`upload was partially committed after quota fault: ${JSON.stringify(afterFaultState)}`)
    }
    if (JSON.stringify(afterQuotaFault) !== JSON.stringify(beforeQuotaFault)) {
      throw new Error(`workspace marker rollback failed after quota fault: ${JSON.stringify({ beforeQuotaFault, afterQuotaFault })}`)
    }
    if (quotaErrors.length) throw new Error(`atomic upload browser errors: ${quotaErrors.join(' | ')}`)
  } finally {
    await quotaContext.close()
  }

  const raceContext = await browser.newContext({ viewport: { width: 1000, height: 820 } })
  const racePage = await raceContext.newPage()
  const raceErrors = watchErrors(racePage)
  try {
    await configurePublicRuntime(racePage)
    await racePage.goto(`${baseUrl}/new`, { waitUntil: 'domcontentloaded' })
    await racePage.getByRole('heading', { name: '새 분석', level: 1 }).waitFor({ timeout: 15_000 })
    await racePage.getByRole('button', { name: /파일 올리기/ }).click()
    const fileInput = racePage.getByLabel('파일 선택')
    await fileInput.setInputFiles({ name: 'A.csv', mimeType: 'text/csv', buffer: Buffer.from(uploadCsv(), 'utf8') })
    await racePage.getByText('완전사례 32 · 제외 0', { exact: true }).waitFor({ timeout: 15_000 })
    await racePage.getByLabel('데이터 이름').fill('A 자료')
    await racePage.getByLabel('프로젝트 이름').fill('A 프로젝트')
    await racePage.getByRole('checkbox', { name: /한 행이 한 개의 독립 포장시료/ }).check()
    await racePage.evaluate(() => {
      const originalDigest = crypto.subtle.digest.bind(crypto.subtle)
      let held = false
      Object.defineProperty(crypto.subtle, 'digest', {
        configurable: true,
        value: async (...args) => {
          if (!held) {
            held = true
            window.__uploadDigestWaiting = true
            await new Promise((resolve) => { window.__releaseUploadDigest = resolve })
          }
          return originalDigest(...args)
        },
      })
    })
    await racePage.getByRole('button', { name: /저장하고 분석 시작/ }).click()
    await racePage.waitForFunction(() => window.__uploadDigestWaiting === true)
    for (const control of [
      fileInput,
      racePage.getByLabel('데이터 이름'),
      racePage.getByLabel('프로젝트 이름'),
      racePage.getByRole('checkbox', { name: /한 행이 한 개의 독립 포장시료/ }),
      racePage.getByRole('button', { name: '저장 중…' }),
    ]) {
      if (!await control.isDisabled()) throw new Error('upload control was not locked during commit')
    }

    await fileInput.evaluate((element) => { element.disabled = false })
    await fileInput.setInputFiles({ name: 'B.csv', mimeType: 'text/csv', buffer: Buffer.from(uploadCsv(), 'utf8') })
    await racePage.waitForFunction(() => [...document.querySelectorAll('label')]
      .find((label) => label.textContent?.includes('데이터 이름'))
      ?.querySelector('input')?.value === 'B')
    await racePage.evaluate(() => window.__releaseUploadDigest?.())
    await racePage.getByRole('button', { name: /저장하고 분석 시작/ }).waitFor({ timeout: 15_000 })
    const afterRace = await racePage.evaluate(() => JSON.parse(window.localStorage.getItem('soil.workspace.v2') ?? '{}'))
    if (afterRace.localDatasets?.length || afterRace.projects?.length) {
      throw new Error(`superseded upload committed stale A: ${JSON.stringify(afterRace)}`)
    }
    if (raceErrors.length) throw new Error(`upload generation browser errors: ${raceErrors.join(' | ')}`)
  } finally {
    await raceContext.close()
  }
}

/** 고대비 기본(켜고 끄기 없음): 라이트·다크 모두 글자 7:1(AAA)·테두리 3:1 이상, Axe 위반 0, 고대비 단추 없음. */
async function verifyContrastDefault(browser) {
  const audit = readFileSync(new URL('./fixtures/contrast-audit.js', import.meta.url), 'utf8')
  for (const theme of ['light', 'dark']) {
    const { context, page, errors } = await newPage(browser, { width: 1440, height: 900 }, theme)
    try {
      for (const [path, heading] of [['/projects/observed-upland/scoring', '3 점수화'], ['/methods', '계산 방법'], ['/guide', '토양 측정 자료로 토양건강성 평가체계를 만들고 비교합니다']]) {
        await page.goto(`${baseUrl}${path}`, { waitUntil: 'domcontentloaded' })
        await page.getByRole('heading', { name: heading, level: 1 }).waitFor({ timeout: 15_000 })
        // 계산 방법 문서는 방법 레지스트리를 받아 절을 그린 뒤에 잰다
        if (path === '/methods') await page.getByRole('heading', { name: '5단계 검토 기준' }).waitFor({ timeout: 15_000 })
        await page.evaluate(() => document.fonts.ready)
        if (await page.getByRole('button', { name: '고대비' }).count()) throw new Error(`${theme} ${path}: contrast toggle must not exist (high contrast is the default)`)
        const result = await page.evaluate(audit)
        if (result.failAAA || result.linesUnder3) throw new Error(`${theme} ${path}: contrast ${JSON.stringify(result)}`)
        await assertAxe(page, `${theme} contrast ${path}`)
      }
      if (errors.length) throw new Error(`${theme} contrast browser errors: ${errors.join(' | ')}`)
    } finally {
      await context.close()
    }
  }
}

async function verifyFlowEdgePacket(browser) {
  // 노드 흐름 연결선: 점이 0→6 노드를 차례로 들르고, 움직임 줄이기면 점이 없다
  const { context, page, errors } = await newPage(browser, { width: 1440, height: 900 })
  try {
    await page.goto(`${baseUrl}/projects/observed-upland/flow`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: '노드 흐름', level: 1 }).waitFor({ timeout: 15_000 })
    await page.locator('.flow-edge').nth(5).waitFor({ state: 'attached', timeout: 15_000 })
    const run = await page.evaluate(async () => {
      const nodes = [...document.querySelectorAll('[data-flow-node]')]
      const dot = document.querySelector('.flow-edge__dot')
      const order = []
      const points = new Set()
      const started = performance.now()
      // 한 바퀴 약 6초 — 중간에서 재기 시작해도 0→6까지 한 번 온전히 보이도록 12초까지
      while (performance.now() - started < 12_000 && !order.join('').includes('0123456')) {
        nodes.forEach((node, index) => { if (node.hasAttribute('data-flow-lit') && order[order.length - 1] !== index) order.push(index) })
        if (dot && getComputedStyle(dot).opacity === '1') points.add(`${Math.round(Number(dot.getAttribute('cx')))}:${Math.round(Number(dot.getAttribute('cy')))}`)
        await new Promise((resolve) => setTimeout(resolve, 40))
      }
      return { dot: Boolean(dot), order, points: points.size }
    })
    if (!run.dot || !run.order.join('').includes('0123456') || run.points < 20) throw new Error(`flow packet: ${JSON.stringify(run)}`)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: '노드 흐름', level: 1 }).waitFor({ timeout: 15_000 })
    await page.locator('.flow-edge').nth(5).waitFor({ state: 'attached', timeout: 15_000 })
    const reduced = await page.evaluate(() => document.querySelectorAll('.flow-edge__dot').length)
    if (reduced !== 0) throw new Error(`flow packet drawn with reduced motion: ${reduced}`)
    if (errors.length) throw new Error(`flow packet browser errors: ${errors.join(' | ')}`)
    return run
  } finally {
    await context.close()
  }
}

async function verifyColorContrast(browser) {
  for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: theme })
    const page = await context.newPage()
    const errors = watchErrors(page)
    try {
      if (theme === 'dark') await page.addInitScript(() => window.localStorage.setItem('soil.theme', 'dark'))
      await configurePublicRuntime(page)
      await startProvided(page, '밭')

      await page.goto(`${baseUrl}/home`, { waitUntil: 'domcontentloaded' })
      await page.getByRole('heading', { name: '프로젝트', level: 1 }).waitFor({ timeout: 15_000 })
      await assertAxe(page, `${theme} populated project library`)
      await assertMobileTouchTargets(page, `${theme} populated project library`)

      // 같은 제공 자료를 다시 고를 때 뜨는 확인 창
      await page.goto(`${baseUrl}/new`, { waitUntil: 'domcontentloaded' })
      await page.getByRole('button', { name: '전국 유기농 밭 연구자료로 시작' }).click()
      await page.getByRole('dialog', { name: '이 자료로 만든 프로젝트가 있습니다' }).waitFor({ timeout: 15_000 })
      await assertAxe(page, `${theme} existing project dialog`)
      await assertMobileTouchTargets(page, `${theme} existing project dialog`)
      await page.keyboard.press('Escape')
      await page.getByRole('dialog').waitFor({ state: 'detached', timeout: 15_000 })

      await page.goto(`${baseUrl}/new`, { waitUntil: 'domcontentloaded' })
      await page.getByRole('button', { name: /파일 올리기/ }).click()
      // ADR 0006 업로드 검토 상태: 부분 지표 + 공극률 중복 쌍 + 사전 밖 숫자 열을 추가한 화면.
      const reviewCsv = ['토지이용,용적밀도,공극률,유기물,pH,지렁이수', ...Array.from({ length: 40 }, (_, row) => {
        const bd = 1 + variedValue(row, 0) / 200
        return ['밭', bd.toFixed(4), ((1 - bd / 2.65) * 100).toFixed(4), variedValue(row, 5), (4 + (variedValue(row, 7) % 5)).toFixed(3), variedValue(row, 11)].join(',')
      })].join('\n')
      await page.getByLabel('파일 선택').setInputFiles({ name: '부분지표.csv', mimeType: 'text/csv', buffer: Buffer.from(reviewCsv, 'utf8') })
      await page.locator('.redundancy-review').getByText('공극률 빼기').waitFor({ timeout: 15_000 })
      await page.getByRole('checkbox', { name: '지렁이수' }).check()
      await page.getByLabel('지렁이수 방향').waitFor({ timeout: 15_000 })
      if (!(await page.getByRole('checkbox', { name: '공극률 빼기' }).isChecked())) throw new Error('porosity was not suggested for exclusion')
      await page.getByText('분석에 쓸 지표 4개', { exact: false }).waitFor({ timeout: 15_000 })
      await assertAxe(page, `${theme} upload indicator review state`)
      await assertMobileTouchTargets(page, `${theme} upload indicator review state`)
      await assertNoHorizontalOverflow(page, `${theme} upload indicator review state`)

      await page.goto(`${baseUrl}/projects/observed-upland`, { waitUntil: 'domcontentloaded' })
      await page.getByRole('heading', { name: '개요', level: 1 }).waitFor({ timeout: 15_000 })
      await assertAxe(page, `${theme} project entry page`)
      await assertMobileTouchTargets(page, `${theme} project entry page`)
      if (errors.length) throw new Error(`${theme} Axe state browser errors: ${errors.join(' | ')}`)
    } finally {
      await context.close()
    }
  }
}

async function verifyBlockedStorageTheme(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' })
  const page = await context.newPage()
  const errors = watchErrors(page)
  try {
    await page.addInitScript(() => {
      Object.defineProperty(Storage.prototype, 'getItem', {
        configurable: true,
        value: () => { throw new DOMException('blocked', 'SecurityError') },
      })
      Object.defineProperty(Storage.prototype, 'setItem', {
        configurable: true,
        value: () => { throw new DOMException('blocked', 'SecurityError') },
      })
      Object.defineProperty(Storage.prototype, 'removeItem', {
        configurable: true,
        value: () => { throw new DOMException('blocked', 'SecurityError') },
      })
    })
    await configurePublicRuntime(page)
    await page.goto(`${baseUrl}/projects/observed-upland`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: '개요', level: 1 }).waitFor({ timeout: 15_000 })
    const lightToggles = page.getByRole('button', { name: '라이트 모드로 전환' })
    if (await lightToggles.count() < 1 || !await page.evaluate(() => document.documentElement.classList.contains('dark'))) {
      throw new Error('blocked-storage page did not honor the OS dark preference')
    }
    await lightToggles.first().click()
    await page.waitForFunction(() => !document.documentElement.classList.contains('dark') && [...document.querySelectorAll('button')].filter((button) => button.getAttribute('aria-label')?.includes('모드로 전환')).every((button) => button.getAttribute('aria-label') === '다크 모드로 전환'))
    await page.getByRole('button', { name: '다크 모드로 전환' }).last().click()
    await page.waitForFunction(() => document.documentElement.classList.contains('dark') && [...document.querySelectorAll('button')].filter((button) => button.getAttribute('aria-label')?.includes('모드로 전환')).every((button) => button.getAttribute('aria-label') === '라이트 모드로 전환'))
    if (errors.length) throw new Error(`blocked-storage theme browser errors: ${errors.join(' | ')}`)
  } finally {
    await context.close()
  }
}

async function verifyDarkTokens(browser) {
  const { context, page, errors } = await newPage(browser, { width: 1440, height: 900 }, 'dark')
  try {
    await page.goto(`${baseUrl}/projects/observed-upland`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: '개요', level: 1 }).waitFor({ timeout: 15_000 })
    // 테마가 붙으며 도는 색 전이(150ms)가 끝난 값을 읽는다
    await page.evaluate(() => Promise.all(document.getAnimations().filter((animation) => animation instanceof CSSTransition).map((animation) => animation.finished.catch(() => undefined))))
    const colors = await page.evaluate(() => ({
      dark: document.documentElement.classList.contains('dark'),
      shell: getComputedStyle(document.querySelector('.project-shell')).backgroundColor,
      main: getComputedStyle(document.querySelector('.app-main')).backgroundColor,
      surface: getComputedStyle(document.documentElement).getPropertyValue('--surface').trim(),
      sidebar: getComputedStyle(document.querySelector('.app-sidebar--desktop .app-sidebar__panel')).backgroundColor,
      heading: getComputedStyle(document.querySelector('.app-main h1')).color,
      active: getComputedStyle(document.querySelector('.stage-bar__step[aria-current="page"]')).color,
    }))
    // 고대비 기본 다크 토큰(2026-10-03): background 0 · sidebar 0.1 · foreground 1
    if (!colors.dark) throw new Error('dark class missing')
    // 계산값이 lab()/oklch() 어느 형식이든(color-mix를 거치면 lab로 나온다) 캔버스에 칠해 sRGB 화소로 견준다.
    const toPixels = (values) => page.evaluate((input) => {
      const canvas = document.createElement('canvas')
      canvas.width = 1
      canvas.height = 1
      const context = canvas.getContext('2d', { willReadFrequently: true })
      return Object.fromEntries(Object.entries(input).map(([key, value]) => {
        context.clearRect(0, 0, 1, 1)
        context.fillStyle = value
        context.fillRect(0, 0, 1, 1)
        return [key, Array.from(context.getImageData(0, 0, 1, 1).data).join(',')]
      }))
    }, values)
    const expected = await toPixels({ main: 'oklch(0 0 0)', sidebar: 'oklch(0.1 0 0)', heading: 'oklch(1 0 0)', active: 'oklch(1 0 0)' })
    Object.assign(colors, await toPixels({ main: colors.main, sidebar: colors.sidebar, heading: colors.heading, active: colors.active }))
    for (const [key, value] of Object.entries(expected)) {
      if (colors[key] !== value) throw new Error(`dark ${key} ${colors[key]} (expected ${value})`)
    }
    await page.screenshot({ path: '/tmp/soil-dataset-workspace-dark-1440x900.png', fullPage: false })
    if (errors.length) throw new Error(`dark browser errors: ${errors.join(' | ')}`)
  } finally {
    await context.close()
  }
}

try {
  await waitForServer()
  await verifyPreviewProvenance()
  const executablePath = process.env.CHROMIUM_PATH || [
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
  ].find((candidate) => existsSync(candidate))
  const browser = await chromium.launch({ ...(executablePath ? { executablePath } : {}), args: ['--no-sandbox'] })
  console.log('BROWSER_RUNTIME', JSON.stringify({ executablePath: executablePath ?? chromium.executablePath(), version: browser.version() }))
  try {
    await verifyWorkspaceRoutes(browser, { width: 1280, height: 900 }, 'desktop routes')
    await verifyWorkspaceRoutes(browser, { width: 390, height: 844 }, 'mobile routes')
    await verifyWorkspaceRoutes(browser, { width: 390, height: 844 }, 'dark mobile routes', 'dark')
    await verifyGuideLanding(browser)
    await verifyDesktopSidebar(browser)
    await verifyStageBarNarrow(browser)
    await verifyResponsiveDrawers(browser)
    await verifyDrawerResizeCleanup(browser)
    await verifySharedLoadNavigation(browser)
    await verifyProjectScopeIsolation(browser)
    await verifyMobileProjectCard(browser)
    await verifyUploadErrorIsolation(browser)
    await verifyLocalUploadJourney(browser)
    await verifyBrowserXlsxUpload(browser)
    await verifyUploadCommitAtomicity(browser)
    await verifyPaddyReadOnly(browser)
    await verifyFlowEdgePacket(browser)
    await verifyColorContrast(browser)
    await verifyContrastDefault(browser)
    await verifyBlockedStorageTheme(browser)
    await verifyDarkTokens(browser)
  } finally {
    await browser.close()
  }
  if (preview && preview.exitCode !== null) throw new Error(`Vite preview exited during smoke (${preview.exitCode}): ${previewLog}`)
  console.log(JSON.stringify({
    workspaceRoutes: workspaceRoutes.map(([path]) => path),
    projectRoutes: projectRoutes.map(([path]) => path),
    orfaType: { body: 17, pageTitle: 'sr-only', sidebarLabel: '14/600', branchItem: 15, menuRow: 16, geist: false },
    desktopSidebar: { expanded: 264, icon: 48, header: 64, groups: ['시작하기', '참고'], subGuide: '1px', breadcrumb: 3, homeLink: true, stageBar: { steps: 9, underTopbar: true, fits1440: true } },
    stageBarNarrow: { widths: [1101, 390], scrollsToActive: true, edgeFade: true },
    contrastDefault: { themes: ['light', 'dark'], textAAA: true, borders3to1: true, routes: 3, toggle: false },
    responsiveDrawers: [1000, 390],
    drawerResizeCleanup: [1101, 1101],
    sharedLoadNavigation: true,
    guideLanding: { firstVisitHomeLinks: 0, startAboveFold: [1440, 390], previewShots: 5, bigFirst: '노드 흐름', tryFlowOpens: 'flow', fitsOneScreen: [1440], lightbox: true },
    ariaIdReferences: { allIdRefAttributes: true, htmlForAndHeaders: true },
    projectScopeIsolation: { first: '1/21', second: '21/21', spaRoundTrip: true },
    mobileProjectCta: { widthAtLeast: 200, height: '44-60', textLines: 1 },
    uploadErrorIsolation: { unknownDetailsHidden: true, nextFileStateReset: true },
    uploadCommitAtomicity: { quotaFaultLeavesDatasetProject: '0/0', controlsLocked: true, supersededSelectionCommitCount: 0 },
    localCsvUpload: { rows: 32, indicators: 21, independentClusters: 32, postPreprocessingConstantExcluded: true, stagesVerified: 9, rawByteHashVerified: true, ignoredSensitiveColumnPersisted: false, matrixRequestBodySentinelCount: 0, reloadPersisted: true, legacyV1Purged: true, incompatibleLegacyDatasetQuarantined: true, legacyRewriteScrubbed: true, legacyV2LossPlusRewriteBlocked: true, crossTabExplicitEmptyApplied: true, revisionZeroMalformedRawPreserved: true, validRevisionZeroEmptyWinsTie: true, explicitEmptyHighWaterBlocksStalePeerAfterReload: true, multiPeerLatestRevisionWinsBothLockOrders: true, recoveryFullStatePreserved: true, transientUnboundRecoveryWritesRejected: true, syntheticUnboundMutationBlocked: true, cachedLegacyDeletionAdopted: true, freshLegacyDeletionAdopted: true, cappedLegacyDeletionAdopted: true, cachedPredecessorAdditionBytesPreserved: true, freshPredecessorAdditionBytesPreserved: true, pendingPreviousDeletionAdopted: true, exactProjectPreferenceCleanup: true, substringPreferencePreserved: true, customLegacyIdDeletionPreservedUnrelatedProject: true, sameTabTamperRejected: true, forcedCrossTabCreateDeleteInterleaving: true, crossTabDeleteVerified: true, tamperRejected: true, deleteVerified: true },
    localXlsxUpload: { browserOnly: true, rows: 32, indicators: 21, rawByteHashVerified: true, ignoredSensitiveColumnPersisted: false },
    landUseReadOnly: true,
    privateResearchRequestsInPublicMode: 0,
    horizontalOverflow: false,
    pcaScrollableRegions: { count: 3, mobileThemes: ['light', 'dark'], overflow: true, focusable: true },
    axe: { routePasses: 48, routeThemes: ['light-desktop', 'light-mobile', 'dark-mobile'], stateThemes: ['light', 'dark'], statePasses: 6, violations: 0 },
    blockedStorageTheme: { osDefault: 'dark', darkToLightToDark: true, blockedOperations: ['getItem', 'setItem', 'removeItem'], synchronizedLabels: true },
    darkTokens: true,
    flowEdgePacket: { nodeOrder: '0-6', reducedMotionDot: 0 },
  }))
} finally {
  await stopPreview()
}
