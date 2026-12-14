import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultSettings, WorkingFrameworkProvider, WorkingFrameworkNotices, useWorkingFramework } from '../context/WorkingFrameworkContext'
import { CURVE_FAMILIES, selectScoringCurve, selectOptimumArms, type PerIndicatorFit } from '../observed/curve-fitting'
import { isVersionedShiSettings, loadFrameworks, persistFrameworks, type SavedFramework } from '../observed/shi-frameworks'
import { frameworkBinding } from '../observed/framework-storage-validation'
import { persistWorkingEnvelope } from '../observed/working-framework-storage'
import { computeShi, type ShiFields } from '../observed/shi-recompute'

const scope = 'storage-regression'
const workingKey = `soil.working.${scope}.v3`
const namedKey = `shi.frameworks.${scope}.v2`
const h = vi.hoisted(() => ({ data: null as ShiFields | null, ctx: null as ReturnType<typeof useWorkingFramework> | null }))
vi.mock('../workspace/ProjectDatasetContext', () => {
  const loader = async () => h.data
  return { useProjectDataset: () => ({ loadShiFields: loader }) }
})
vi.mock('../context/SoilSystemContext', () => ({ useSoilSystem: () => ({ storageScope: 'storage-regression' }) }))

function fixture(): ShiFields {
  const spec = { lower: 0, upper: 100, optLow: 35, optHigh: 65 }
  return {
    fields: 100, regionsCount: 1,
    indicators: ['first', 'second'].map((key) => ({ key, displayName: key, domain: 'chemical', direction: 'optimum', defaultBasis: 'cohort', cohortSpec: { ...spec }, literatureSpec: null, literatureNote: null, evidence: [], cohortMin: 0, cohortMax: 99, cohortP5: 5, cohortP95: 95 })),
    weightingSchemes: { equal: [1, 1] }, gradeCutsDefault: [20, 40, 60, 80], regions: Array(100).fill('Synthetic'),
    rawValues: Array.from({ length: 100 }, (_, i) => [i, 99 - i]), referenceMean: 0, methodNote: 'Synthetic regression fixture',
    sourceSha256: 'a'.repeat(64), contentSha256: 'c'.repeat(64), referenceVersion: 'fixture-v1',
  }
}
function ctx() { return h.ctx! }
function View() {
  h.ctx = useWorkingFramework()
  return <><WorkingFrameworkNotices /><button onClick={ctx().saveFramework}>save</button>{ctx().frameworks.map((fw) => <div key={fw.id}><span>{fw.name}</span><button onClick={() => ctx().renameFramework(fw.id, 'renamed')}>rename</button><button onClick={() => ctx().deleteFramework(fw.id)}>delete</button></div>)}</>
}
async function mount() {
  const view = render(<WorkingFrameworkProvider><View /></WorkingFrameworkProvider>)
  await waitFor(() => expect(ctx().settings).not.toBeNull())
  return view
}
function edit() { act(() => ctx().setSettings((s) => s ? { ...s, curve: 'cnd', specs: s.specs.map((v) => ({ ...v, optLow: 36 })) } : s)) }
function realFit(): PerIndicatorFit {
  const values = fixture().rawValues.map((row) => row[0])
  const selected = selectScoringCurve(values)
  const arms = selectOptimumArms(values, 35, 65)
  const handle = (v: typeof selected | null) => v?.best ? { key: v.best.key, params: v.best.params, stats: v.stats } : null
  return { ...handle(selected)!, arms: { below: handle(arms.below), above: handle(arms.above) } }
}
function saved(fit: PerIndicatorFit = realFit()): SavedFramework {
  return { schemaVersion: 'shi-framework-v2', calculationVersion: 'selected-set-weighting-v2', sourceSha256: fixture().sourceSha256, id: 'valid', name: 'valid', settings: { ...defaultSettings(fixture()), curve: 'aicc', aiccFits: [fit, null] }, appliedMds: null }
}

