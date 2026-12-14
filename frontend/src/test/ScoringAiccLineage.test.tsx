import { StrictMode, startTransition } from 'react'
import { flushSync } from 'react-dom'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WorkingScoringPage } from '../pages/WorkingScoringPage'
import { scoringFitKey } from '../components/scoring/useScoringFits'
import * as curveFitting from '../observed/curve-fitting'
import { defaultSettings, WorkingFrameworkProvider, useWorkingFramework } from '../context/WorkingFrameworkContext'
import type { ShiFields } from '../observed/shi-recompute'

const h = vi.hoisted(() => ({ data: null as ShiFields | null, ctx: null as ReturnType<typeof useWorkingFramework> | null }))
vi.mock('../workspace/ProjectDatasetContext', () => {
  const loader = async () => h.data
  return { useProjectDataset: () => ({ loadShiFields: loader }) }
})
vi.mock('../context/SoilSystemContext', () => ({ useSoilSystem: () => ({ storageScope: 'project-aicc-lineage', base: '/projects/project-aicc-lineage', label: 'Fixture' }) }))
vi.mock('../observed/stage-flow', () => ({ StageFlow: () => null, StageFlowFooter: () => null }))
vi.mock('../observed/MethodReference', () => ({ MethodReferenceLink: () => null }))
vi.mock('../observed/use-measured-width', () => ({ useMeasuredWidth: () => ({ ref: null, width: 288 }) }))

function fixture(): ShiFields {
  const spec = { lower: 0, upper: 100, optLow: 30, optHigh: 70 }
  return {
    fields: 100, regionsCount: 1,
    indicators: [{ key: 'fixture', displayName: 'Fixture', domain: 'chemical', direction: 'optimum', defaultBasis: 'cohort', cohortSpec: spec, literatureSpec: { ...spec, optLow: 40, optHigh: 60 }, literatureNote: 'Synthetic', evidence: [], cohortMin: 0, cohortMax: 100, cohortP5: 0, cohortP95: 100 }],
    weightingSchemes: { equal: [1] }, gradeCutsDefault: [20, 40, 60, 80], regions: Array(100).fill('Fixture region'), rawValues: Array.from({ length: 100 }, (_, i) => [i]),
    referenceMean: 0, methodNote: 'Synthetic regression fixture, not research observations', contentSha256: 'c'.repeat(64), sourceSha256: 'a'.repeat(64), referenceVersion: 'fixture-v1',
  }
}
function ctx() { return h.ctx! }
function View({ visible = true }: { visible?: boolean }) { h.ctx = useWorkingFramework(); return visible ? <WorkingScoringPage /> : null }
async function mount() {
  const view = render(<WorkingFrameworkProvider><View /></WorkingFrameworkProvider>)
  await act(async () => { await Promise.resolve(); await Promise.resolve() })
  vi.useFakeTimers()
  return view
}
function aiccButton() { return within(screen.getByRole('group', { name: '점수 함수' })).getByRole('button', { name: 'AICc 자동' }) }
function card(value: string) { fireEvent.change(screen.getByLabelText('Fixture 점수 함수'), { target: { value } }) }
async function finish() { await act(async () => { vi.runAllTimers() }) }
async function preview() { fireEvent.click(screen.getByRole('button', { name: '함수 자동선발 실행' })); await finish() }
function belowCount() { return ctx().settings?.aiccFits?.[0]?.arms?.below?.stats.n }
function aboveCount() { return ctx().settings?.aiccFits?.[0]?.arms?.above?.stats.n }
function editLow(value: string) { fireEvent.change(screen.getByLabelText('Fixture 최적 하한'), { target: { value } }) }
async function replaceData(data: ShiFields) {
  h.data = data
  await act(async () => { ctx().reload(); await Promise.resolve(); await Promise.resolve() })
}
beforeEach(() => { localStorage.clear(); h.data = fixture(); h.ctx = null })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })

describe('선택 0개 표시', () => {
  it('모든 지표를 해제하면 평균 0점이 아닌 미계산으로 표시한다', async () => {
    await mount()
    fireEvent.click(screen.getByRole('button', { name: '해제' }))
    expect(screen.getByText('평균 —')).toBeInTheDocument()
    expect(screen.queryByText('평균 0점')).not.toBeInTheDocument()
  })
})

