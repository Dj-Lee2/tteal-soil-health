import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import observedPublicSnapshot from '../../public/observed-snapshot-public-v0.1.json'
import shiFieldsArtifact from '../../public/shi-fields-v0.1.json'
import distFieldsArtifact from '../../public/distribution-fields-v0.1.json'
import { normalizeDistribution } from '../observed/distribution-stats'
import { DEFAULT_PCA_OPTIONS, runPca } from '../observed/mds-analysis'
import { buildPcaSelection, currentBasisMode, withBasisMode, assessmentNodeSummary } from '../observed/node-flow'
import { assessDataset } from '../observed/dataset-assessment'
import { normalizeShiFields } from '../observed/shi-recompute'
import { defaultSettings } from '../context/WorkingFrameworkContext'

const runtime = {
  status: 'ok',
  mode: 'public_demo',
  observed_research_enabled: false,
  observed_evaluation_enabled: false,
  qa_enabled: false,
}

function jsonResponse(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))
}

function mockApi() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
    const url = String(input)
    if (url.endsWith('/health/live')) return jsonResponse(runtime)
    if (url.endsWith('/observed-snapshot-public-v0.1.json')) return jsonResponse(observedPublicSnapshot)
    if (url.endsWith('/shi-fields-v0.1.json')) return jsonResponse(shiFieldsArtifact)
    if (url.endsWith('/distribution-fields-v0.1.json')) return jsonResponse(distFieldsArtifact)
    return jsonResponse({ detail: 'not found' }, 404)
  })
}

afterEach(() => {
  window.history.replaceState({}, '', '/')
  window.localStorage.clear()
  vi.restoreAllMocks()
})

function nodeResult(name: string): string {
  const node = screen.getByRole('region', { name })
  return node.querySelector('.flow-node__result')?.textContent ?? ''
}

describe('노드 흐름 계산(단계 화면과 같은 함수)', () => {
  it('6단계와 같은 평가 결과에서 권역·평균·95% CI·최저 권역을 읽는다', () => {
    const data = normalizeShiFields(shiFieldsArtifact)
    const assessment = assessDataset(data, defaultSettings(data), 1000)
    const lowest = assessment.regions.at(-1)!
    expect(assessmentNodeSummary(assessment)).toBe(`권역 ${assessment.regions.length}개 · SHI 평균 ${assessment.result.overall.mean.toFixed(1)} (95% CI ${assessment.overallCi.lo.toFixed(1)}–${assessment.overallCi.hi.toFixed(1)}) · 가장 낮은 권역 ${lowest.region} ${lowest.mean.toFixed(1)}`)
  })
  it('selects the same PCA-MDS representatives as the stage 2 calculation on the MDS candidates', () => {
    const indicators = normalizeDistribution(distFieldsArtifact)
    const candidates = indicators.filter((indicator) => indicator.mdsStatus === 'mds_candidate')
    const direct = runPca(candidates.map((indicator) => indicator.values), DEFAULT_PCA_OPTIONS)
    const selection = buildPcaSelection(
      { indicators, artifactSha256: 'a'.repeat(64), sourceSha256: 'b'.repeat(64) },
      {},
      'raw',
      DEFAULT_PCA_OPTIONS,
      'equal',
    )
    expect(selection.picks.map((pick) => pick.key)).toEqual(direct.selected.map((selected) => candidates[selected.index].key))
    expect(selection.handoff.provenance.methodKey).toBe('pca')
    expect(selection.handoff.weightOverrides?.variance_ratio).toHaveLength(selection.picks.length)
  })

  it('switches every indicator basis together and reports the mode back', () => {
    const data = normalizeShiFields(shiFieldsArtifact)
    const base = defaultSettings(data)
    expect(currentBasisMode(data, base)).toBe('default')
    const cohort = withBasisMode(data, base, 'cohort')
    expect(cohort.basis.every((basis) => basis === 'cohort')).toBe(true)
    expect(currentBasisMode(data, cohort)).toBe('cohort')
    expect(cohort.included).toEqual(base.included)
  })
})