beforeEach(() => { localStorage.clear(); h.data = fixture(); h.ctx = null })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('저장본 이름·중복·호환성 관리', () => {
  it('삭제 후 새 기본 이름은 기존 이름과 중복되지 않고 같은 설정은 다시 저장하지 않는다', async () => {
    await mount()
    act(() => ctx().saveFramework())
    expect(ctx().saveFramework()).toBeDefined()
    expect(ctx().frameworks).toHaveLength(1)
    act(() => ctx().setSettings((s) => s ? { ...s, weighting: 'entropy' } : s))
    act(() => ctx().saveFramework())
    act(() => ctx().renameFramework(ctx().frameworks[1].id, '평가체계 3'))
    act(() => ctx().setSettings((s) => s ? { ...s, weighting: 'critic' } : s))
    act(() => ctx().saveFramework())
    expect(new Set(ctx().frameworks.map((f) => f.name)).size).toBe(3)
  })
  it('첫 저장본을 삭제한 뒤 다음 기본 이름은 기존 최대 번호보다 하나 크다', async () => {
    await mount()
    for (const weighting of ['equal', 'entropy', 'critic'] as const) {
      act(() => ctx().setSettings((s) => s ? { ...s, weighting } : s))
      act(() => ctx().saveFramework())
    }
    expect(ctx().frameworks.map((f) => f.name)).toEqual(['평가체계 1', '평가체계 2', '평가체계 3'])
    act(() => ctx().deleteFramework(ctx().frameworks[0].id))
    act(() => ctx().setSettings((s) => s ? { ...s, weighting: 'domain_balanced' } : s))
    act(() => ctx().saveFramework())
    expect(ctx().frameworks.map((f) => f.name)).toEqual(['평가체계 2', '평가체계 3', '평가체계 4'])
  })
  it('불러온 뒤 직전 작업 설정과 선발 기록을 되돌린다', async () => {
    await mount()
    act(() => ctx().saveFramework())
    const stored = ctx().frameworks[0]
    act(() => ctx().setSettings((s) => s ? { ...s, weighting: 'entropy' } : s))
    const before = ctx().settings
    act(() => ctx().loadFramework(stored))
    expect(ctx().settings!.weighting).toBe('equal')
    act(() => ctx().undoFrameworkLoad())
    expect(ctx().settings).toEqual(before)
  })
  it('기준 개정으로 분리된 저장본을 JSON으로 읽고 개별 삭제한다', async () => {
    const old = { ...saved(), name: '기존 연구안', binding: frameworkBinding(fixture()) }
    old.binding.referenceVersion = 'fixture-v0'
    localStorage.setItem(namedKey, JSON.stringify([old]))
    await mount()
    expect(ctx().incompatibleFrameworks).toHaveLength(1)
    expect(ctx().incompatibleFrameworks[0].name).toBe('기존 연구안')
    expect(JSON.parse(ctx().incompatibleFrameworks[0].json)).toEqual(old)
    act(() => ctx().deleteIncompatibleFramework(ctx().incompatibleFrameworks[0].index))
    expect(JSON.parse(localStorage.getItem(namedKey)!)).toEqual([])
  })
})