describe('기준값 입력 검증', () => {
  it('빈칸·음수·순서가 잘못된 값은 표시하되 마지막 유효 기준을 적용한다', async () => {
    await mount()
    const field = screen.getByLabelText('Fixture 최적 하한') as HTMLInputElement
    const original = ctx().settings!.specs[0].optLow
    for (const [typed, message] of [['', '값을 입력'], ['0', '0보다 큰'], ['-5', '음수'], ['90', '최적 상한']] as const) {
      fireEvent.change(field, { target: { value: typed } })
      expect(field.value).toBe(typed)
      expect(field).toHaveAttribute('aria-invalid', 'true')
      expect(screen.getByRole('alert').textContent).toContain(message)
      expect(ctx().settings!.specs[0].optLow).toBe(original)
    }
    fireEvent.change(field, { target: { value: '35' } })
    expect(field).not.toHaveAttribute('aria-invalid', 'true')
    expect(ctx().settings!.specs[0].optLow).toBe(35)
  })
})

describe('AICc exact identity', () => {
  it.each(['source', 'content', 'reference', 'indicator', 'direction', 'raw', 'low', 'high', 'basis', 'global', 'card'] as const)('distinguishes a change to %s alone', (field) => {
    const data = fixture()
    const settings = defaultSettings(data)
    const columns = [data.rawValues.map(([x]) => x)]
    const before = scoringFitKey(data, columns, settings)
    if (field === 'source') data.sourceSha256 = 'b'.repeat(64)
    if (field === 'content') data.contentSha256 = 'd'.repeat(64)
    if (field === 'reference') data.referenceVersion = 'fixture-v2'
    if (field === 'indicator') data.indicators[0].key = 'second'
    if (field === 'direction') data.indicators[0].direction = 'less'
    if (field === 'raw') columns[0][10] = 10.01
    if (field === 'low') settings.specs[0].optLow = 40
    if (field === 'high') settings.specs[0].optHigh = 60
    if (field === 'basis') settings.basis[0] = 'literature'
    if (field === 'global') settings.curve = 'nonlinear'
    if (field === 'card') settings.curveOverrides = ['nonlinear']
    expect(scoringFitKey(data, columns, settings)).not.toBe(before)
  })
})