describe('노드 흐름 화면', () => {
  it('links stages as nodes and recomputes downstream results as soon as a node setting changes', async () => {
    mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/flow')
    render(<App />)

    expect(await screen.findByRole('heading', { name: '노드 흐름', level: 1 })).toBeInTheDocument()
    await waitFor(() => expect(nodeResult('1 분포·전처리')).toMatch(/평균 \|왜도\|/), { timeout: 10_000 })
    for (const name of ['0 자료 확인', '1 분포·전처리', '2 대표지표 선발', '3 점수화', '4 가중·통합', '5 검증·저장', '6 건강성 평가']) {
      expect(screen.getByRole('region', { name })).toBeInTheDocument()
    }
    expect(within(screen.getByRole('region', { name: '3 점수화' })).getByRole('link', { name: '점수화 단계 화면 열기' }))
      .toHaveAttribute('href', '/projects/observed-upland/scoring')
    // 기본값: 전체 21지표 · 균등 · 단순가법 → 회귀 기준 SHI 53.8(v0.2 CEC 하한 10)
    expect(nodeResult('2 대표지표 선발')).toContain('지표 21개')
    expect(nodeResult('4 가중·통합')).toContain('SHI 53.8')

    // 4 가중·통합 노드: 영역균형으로 바꾸면 4·5 결과가 바로 바뀐다
    fireEvent.click(within(screen.getByRole('group', { name: '가중치' })).getByRole('button', { name: '영역균형' }))
    await waitFor(() => expect(nodeResult('4 가중·통합')).not.toContain('SHI 53.8'))
    expect(nodeResult('5 검증·저장')).toContain('R² vs TDS')
    expect(nodeResult('6 건강성 평가')).toMatch(/권역 8개 · SHI 평균 .*95% CI .*가장 낮은 권역/)

    // 2 대표지표 선발 노드: PCA-MDS → 대표지표만 남고 PCA 가중(공통성)을 고를 수 있게 된다
    expect(within(screen.getByRole('group', { name: '가중치' })).getByRole('button', { name: '공통성' })).toBeDisabled()
    fireEvent.change(screen.getByRole('combobox', { name: '대표지표 방법' }), { target: { value: 'pca' } })
    await waitFor(() => expect(nodeResult('2 대표지표 선발')).toMatch(/PCA-MDS · 병렬분석 \d+성분/))
    expect(nodeResult('2 대표지표 선발')).not.toContain('지표 21개')
    expect(within(screen.getByRole('group', { name: '가중치' })).getByRole('button', { name: '공통성' })).toBeEnabled()

    // 3 점수화 노드: 모든 지표를 관측 분포 기준으로
    fireEvent.click(within(screen.getByRole('group', { name: '점수 기준' })).getByRole('button', { name: '관측 분포' }))
    await waitFor(() => expect(nodeResult('3 점수화')).toContain('문헌 기준 0'))

    // 다시 전체 지표로
    fireEvent.change(screen.getByRole('combobox', { name: '대표지표 방법' }), { target: { value: 'all' } })
    await waitFor(() => expect(nodeResult('2 대표지표 선발')).toContain('지표 21개'))
  }, 30_000)

  it('offers every stage 2 method and keeps the selector in sync with the applied selection', async () => {
    mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/flow')
    render(<App />)
    expect(await screen.findByRole('heading', { name: '노드 흐름', level: 1 })).toBeInTheDocument()
    await waitFor(() => expect(nodeResult('1 분포·전처리')).toMatch(/평균 \|왜도\|/), { timeout: 10_000 })

    const picker = screen.getByRole('combobox', { name: '대표지표 방법' }) as HTMLSelectElement
    expect([...picker.options].map((option) => option.textContent)).toEqual([
      '전체 지표(선발 없음)', 'PCA-MDS', '영역층화(RMDS)', '상관 네트워크', '네트워크 중심성(NA)', 'EO-MDS', '방법 비교', '직접 고르기',
    ])
    expect(picker.value).toBe('all')

    // EO-MDS: 정해 둔 10개를 바로 적용한다
    fireEvent.change(picker, { target: { value: 'eo_mds' } })
    await waitFor(() => expect(nodeResult('2 대표지표 선발')).toContain('EO-MDS'))
    expect(picker.value).toBe('eo_mds')
    expect(nodeResult('2 대표지표 선발')).toContain('지표 10개')

    // 상관 네트워크: 기본 |r|≥0.40 → 대표지표 후보 21개 중 13개(모든 방법이 같은 21개를 본다)
    fireEvent.change(picker, { target: { value: 'corrnet' } })
    await waitFor(() => expect(nodeResult('2 대표지표 선발')).toContain('상관 네트워크 · |r|≥0.40'))
    expect(picker.value).toBe('corrnet')
    expect(nodeResult('2 대표지표 선발')).toContain('지표 13개')
    // 임계를 바꾸면 바로 다시 선발된다
    fireEvent.change(screen.getByRole('combobox', { name: '상관 네트워크 |r| 임계' }), { target: { value: '0.7' } })
    await waitFor(() => expect(nodeResult('2 대표지표 선발')).toContain('|r|≥0.70'))
    expect(JSON.parse(window.localStorage.getItem('soil.mds.corrnet-options.upland.v1') ?? '{}')).toMatchObject({ threshold: 0.7 })

    // NA: 중심성 선택이 노드에 나오고 기록 이름이 바뀐다
    fireEvent.change(picker, { target: { value: 'na' } })
    await waitFor(() => expect(nodeResult('2 대표지표 선발')).toContain('네트워크 중심성(NA) · 고유벡터 중심성'))
    fireEvent.click(within(screen.getByRole('group', { name: '중심성' })).getByRole('button', { name: '연결 정도' }))
    await waitFor(() => expect(nodeResult('2 대표지표 선발')).toContain('연결 정도 중심성'))

    // 영역층화·방법 비교
    fireEvent.change(picker, { target: { value: 'rmds' } })
    await waitFor(() => expect(nodeResult('2 대표지표 선발')).toContain('영역층화(RMDS)'))
    expect(screen.getByRole('group', { name: '영역층화 선발 규칙' })).toBeInTheDocument()
    fireEvent.change(picker, { target: { value: 'consensus' } })
    await waitFor(() => expect(nodeResult('2 대표지표 선발')).toMatch(/방법 비교 · 2\/4 이상/), { timeout: 15_000 })
    fireEvent.click(within(screen.getByRole('group', { name: '합의 기준' })).getByRole('button', { name: '3개 이상' }))
    await waitFor(() => expect(nodeResult('2 대표지표 선발')).toMatch(/방법 비교 · 3\/4 이상/))

    // 직접 고르기는 노드에서 지표를 고르지 않고 단계 화면으로
    fireEvent.change(picker, { target: { value: 'eo' } })
    await waitFor(() => expect(nodeResult('2 대표지표 선발')).toContain('직접 고르기'))
    expect(screen.getByText('지표는 단계 화면에서 고릅니다.')).toBeInTheDocument()
  }, 60_000)

  it('re-runs a non-PCA selection when the node changes preprocessing, and flags stale selections', async () => {
    mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/flow')
    render(<App />)
    expect(await screen.findByRole('heading', { name: '노드 흐름', level: 1 })).toBeInTheDocument()
    await waitFor(() => expect(nodeResult('1 분포·전처리')).toMatch(/평균 \|왜도\|/), { timeout: 10_000 })
    // 원값으로 시작해 NA 적용
    fireEvent.click(within(screen.getByRole('group', { name: '전처리' })).getByRole('button', { name: '원값' }))
    fireEvent.change(screen.getByRole('combobox', { name: '대표지표 방법' }), { target: { value: 'na' } })
    await waitFor(() => expect(nodeResult('2 대표지표 선발')).toContain('네트워크 중심성(NA)'))
    const readApplied = () => JSON.parse(window.localStorage.getItem('soil.working.v2') ?? 'null')?.appliedMds?.provenance
    await waitFor(() => expect(readApplied()?.inputMode).toBe('raw'))

    // 노드에서 추천 전처리로 바꾸면 같은 방법(NA)을 전처리값으로 다시 돌린다
    fireEvent.click(within(screen.getByRole('group', { name: '전처리' })).getByRole('button', { name: '추천 전처리' }))
    await waitFor(() => expect(readApplied()?.inputMode).toBe('preprocessed'))
    expect(readApplied()?.methodKey).toBe('na')
    expect(nodeResult('2 대표지표 선발')).not.toContain('전처리가 바뀌었습니다')

    // 다른 곳(1단계 화면)에서 전처리를 바꾼 것처럼 저장값만 바꾸면 '다시 선발' 안내가 뜬다
    window.localStorage.setItem('soil.mds.input-mode.upland.v1', 'raw')
    fireEvent.change(screen.getByRole('combobox', { name: '대표지표 방법' }), { target: { value: 'na' } })
    cleanup()
    window.history.replaceState({}, '', '/projects/observed-upland/scoring')
    render(<App />)
    expect(await screen.findByRole('heading', { name: '3 점수화', level: 1 })).toBeInTheDocument()
    const banner = await screen.findByRole('alert', { name: '선발 전처리 바뀜' })
    fireEvent.click(within(banner).getByRole('button', { name: '지금 전처리로 다시 선발' }))
    await waitFor(() => {
      expect(screen.queryByRole('alert', { name: '선발 전처리 바뀜' })).not.toBeInTheDocument()
      expect(readApplied()?.inputMode).toBe('raw')
    }, { timeout: 15_000 })
    expect(readApplied()?.methodKey).toBe('na')
  }, 60_000)
})