describe('다른 탭과 작업 공유', () => {
  it('다른 탭이 바꾼 작업 설정을 받아 화면에 반영하고, 그 값을 덮어쓰지 않는다', async () => {
    await mount()
    const other = { ...ctx().settings!, weighting: 'entropy' as const, integration: 'area' as const }
    const raw = JSON.stringify({ ...JSON.parse(localStorage.getItem(workingKey)!), settings: other })
    localStorage.setItem(workingKey, raw)
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: workingKey, newValue: raw, storageArea: localStorage })) })
    await waitFor(() => expect(ctx().settings!.weighting).toBe('entropy'))
    expect(ctx().settings!.integration).toBe('area')
    expect(screen.getByRole('status')).toHaveTextContent('다른 탭에서 바꾼 설정')
    // 이 탭에서 다음에 바꾸면 다른 탭 값 위에 쌓인다(옛 값으로 되돌리지 않음)
    act(() => ctx().setSettings((s) => s ? { ...s, curve: 'cnd' } : s))
    await waitFor(() => expect(JSON.parse(localStorage.getItem(workingKey)!).settings.curve).toBe('cnd'))
    const stored = JSON.parse(localStorage.getItem(workingKey)!).settings
    expect(stored.weighting).toBe('entropy')
    expect(stored.integration).toBe('area')
  })
  it('다른 탭이 저장한 평가체계 목록을 받아 온다', async () => {
    await mount()
    act(() => ctx().saveFramework())
    await waitFor(() => expect(ctx().frameworks).toHaveLength(1))
    const [only] = loadFrameworks(namedKey)
    // 다른 탭이 이름을 바꿔 저장했다
    persistFrameworks([{ ...only, name: '다른 탭 이름' }], namedKey)
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: namedKey, newValue: localStorage.getItem(namedKey), storageArea: localStorage })) })
    await waitFor(() => expect(ctx().frameworks.map((fw) => fw.name)).toEqual(['다른 탭 이름']))
    // 다른 탭이 지웠다
    persistFrameworks([], namedKey)
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: namedKey, newValue: '[]', storageArea: localStorage })) })
    await waitFor(() => expect(ctx().frameworks).toHaveLength(0))
  })
  it('읽을 수 없는 다른 탭 값은 무시한다', async () => {
    await mount()
    const before = ctx().settings
    localStorage.setItem(workingKey, '{"broken":')
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: workingKey, newValue: '{"broken":', storageArea: localStorage })) })
    expect(ctx().settings).toBe(before)
  })
})

describe('SCI-03 working source binding', () => {
  it('preserves real same-source edits and fitted optimum arms across save/reload', async () => {
    const view = await mount()
    const settings = saved().settings
    act(() => ctx().setSettings(settings))
    const indices = ctx().result!.indices
    view.unmount()
    await mount()
    expect(ctx().settings).toEqual(settings)
    expect(ctx().result!.indices).toEqual(indices)
  })
  it.each(['sourceSha256', 'contentSha256', 'referenceVersion', 'indicator order'] as const)('resets mismatched %s without MDS and reports it', async (field) => {
    const view = await mount(); edit()
    const old = localStorage.getItem(workingKey)!
    view.unmount()
    h.data = fixture()
    if (field === 'indicator order') h.data.indicators.reverse()
    else h.data[field] = field === 'referenceVersion' ? 'fixture-v2' : 'b'.repeat(64)
    await mount()
    expect(ctx().settings!.curve).toBe('linear')
    expect(ctx().settings!.specs[0].optLow).toBe(35)
    expect(screen.getByRole('status')).toHaveTextContent(/자료|기준|지표/)
    // Rejected work is retained at its existing key, never silently deleted.
    expect(localStorage.getItem(workingKey)).toContain(JSON.parse(old).settings.curve)
  })
  it('never evaluates stale settings during same-provider source/order reload', async () => {
    await mount(); edit()
    h.data = { ...fixture(), referenceVersion: 'fixture-v2' }
    act(() => ctx().reload())
    await waitFor(() => expect(ctx().data?.referenceVersion).toBe('fixture-v2'))
    await waitFor(() => expect(ctx().settings?.curve).toBe('linear'))
    expect(ctx().result!.indices).toEqual(computeShi(h.data!, defaultSettings(h.data!)).indices)
  })
  it('isolates and retains legacy unbound work rather than guessing its reference', async () => {
    const legacy = JSON.stringify({ schemaVersion: 'working-framework-v2', calculationVersion: 'selected-set-weighting-v2', settings: { ...defaultSettings(fixture()), curve: 'cnd' }, appliedMds: null })
    localStorage.setItem(workingKey, legacy)
    await mount()
    expect(ctx().settings!.curve).toBe('linear')
    expect(screen.getByRole('status')).toHaveTextContent(/이전|자료|기준/)
    expect(localStorage.getItem(workingKey)).toContain('cnd')
  })
})