describe('SCI-01 AICc input lineage (real page, provider and fits)', () => {
  it('refits different raw distances even when source, length and arm sample counts are unchanged', async () => {
    await mount(); card('aicc'); await finish()
    const before = ctx().settings?.aiccFits?.[0]?.arms?.below
    const next = fixture()
    next.rawValues = next.rawValues.map(([x]) => [x < 30 ? x / 2 : x])
    await replaceData(next); await finish()
    expect(belowCount()).toBe(30)
    expect(ctx().settings?.aiccFits?.[0]?.arms?.below?.stats.mean).toBe(22.75)
    expect(ctx().settings?.aiccFits?.[0]?.arms?.below?.params).not.toEqual(before?.params)
  })
  it('preserves two-card override precedence and exact fits when switching the other card', async () => {
    h.data!.indicators.push({ ...h.data!.indicators[0], key: 'second', displayName: 'Second' })
    h.data!.rawValues = h.data!.rawValues.map(([x]) => [x, x])
    h.data!.weightingSchemes.equal = [1, 1]
    await mount(); card('aicc'); await finish()
    const firstFit = ctx().settings?.aiccFits?.[0]
    fireEvent.click(screen.getByRole('button', { name: '비선형' }))
    expect(ctx().settings?.curveOverrides).toEqual(['aicc', null])
    expect(ctx().settings?.aiccFits?.[0]).toEqual(firstFit)
    expect(ctx().settings?.aiccFits?.[1]).toBeNull()
    fireEvent.change(screen.getByLabelText('Second 점수 함수'), { target: { value: 'aicc' } }); await finish()
    expect(ctx().settings?.curveOverrides).toEqual(['aicc', 'aicc'])
    expect(ctx().settings?.aiccFits?.[0]).toEqual(firstFit)
    expect(ctx().settings?.aiccFits?.[1]).toEqual(firstFit)
    card('global')
    expect(ctx().settings?.curveOverrides).toEqual([null, 'aicc'])
    expect(ctx().settings?.aiccFits?.[0]).toBeNull()
    expect(ctx().settings?.aiccFits?.[1]).toEqual(firstFit)
  })
  it('revalidates restored active fits but retains exact scoring results for unchanged inputs', async () => {
    const view = await mount(); fireEvent.click(aiccButton()); await finish()
    act(() => ctx().saveFramework())
    const saved = ctx().frameworks[0]
    const indices = [...ctx().result!.indices]
    const fits = structuredClone(ctx().settings?.aiccFits)
    card('nonlinear')
    act(() => ctx().loadFramework(saved))
    expect(ctx().settings?.aiccFits).toEqual(fits)
    expect(ctx().result?.indices).toEqual(indices)
    view.rerender(<WorkingFrameworkProvider><View visible={false} /></WorkingFrameworkProvider>)
    view.rerender(<WorkingFrameworkProvider><View /></WorkingFrameworkProvider>)
    expect(ctx().settings?.aiccFits).toEqual(fits)
    expect(ctx().result?.indices).toEqual(indices)
  })
  it('does not reuse the old 30-observation below arm after a 30→40 edit', async () => {
    await mount(); await preview(); editLow('40'); fireEvent.click(aiccButton()); await finish()
    expect(ctx().settings?.specs[0].optLow).toBe(40)
    expect(belowCount()).toBe(40)
  })
  it('refits active card AICc on both optimum bounds, preserving its override', async () => {
    await mount(); card('aicc'); await finish(); expect(belowCount()).toBe(30)
    editLow('40')
    fireEvent.change(screen.getByLabelText('Fixture 최적 상한'), { target: { value: '60' } })
    await finish()
    expect(ctx().settings?.curveOverrides?.[0]).toBe('aicc')
    expect(belowCount()).toBe(40); expect(aboveCount()).toBe(39)
  })
  it('invalidates preview and stability when the basis changes', async () => {
    await mount(); await preview()
    fireEvent.click(screen.getByRole('button', { name: '선발 안정성 계산' })); await finish()
    expect(screen.getByText(/안정성 = 재표집/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '문헌 기준' }))
    expect(screen.queryByRole('region', { name: '함수 자동선발 결과' })).not.toBeInTheDocument()
    expect(screen.queryByText(/안정성 = 재표집/)).not.toBeInTheDocument()
    fireEvent.click(aiccButton()); await finish(); expect(belowCount()).toBe(40)
  })
  it.each(['global', 'card'] as const)('discards completed rows, fits and stability after a manual %s mode change on the same source', async (kind) => {
    await mount(); fireEvent.click(aiccButton()); await finish()
    fireEvent.click(screen.getByRole('button', { name: '선발 안정성 계산' })); await finish()
    if (kind === 'global') fireEvent.click(screen.getByRole('button', { name: '비선형' }))
    else card('nonlinear')
    expect(ctx().settings?.aiccFits?.some(Boolean) ?? false).toBe(false)
    expect(screen.queryByRole('region', { name: '함수 자동선발 결과' })).not.toBeInTheDocument()
    expect(screen.queryByText(/안정성 = 재표집/)).not.toBeInTheDocument()
  })
  it('does not reuse a stored fit from a loaded framework with new bounds', async () => {
    await mount(); fireEvent.click(aiccButton()); await finish()
    act(() => ctx().saveFramework())
    const saved = ctx().frameworks[0]
    act(() => ctx().loadFramework({ ...saved, settings: { ...saved.settings, curve: 'linear', specs: [{ ...saved.settings.specs[0], optLow: 45 }] } }))
    card('aicc'); await finish(); expect(belowCount()).toBe(45)
  })
  it.each(['source', 'content', 'raw', 'indicator'] as const)('separates same-length %s changes within one project scope', async (kind) => {
    await mount(); await preview()
    const next = fixture()
    if (kind === 'source') next.sourceSha256 = 'b'.repeat(64)
    if (kind === 'content') next.contentSha256 = 'd'.repeat(64)
    if (kind === 'indicator') next.indicators = [{ ...next.indicators[0], key: 'second' }]
    // Keep the same count and, for raw/indicator tests, the same declared source/content digests.
    next.rawValues = next.rawValues.map(([x]) => [x / 2])
    await replaceData(next)
    expect(screen.queryByRole('region', { name: '함수 자동선발 결과' })).not.toBeInTheDocument()
    fireEvent.click(aiccButton()); await finish(); expect(belowCount()).toBe(60)
  })
})