describe('working recovery edge cases', () => {
  it('retains malformed working JSON exactly across a second source change', async () => {
    const malformed = '{"settings": broken'
    localStorage.setItem(workingKey, malformed)
    const view = await mount()
    await waitFor(() => expect(JSON.parse(localStorage.getItem(workingKey)!).quarantined).toContain(malformed))
    view.unmount(); h.data = { ...fixture(), sourceSha256: 'b'.repeat(64) }; await mount()
    await waitFor(() => expect(JSON.parse(localStorage.getItem(workingKey)!).quarantined).toContain(malformed))
  })
  it('preserves an intentionally deselected working set, but never an empty array', async () => {
    const view = await mount()
    act(() => ctx().setSettings((s) => s ? { ...s, included: [false, false] } : s))
    view.unmount(); await mount()
    expect(ctx().settings!.included).toEqual([false, false])
    expect(ctx().result).toBeNull()
    expect(isVersionedShiSettings({ ...ctx().settings, included: [] }, true)).toBe(false)
  })
})

describe('SR-04 transient grade-cut edits', () => {
  // 등급 구간 입력은 타이핑 중 순서가 어긋나거나 0이 될 수 있다. 계산은 sanitizeCuts로 정돈한 구간을
  // 쓰므로 저장본도 같은 구간을 담고, 그 사이 '자동 저장 실패' 알림이 뜨지 않아야 한다.
  it.each([
    ['out-of-order', [70, 40, 60, 80], [70, 71, 72, 80]],
    ['zero', [0, 40, 60, 80], [1, 40, 60, 80]],
  ] as const)('persists the effective cuts for %s input without a write-failed alert', async (_kind, raw, effective) => {
    const view = await mount()
    act(() => ctx().setSettings((s) => s ? { ...s, gradeCuts: [...raw] } : s))
    expect(ctx().result!.gradeCuts).toEqual(effective)
    expect(screen.queryByText(/자동 저장에 실패/)).toBeNull()
    expect(JSON.parse(localStorage.getItem(workingKey)!).settings.gradeCuts).toEqual(effective)
    fireEvent.click(screen.getByText('save'))
    expect(loadFrameworks(namedKey)[0].settings.gradeCuts).toEqual(effective)
    view.unmount(); await mount()
    expect(ctx().settings!.gradeCuts).toEqual(effective)
    expect(ctx().result!.gradeCuts).toEqual(effective)
  })
})

describe('SR-01 rejected named-framework notices', () => {
  it.each(['valid', 'mixed', 'bad', 'invalid-json', 'non-array', 'empty-document'] as const)('distinguishes %s storage from an empty successful list without changing raw bytes', async (kind) => {
    const good = { ...saved(), binding: frameworkBinding(fixture()) }
    const bad = { ...good, id: 'rejected', settings: { ...good.settings, aiccFits: [{ key: 'cnd' }, null] } }
    const raw = kind === 'empty-document' ? '' : kind === 'invalid-json' ? '{broken' : JSON.stringify(kind === 'non-array' ? { invalid: true } : kind === 'valid' ? [good] : kind === 'mixed' ? [good, bad] : [bad])
    localStorage.setItem(namedKey, raw)
    await mount()
    expect(ctx().frameworks).toHaveLength(kind === 'valid' || kind === 'mixed' ? 1 : 0)
    expect(localStorage.getItem(namedKey)).toBe(raw)
    if (kind === 'valid') expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    else expect(screen.getByRole('alert', { name: '저장 평가체계 읽기 안내' })).toHaveTextContent(/저장|보존/)
  })
  it('retains rejected neighbors and their notice through save, rename, delete and reload', async () => {
    const good = { ...saved(), binding: frameworkBinding(fixture()) }
    const bad = { ...good, id: 'rejected', settings: { ...good.settings, aiccFits: [{ key: 'cnd' }, null] } }
    localStorage.setItem(namedKey, JSON.stringify([good, bad]))
    const view = await mount()
    act(() => ctx().saveFramework())
    act(() => ctx().renameFramework('valid', 'renamed'))
    for (const framework of [...ctx().frameworks]) act(() => ctx().deleteFramework(framework.id))
    expect(JSON.parse(localStorage.getItem(namedKey)!)).toEqual([bad])
    expect(screen.getByRole('alert', { name: '저장 평가체계 읽기 안내' })).toBeInTheDocument()
    view.unmount(); await mount()
    expect(ctx().frameworks).toHaveLength(0)
    expect(screen.getByRole('alert', { name: '저장 평가체계 읽기 안내' })).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem(namedKey)!)).toEqual([bad])
  })
  it('reports an initialization read exception and clears it after a verified successful retrying save', async () => {
    const original = Storage.prototype.getItem
    const denied = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key) {
      if (key === namedKey) throw new DOMException('Denied', 'SecurityError')
      return original.call(this, key)
    })
    await mount()
    expect(screen.getByRole('alert', { name: '저장 평가체계 읽기 안내' })).toBeInTheDocument()
    denied.mockRestore()
    act(() => ctx().saveFramework())
    expect(ctx().frameworks).toHaveLength(1)
    expect(screen.queryByRole('alert', { name: '저장 평가체계 읽기 안내' })).not.toBeInTheDocument()
  })
})

describe('SCI-04 recursive storage decoding', () => {
  it('keeps an actual selected fit and its nullable arms intact', () => {
    const good = saved()
    expect(isVersionedShiSettings(good.settings)).toBe(true)
    persistFrameworks([good], namedKey)
    expect(loadFrameworks(namedKey)).toEqual([good])
  })
  it.each(CURVE_FAMILIES)('accepts correct params and rejects empty params for $key', (family) => {
    const stats = realFit().stats
    const fit = { key: family.key, params: family.init(stats), stats }
    expect(isVersionedShiSettings(saved(fit).settings)).toBe(true)
    expect(isVersionedShiSettings(saved({ ...fit, params: [] }).settings)).toBe(false)
  })
  it('accepts the production arms-only sentinel but not empty or nested sentinels', () => {
    const fit = realFit()
    expect(isVersionedShiSettings(saved({ ...fit, key: 'none', params: [] }).settings)).toBe(true)
    expect(isVersionedShiSettings(saved({ ...fit, key: 'none', params: [], arms: { below: null, above: null } }).settings)).toBe(false)
    expect(isVersionedShiSettings(saved({ ...fit, arms: { below: { ...fit, key: 'none', params: [] }, above: null } }).settings)).toBe(false)
  })
  it('fails closed on cycles and malformed top-level arrays', () => {
    const fit = realFit(); fit.arms = { below: fit, above: null }
    expect(isVersionedShiSettings(saved(fit).settings)).toBe(false)
    for (const aiccFits of [[], [null], {}, [null, undefined]]) {
      expect(isVersionedShiSettings({ ...saved().settings, aiccFits })).toBe(false)
    }
  })
  const damages: [string, (fit: Record<string, unknown>) => void][] = [
    ['missing params', (f) => { delete f.params }], ['empty params', (f) => { f.params = [] }],
    ['wrong param length', (f) => { f.params = [1, 2, 3, 4] }], ['nonfinite params', (f) => { f.params = [Infinity, 0] }],
    ['unknown family', (f) => { f.key = 'unknown' }], ['missing stats', (f) => { delete f.stats }],
    ['empty stats', (f) => { f.stats = {} }], ['nonfinite stats', (f) => { f.stats = { ...(f.stats as object), mean: NaN } }],
    ['fractional n', (f) => { f.stats = { ...(f.stats as object), n: 0.5 } }], ['negative std', (f) => { f.stats = { ...(f.stats as object), std: -1 } }],
    ['empty arms', (f) => { f.arms = {} }], ['missing arm params', (f) => { f.arms = { below: { key: 'cnd' }, above: null } }],
    ['nested malformed arm', (f) => { f.arms = { below: { ...realFit(), arms: { below: { key: 'cnd' }, above: null } }, above: null } }],
  ]
  it.each(damages)('rejects %s and retains valid neighboring records', (_name, damage) => {
    const good = saved()
    const bad = structuredClone(good)
    bad.id = 'bad'
    damage(bad.settings.aiccFits![0] as unknown as Record<string, unknown>)
    expect(isVersionedShiSettings(bad.settings)).toBe(false)
    localStorage.setItem(namedKey, JSON.stringify([null, bad, good]))
    expect(loadFrameworks(namedKey)).toEqual([good])
  })
  it('retains malformed raw records when a valid list is subsequently mutated', () => {
    const good = saved()
    const bad = { ...good, id: 'bad', settings: { ...good.settings, aiccFits: [{ key: 'cnd' }, null] } }
    localStorage.setItem(namedKey, JSON.stringify([null, bad, good]))
    persistFrameworks([{ ...good, name: 'renamed' }], namedKey)
    const raw = JSON.parse(localStorage.getItem(namedKey)!)
    expect(raw).toContainEqual(bad)
    expect(raw).toContain(null)
    expect(loadFrameworks(namedKey).map((fw) => fw.name)).toEqual(['renamed'])
  })
})