describe('SCI-02 AICc deferred task lifetime', () => {
  it.each(['global', 'card'] as const)('retains a newer cached %s AICc action after an older transition rebases', async (kind) => {
    await mount(); await preview()
    await act(async () => {
      startTransition(() => ctx().setSettings((s) => s ? { ...s, included: [false] } : s))
      flushSync(() => { if (kind === 'global') fireEvent.click(aiccButton()); else card('aicc') })
    })
    expect(ctx().settings?.included).toEqual([false])
    expect(kind === 'global' ? ctx().settings?.curve : ctx().settings?.curveOverrides?.[0]).toBe('aicc')
    expect(belowCount()).toBe(30)
  })
  it('preserves an older rebased threshold edit without attaching a later fit computed at the old boundary', async () => {
    await mount(); await preview()
    await act(async () => {
      startTransition(() => ctx().setSettings((s) => s ? { ...s, specs: [{ ...s.specs[0], optLow: 40 }] } : s))
      flushSync(() => fireEvent.click(aiccButton()))
    })
    expect(ctx().settings?.curve).toBe('aicc')
    expect(ctx().settings?.specs[0].optLow).toBe(40)
    expect(belowCount()).toBe(40)
  })
  it.each(['global', 'card', 'preview', 'stability'] as const)('cancels pending %s on unmount even without any newer settings update', async (kind) => {
    h.data!.indicators.push({ ...h.data!.indicators[0], key: 'second', displayName: 'Second' })
    h.data!.rawValues = h.data!.rawValues.map(([x]) => [x, x])
    h.data!.weightingSchemes.equal = [1, 1]
    const fit = vi.spyOn(curveFitting, 'selectScoringCurve')
    const stability = vi.spyOn(curveFitting, 'selectionStability')
    const view = await mount()
    if (kind === 'global') fireEvent.click(aiccButton())
    if (kind === 'card') card('aicc')
    if (kind === 'preview') fireEvent.click(screen.getByRole('button', { name: '함수 자동선발 실행' }))
    if (kind === 'stability') {
      await preview()
      fireEvent.click(screen.getByRole('button', { name: '선발 안정성 계산' }))
      await act(async () => { vi.advanceTimersByTime(30) })
      expect(stability).toHaveBeenCalledTimes(1)
      expect(stability.mock.calls[0].slice(1, 3)).toEqual([25, 0])
    }
    const latest = ctx().settings
    const counts = [fit.mock.calls.length, stability.mock.calls.length]
    view.rerender(<WorkingFrameworkProvider><View visible={false} /></WorkingFrameworkProvider>)
    await finish()
    expect(ctx().settings).toBe(latest)
    expect([fit.mock.calls.length, stability.mock.calls.length]).toEqual(counts)
  })
  it('retains cleanup and fit commits under StrictMode effect replay', async () => {
    render(<StrictMode><WorkingFrameworkProvider><View /></WorkingFrameworkProvider></StrictMode>)
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    vi.useFakeTimers()
    fireEvent.click(aiccButton()); await finish()
    expect(ctx().settings?.curve).toBe('aicc'); expect(belowCount()).toBe(30)
    editLow('40'); expect(belowCount()).toBe(40)
  })
  it.each(['global', 'card'] as const)('preserves a queued newer setting even when the old %s callback runs in that same batch', async (kind) => {
    await mount()
    if (kind === 'global') fireEvent.click(aiccButton()); else card('aicc')
    act(() => {
      ctx().setSettings((s) => s ? { ...s, curve: 'nonlinear', curveOverrides: ['nonlinear'] } : s)
      vi.runAllTimers()
    })
    expect(ctx().settings?.curve).toBe('nonlinear')
    expect(ctx().settings?.curveOverrides).toEqual(['nonlinear'])
    expect(ctx().settings?.aiccFits).toBeUndefined()
    expect(screen.queryByRole('region', { name: '함수 자동선발 결과' })).not.toBeInTheDocument()
  })
  it('does not let a cancelled stability generation restart after a fresh selection', async () => {
    await mount(); await preview()
    fireEvent.click(screen.getByRole('button', { name: '선발 안정성 계산' }))
    editLow('40')
    await preview()
    fireEvent.click(screen.getByRole('button', { name: '선발 안정성 계산' })); await finish()
    expect(screen.getByText(/안정성 = 재표집/)).toBeInTheDocument()
    fireEvent.click(aiccButton()); await finish(); expect(belowCount()).toBe(40)
  })
  it.each(['global', 'card'] as const)('never commits pending %s AICc after page unmount', async (kind) => {
    const view = await mount()
    if (kind === 'global') fireEvent.click(aiccButton()); else card('aicc')
    view.rerender(<WorkingFrameworkProvider><View visible={false} /></WorkingFrameworkProvider>)
    act(() => ctx().setSettings((s) => s ? { ...s, curve: 'nonlinear', curveOverrides: ['nonlinear'] } : s))
    const latest = ctx().settings
    await finish()
    expect(ctx().settings).toBe(latest)
    expect(ctx().settings?.aiccFits).toBeUndefined()
  })
  it.each(['global', 'card'] as const)('rejects a pending %s fit after a same-source saved settings replacement', async (kind) => {
    await mount()
    if (kind === 'global') fireEvent.click(aiccButton()); else card('aicc')
    act(() => ctx().setSettings({ ...defaultSettings(h.data!), curve: 'nonlinear', curveOverrides: ['nonlinear'] }))
    const latest = ctx().settings
    await finish()
    expect(ctx().settings).toBe(latest)
  })
  it.each(['global', 'card'] as const)('rejects pending %s work when the source changes', async (kind) => {
    await mount()
    if (kind === 'global') fireEvent.click(aiccButton()); else card('aicc')
    await replaceData({ ...fixture(), sourceSha256: 'b'.repeat(64), rawValues: fixture().rawValues.map(([x]) => [x / 2]) })
    const latest = ctx().settings
    await finish()
    expect(ctx().settings).toBe(latest)
    expect(screen.queryByRole('region', { name: '함수 자동선발 결과' })).not.toBeInTheDocument()
  })
  it.each(['threshold', 'source', 'manual mode'] as const)('cancels pending stability when %s changes', async (change) => {
    await mount(); await preview()
    fireEvent.click(screen.getByRole('button', { name: '선발 안정성 계산' }))
    if (change === 'threshold') editLow('40')
    if (change === 'source') await replaceData({ ...fixture(), sourceSha256: 'b'.repeat(64) })
    if (change === 'manual mode') fireEvent.click(screen.getByRole('button', { name: '비선형' }))
    await finish()
    expect(screen.queryByText(/안정성 = 재표집/)).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '함수 자동선발 결과' })).not.toBeInTheDocument()
  })
  it.each(['global', 'card'] as const)('rejects pending %s work after a distinct but value-identical settings replacement', async (kind) => {
    await mount()
    if (kind === 'global') fireEvent.click(aiccButton()); else card('aicc')
    act(() => ctx().setSettings((s) => s ? { ...s } : s))
    const latest = ctx().settings
    await finish()
    expect(ctx().settings).toBe(latest)
    expect(ctx().settings?.aiccFits).toBeUndefined()
  })
  it('keeps the active AICc results in place while a pending fit finishes', async () => {
    await mount(); fireEvent.click(aiccButton())
    await finish()
    expect(ctx().settings?.curve).toBe('aicc'); expect(belowCount()).toBe(30)
    expect(screen.getByRole('region', { name: '함수 자동선발 결과' })).toBeInTheDocument()
  })
})