describe('UI-03 persist-first named mutations', () => {
  it('keeps source-only named legacy records isolated and intact through new saves', async () => {
    const legacy = saved(); localStorage.setItem(namedKey, JSON.stringify([legacy]))
    await mount()
    expect(ctx().frameworks).toEqual([])
    expect(ctx().incompatibleFrameworksDetected).toBe(true)
    act(() => ctx().loadFramework(legacy))
    expect(ctx().settings!.curve).toBe('linear')
    fireEvent.click(screen.getByText('save'))
    expect(ctx().frameworks).toHaveLength(1)
    expect(JSON.parse(localStorage.getItem(namedKey)!)).toContainEqual(legacy)
  })
  it('refuses to overwrite named malformed JSON and exposes a retry', async () => {
    const raw = 'broken original'; localStorage.setItem(namedKey, raw)
    await mount(); fireEvent.click(screen.getByText('save'))
    expect(ctx().frameworks).toEqual([])
    expect(localStorage.getItem(namedKey)).toBe(raw)
    expect(screen.getByRole('alert', { name: '평가체계 저장 안내' })).toHaveTextContent(/실패/)
    expect(screen.getByRole('button', { name: '다시 시도' })).toBeInTheDocument()
  })
  it('does not overwrite work on SecurityError while reading', () => {
    const d = fixture(); persistWorkingEnvelope(d, defaultSettings(d), null, workingKey)
    const original = Storage.prototype.getItem
    const raw = localStorage.getItem(workingKey)
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key) {
      if (key === workingKey) throw new DOMException('synthetic fault', 'SecurityError')
      return original.call(this, key)
    })
    expect(() => persistWorkingEnvelope(d, { ...defaultSettings(d), curve: 'cnd' }, null, workingKey)).toThrow()
    expect(original.call(localStorage, workingKey)).toBe(raw)
  })
  it('reads the authoritative named list when retrying after initial read access failed', async () => {
    const good = { ...saved(), binding: frameworkBinding(fixture()) }
    localStorage.setItem(namedKey, JSON.stringify([good]))
    const original = Storage.prototype.getItem
    let blocked = true
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key) {
      if (key === namedKey && blocked) throw new DOMException('synthetic fault', 'SecurityError')
      return original.call(this, key)
    })
    await mount(); fireEvent.click(screen.getByText('save'))
    expect(ctx().frameworks).toEqual([])
    blocked = false
    fireEvent.click(screen.getByRole('button', { name: /다시 시도/ }))
    expect(ctx().frameworks).toHaveLength(2)
    expect(ctx().frameworks).toContainEqual(good)
  })
  it('retries a save idempotently when write succeeds but read-back fails', async () => {
    await mount()
    const originalRead = Storage.prototype.getItem
    const originalWrite = Storage.prototype.setItem
    let denyReadBack = false
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key) {
      if (key === namedKey && denyReadBack) throw new DOMException('synthetic fault', 'SecurityError')
      return originalRead.call(this, key)
    })
    const writer = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      originalWrite.call(this, key, value)
      if (key === namedKey) denyReadBack = true
    })
    fireEvent.click(screen.getByText('save'))
    expect(ctx().frameworks).toEqual([])
    expect(JSON.parse(originalRead.call(localStorage, namedKey)!)).toHaveLength(1)
    writer.mockRestore(); denyReadBack = false
    fireEvent.click(screen.getByRole('button', { name: /다시 시도/ }))
    expect(ctx().frameworks).toHaveLength(1)
    expect(JSON.parse(localStorage.getItem(namedKey)!)).toHaveLength(1)
  })
  it.each(['QuotaExceededError', 'SecurityError'])('does not claim save/rename/delete success on %s and retries normally', async (errorName) => {
    await mount()
    const original = Storage.prototype.setItem
    let blocked = true
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (key === namedKey && blocked) throw new DOMException('synthetic fault', errorName)
      return original.call(this, key, value)
    })
    fireEvent.click(screen.getByText('save'))
    expect(ctx().frameworks).toHaveLength(0)
    expect(screen.getByRole('alert')).toHaveTextContent(/저장.*실패|저장.*못/)
    expect(localStorage.getItem(namedKey)).toBeNull()
    blocked = false
    fireEvent.click(screen.getByRole('button', { name: /다시 시도/ }))
    expect(ctx().frameworks).toHaveLength(1)
    const initial = localStorage.getItem(namedKey)
    blocked = true
    fireEvent.click(screen.getByText('rename'))
    expect(ctx().frameworks[0].name).not.toBe('renamed')
    expect(localStorage.getItem(namedKey)).toBe(initial)
    blocked = false
    fireEvent.click(screen.getByRole('button', { name: /다시 시도/ }))
    expect(ctx().frameworks[0].name).toBe('renamed')
    blocked = true
    fireEvent.click(screen.getByText('delete'))
    expect(ctx().frameworks).toHaveLength(1)
    blocked = false
    fireEvent.click(screen.getByRole('button', { name: /다시 시도/ }))
    expect(ctx().frameworks).toHaveLength(0)
    expect(JSON.parse(localStorage.getItem(namedKey)!)).toEqual([])
  })
  it('warns on working autosave failure, keeps editable work and retries newest state', async () => {
    await mount()
    const before = localStorage.getItem(workingKey)
    const original = Storage.prototype.setItem
    let blocked = true
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (key === workingKey && blocked) throw new DOMException('synthetic fault', 'QuotaExceededError')
      return original.call(this, key, value)
    })
    edit()
    expect(ctx().settings!.curve).toBe('cnd')
    expect(localStorage.getItem(workingKey)).toBe(before)
    expect(screen.getByRole('alert')).toHaveTextContent(/자동.*저장|작업.*저장/)
    blocked = false
    fireEvent.click(screen.getByRole('button', { name: /다시 시도/ }))
    expect(JSON.parse(localStorage.getItem(workingKey)!).settings.curve).toBe('cnd')
  })
  it.each(['sourceSha256', 'contentSha256', 'referenceVersion', 'indicator order'] as const)('binds named saves and rejects changed %s even when called directly', async (field) => {
    const view = await mount(); edit(); fireEvent.click(screen.getByText('save'))
    const savedWork = ctx().settings
    const named = ctx().frameworks[0]
    view.unmount(); const second = await mount()
    expect(ctx().frameworks).toHaveLength(1)
    act(() => ctx().loadFramework(ctx().frameworks[0]))
    expect(ctx().settings).toEqual(savedWork)
    second.unmount()
    h.data = fixture()
    if (field === 'indicator order') h.data.indicators.reverse()
    else h.data[field] = field === 'referenceVersion' ? 'fixture-v2' : 'b'.repeat(64)
    await mount()
    expect(ctx().frameworks).toHaveLength(0)
    act(() => ctx().loadFramework(named))
    expect(ctx().settings!.curve).toBe('linear')
    expect(ctx().incompatibleFrameworksDetected).toBe(true)
  })
})
