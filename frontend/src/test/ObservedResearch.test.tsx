import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import shiArtifact from '../../public/shi-provisional-v0.1.json'
import shiFieldsArtifact from '../../public/shi-fields-v0.1.json'
import distFieldsArtifact from '../../public/distribution-fields-v0.1.json'
import observedPaddySnapshot from '../../public/observed-snapshot-paddy-v0.1.json'
import { normalizeObservedResearch } from '../observed/normalize'

function observedResponse() {
  const evidence = [
    {
      indicator_id: 'bulk_density',
      display_name: '용적밀도',
      domain: 'physical',
      evidence_tier: 'A_domain_robust_candidate',
      primary_selected: true,
      primary_bootstrap_frequency: 0.8,
      raw_selected: false,
      raw_bootstrap_frequency: 0.4,
      domain_transformed_frequency: 0.95,
      domain_raw_frequency: 0.9,
      region_centered_selected: false,
      region_centered_frequency: 0.3,
      leave_one_region_selected_count: 2,
      regional_epsilon_squared: 0.2,
      direction_status: 'unverified_not_used_in_mds',
      score_status: 'not_defined',
    },
    {
      indicator_id: 'total_nitrogen',
      display_name: '총질소',
      domain: 'chemical',
      evidence_tier: 'A_domain_robust_candidate',
      primary_selected: true,
      primary_bootstrap_frequency: 0.9,
      raw_selected: true,
      raw_bootstrap_frequency: 0.85,
      domain_transformed_frequency: 1,
      domain_raw_frequency: 0.95,
      region_centered_selected: true,
      region_centered_frequency: 0.88,
      leave_one_region_selected_count: 3,
      regional_epsilon_squared: 0.12,
      direction_status: 'unverified_not_used_in_mds',
      score_status: 'not_defined',
    },
    {
      indicator_id: 'urease_activity',
      display_name: 'URE',
      domain: 'biological',
      evidence_tier: 'B_sensitivity_or_geography_candidate',
      primary_selected: false,
      primary_bootstrap_frequency: 0.4,
      raw_selected: true,
      raw_bootstrap_frequency: 0.75,
      domain_transformed_frequency: 0.8,
      domain_raw_frequency: 0.9,
      region_centered_selected: true,
      region_centered_frequency: 0.7,
      leave_one_region_selected_count: 2,
      regional_epsilon_squared: 0.6,
      direction_status: 'unverified_not_used_in_mds',
      score_status: 'not_defined',
    },
  ]
  return {
    schema_version: 'observed-upland-site-snapshot-v0.1',
    generated_at_utc: '2026-07-29T06:06:06.000Z',
    confidentiality: 'private_local_aggregate',
    project: {
      project_id: 'observed-contract-test',
      name: '관측 연구 계약 테스트',
      description: '행 단위 값 없이 집계 계약만 검증하는 화면 테스트',
      claim_type: 'exploratory_indicator_selection',
      validation_level: 'exploratory',
    },
    source: {
      synthetic: false,
      source_sha256: 'a'.repeat(64),
      source_modified: false,
      external_upload_performed: false,
      row_level_measurements_included: false,
    },
    study_contract: {
      analysis_unit_label: '한 포장의 독립 토양시료 1개',
      independent_unit_confirmed: true,
      external_sample_registry_available: false,
      same_measurement_method_all_rows: true,
      specific_method_names_available: false,
      excluded_by_design: [
        { column_name: '미생물다양성', reason: '조사 계획 중단', treated_as_missing: false },
        { column_name: '유효규산', reason: '양식 잔존 열', treated_as_missing: false },
      ],
      metadata_limits: [
        { field: 'sampling_year', status: 'provisional', detail: '채취연도 잠정' },
        { field: 'management_system', status: 'not_available', detail: '관리체계 없음' },
      ],
    },
    cohort: {
      total_samples: 12,
      complete_case_samples: 11,
      excluded_complete_case_samples: 1,
      regions: 3,
      localities: 6,
      candidate_indicators: 3,
      land_use: '밭',
      exact_duplicate_rows: 0,
      stable_source_keys: 12,
    },
    qc: {
      status: 'passed_with_review_flags',
      missing_measurement_cells: 1,
      missing_measurement_rows: 1,
      issues: [
        {
          code: 'candidate_measurement_missing',
          label: '후보 지표 결측',
          count: 1,
          handling: 'complete_case_exclusion_logged',
          detail: '결측을 대치하지 않음',
        },
      ],
    },
    analysis: {
      protocol_version: 'pca-mds-observed-pilot-v0.1',
      primary: {
        run_id: 'contract-test-run',
        variant: 'skewness_triggered_transform',
        retained_component_count: 2,
        cumulative_variance_ratio: 0.55,
        selected_indicator_ids: ['bulk_density', 'total_nitrogen'],
        bootstrap: {
          iterations_requested: 100,
          iterations_completed: 100,
          iterations_failed: 0,
          jaccard_median: 0.6,
          domain_inclusion_frequency: { physical: 0.8, chemical: 0.9, biological: 0.4 },
        },
      },
      sensitivities: [
        {
          sensitivity_id: 'raw_values',
          label: '원값 민감도',
          retained_component_count: 2,
          selected_indicator_ids: ['total_nitrogen', 'urease_activity'],
          jaccard_with_primary: 1 / 3,
        },
        {
          sensitivity_id: 'region_centered',
          label: '권역 중심화 민감도',
          retained_component_count: 2,
          selected_indicator_ids: ['total_nitrogen', 'urease_activity'],
          jaccard_with_primary: 1 / 3,
        },
      ],
      consensus_indicator_ids: ['total_nitrogen'],
    },
    indicator_evidence: evidence,
    regional_comparison: {
      method: 'permutation_kruskal_wallis',
      permutations: 999,
      multiple_testing: 'benjamini_hochberg_fdr',
      tested_indicator_count: 3,
      significant_indicator_count: 2,
      effects: evidence.map((item, index) => ({
        indicator_id: item.indicator_id,
        display_name: item.display_name,
        epsilon_squared: item.regional_epsilon_squared,
        bh_q: index < 2 ? 0.01 : 0.2,
      })),
    },
    gates: [
      {
        gate_id: 'shi_scoring',
        label: 'SHI 점수화',
        status: 'locked',
        reason: '점수함수 미확정',
        requirements: ['건강 방향성 승인'],
      },
      {
        gate_id: 'management_comparison',
        label: '관리체계 비교',
        status: 'blocked',
        reason: '관리체계 자료 없음',
        requirements: ['입력 양식 보완'],
      },
      {
        gate_id: 'external_validation',
        label: '외부 타당화',
        status: 'pending',
        reason: '외부 준거 없음',
        requirements: ['독립 준거 확보'],
      },
      {
        gate_id: 'operational_publication',
        label: '운영 점수 공개',
        status: 'locked',
        reason: '탐색 분석 단계',
        requirements: ['SHI 개발 게이트 통과'],
      },
    ],
    downloads: { reports_available: true, management_template_available: true },
  }
}

function jsonResponse(body: unknown, ok = true, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), {
    status: ok ? status : (status >= 400 ? status : 500),
    headers: { 'Content-Type': 'application/json' },
  }))
}

const localRuntimeResponse = {
  status: 'ok',
  mode: 'local_dev',
  observed_research_enabled: true,
  observed_evaluation_enabled: false,
  qa_enabled: false,
}

function mockObservedApi(payload: unknown = observedResponse()) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
    if (String(input).endsWith('/health/live')) return jsonResponse(localRuntimeResponse)
    if (String(input).endsWith('/api/v1/research/observed-upland')) return jsonResponse(payload)
    return jsonResponse({ detail: 'not found' }, false, 404)
  })
}

afterEach(() => {
  window.history.replaceState({}, '', '/')
  window.localStorage.clear()
  vi.restoreAllMocks()
})

describe('local observed research workspace', () => {
  it('deduplicates runtime and observed requests under React StrictMode', async () => {
    const fetchMock = mockObservedApi()
    window.history.replaceState({}, '', '/projects/observed-upland')
    render(<StrictMode><App /></StrictMode>)

    expect(await screen.findByRole('heading', { name: '개요', level: 1 })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/projects/observed-upland/overview')
    const requestUrls = fetchMock.mock.calls.map(([input]) => String(input))
    expect(requestUrls.filter((url) => url.endsWith('/health/live'))).toHaveLength(1)
    expect(
      requestUrls.filter((url) => url.endsWith('/api/v1/research/observed-upland')),
    ).toHaveLength(1)
  })

  it('opens a project on the 개요 dashboard without presenting a score', async () => {
    mockObservedApi()
    window.history.replaceState({}, '', '/projects/observed-upland/overview')
    render(<App />)

    expect(await screen.findByRole('heading', { name: '개요', level: 1 })).toBeInTheDocument()
    expect(screen.getByLabelText('사이드바')).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: '프로젝트 단계' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '떼알 홈' })).toHaveAttribute('href', '/home')
    expect(screen.queryByText('작업 개요')).not.toBeInTheDocument()
    expect(screen.queryByText('원본 내려받기와 재현성 정보')).not.toBeInTheDocument()
    expect(screen.queryByText(/토양건강 점수 55/)).not.toBeInTheDocument()
    expect(screen.queryByText(/SHI 평균/)).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /시작: 0 자료 확인/ })).toHaveAttribute('href', '/projects/observed-upland/data')
  })

  it('keeps internal raw artifact details out of the data page', async () => {
    mockObservedApi()
    window.history.replaceState({}, '', '/projects/observed-upland/data')
    render(<App />)

    expect(await screen.findByRole('heading', { name: '0 자료 확인' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /점수화 기준 보기/ })).not.toBeInTheDocument()
    expect(screen.queryByText('원본 내려받기와 재현성 정보')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /연구 보고서 묶음/ })).not.toBeInTheDocument()
    expect(screen.queryByText('스냅샷 생성')).not.toBeInTheDocument()
    expect(screen.queryByText('원본 무결성')).not.toBeInTheDocument()
  })

  it('밭 깊이의 연구진 확인을 표시하고 AP 명칭을 한계에서 제외한다', async () => {
    const payload = observedResponse()
    payload.study_contract.metadata_limits = [
      { field: 'sampling_depth', status: 'not_available', detail: '현재 workbook에 채취 깊이가 없음' },
      { field: 'ap_acronym_full_name', status: 'unconfirmed', detail: 'AP 효소 지표의 정확한 전체 명칭이 확인되지 않음' },
    ]
    mockObservedApi(payload)
    window.history.replaceState({}, '', '/projects/observed-upland/data')
    render(<App />)
    expect(await screen.findByText('채취 깊이는 표토 0–15 cm입니다(연구진 확인).')).toBeInTheDocument()
    expect(screen.getByText('확인됨')).toBeInTheDocument()
    expect(screen.queryByText('AP 전체 명칭')).not.toBeInTheDocument()
  })

  it('keeps keyboard focus inside the modal mobile drawer and returns it on close', async () => {
    mockObservedApi()
    window.history.replaceState({}, '', '/projects/observed-upland')
    render(<App />)
    expect(await screen.findByRole('heading', { name: '개요', level: 1 })).toBeInTheDocument()

    const trigger = screen.getByRole('button', { name: '메뉴 열기' })
    expect(trigger).not.toHaveAttribute('aria-controls')
    trigger.focus()
    fireEvent.click(trigger)

    // opening moves focus to the drawer's first link (brand = home); no close icon (ORFA와 같음)
    const drawer = await screen.findByRole('dialog', { name: '모바일 메뉴' })
    expect(drawer).toHaveAttribute('id', 'mobile-menu-drawer')
    expect(trigger).toHaveAttribute('aria-controls', 'mobile-menu-drawer')
    expect(drawer).toHaveAttribute('aria-modal', 'true')
    expect(within(drawer).queryByRole('link', { name: '대시보드' })).not.toBeInTheDocument()
    // 프로젝트 안 드로어도 홈 사이드바 그대로(단계는 본문 위 단계 줄) — 지금 프로젝트는 프로젝트 묶음에서 강조
    expect(await within(drawer).findByRole('navigation', { name: '전체 메뉴' })).toBeInTheDocument()
    expect(within(drawer).queryByRole('navigation', { name: '프로젝트 단계' })).not.toBeInTheDocument()
    expect(within(within(drawer).getByRole('group', { name: '프로젝트' })).getByRole('link', { name: /전국 유기농 밭 연구자료/ })).toHaveAttribute('aria-current', 'true')
    expect(within(drawer).getByRole('link', { name: /^모든 프로젝트/ })).toHaveAttribute('href', '/home')
    expect(within(drawer).queryByRole('button', { name: '메뉴 닫기' })).not.toBeInTheDocument()
    const brand = within(drawer).getByRole('link', { name: '떼알 홈' })
    expect(brand).toHaveTextContent('유기농 토양건강성 평가')
    expect(document.activeElement).toBe(brand)

    // Tab wraps within the drawer instead of escaping behind the backdrop
    const focusables = Array.from(drawer.querySelectorAll<HTMLElement>('a[href], button:not([disabled])'))
    const lastFocusable = focusables[focusables.length - 1]
    lastFocusable.focus()
    fireEvent.keyDown(lastFocusable, { key: 'Tab' })
    expect(document.activeElement).toBe(brand)
    fireEvent.keyDown(brand, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(lastFocusable)

    // closing with Escape restores focus to the trigger that opened it
    fireEvent.keyDown(lastFocusable, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '모바일 메뉴' })).not.toBeInTheDocument())
    expect(trigger).not.toHaveAttribute('aria-controls')
    await waitFor(() => expect(document.activeElement).toBe(trigger))
    // 뒤로 가기도 주소를 바꾸지 않고 열린 서랍만 닫는다.
    fireEvent.click(trigger)
    await screen.findByRole('dialog', { name: '모바일 메뉴' })
    window.history.back()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '모바일 메뉴' })).not.toBeInTheDocument())
    expect(window.location.pathname).toBe('/projects/observed-upland/overview')
  }, 15_000)

  it('StrictMode에서도 서랍을 열면 뒤로 가기 한 번으로 닫힌다', async () => {
    mockObservedApi()
    window.history.replaceState({}, '', '/home')
    render(<StrictMode><App /></StrictMode>)
    const trigger = await screen.findByRole('button', { name: '메뉴 열기' })
    trigger.focus()
    fireEvent.click(trigger)
    await screen.findByRole('dialog', { name: '모바일 메뉴' })
    window.history.back()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '모바일 메뉴' })).not.toBeInTheDocument())
    expect(window.location.pathname).toBe('/home')
    await waitFor(() => expect(document.activeElement).toBe(trigger))
  }, 15_000)

  it('휴대폰 서랍의 프로젝트 메뉴에서 확인 창을 열어도 서랍을 유지하고 뒤로 가기는 확인 창부터 닫는다', async () => {
    mockObservedApi()
    window.history.replaceState({}, '', '/new')
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: /전국 유기농 밭 연구자료로 시작/ }))
    await screen.findByRole('heading', { name: '개요', level: 1 })
    fireEvent.click(screen.getByRole('button', { name: '메뉴 열기' }))
    const drawer = await screen.findByRole('dialog', { name: '모바일 메뉴' })
    fireEvent.click(within(drawer).getByRole('button', { name: /전국 유기농 밭 연구자료 분석 메뉴/ }))
    fireEvent.click(await within(drawer).findByRole('menuitem', { name: '프로젝트 삭제' }))
    expect(await screen.findByRole('dialog', { name: /프로젝트를 삭제할까요/ })).toBeInTheDocument()
    window.history.back()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /프로젝트를 삭제할까요/ })).not.toBeInTheDocument())
    expect(screen.getByRole('dialog', { name: '모바일 메뉴' })).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '모바일 메뉴' })).not.toBeInTheDocument())
  })

  it('runs interactive PCA-MDS on the indicator matrix, then shows regional sensitivity', async () => {
    let stabilityRequest: {
      columns?: unknown[]
      cluster_index?: unknown[]
      retention?: string
      manual_components?: number
    } | undefined
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = String(input)
      if (url.endsWith('/health/live')) return jsonResponse(localRuntimeResponse)
      if (url.endsWith('/api/v1/research/observed-upland')) return jsonResponse(observedResponse())
      if (url.endsWith('/distribution-fields-v0.1.json')) return jsonResponse(distFieldsArtifact)
      if (url.endsWith('/api/v1/compute/mds')) {
        stabilityRequest = JSON.parse(String(init?.body)) as typeof stabilityRequest
        const indicatorCount = stabilityRequest?.columns?.length ?? 0
        return jsonResponse({
          stability: {
            iterations: 1000,
            completed: 1000,
            cluster_count: 93,
            largest_cluster: 82,
            selection_frequency: Array(indicatorCount).fill(0.5),
            selection_ci_low: Array(indicatorCount).fill(0.45),
            selection_ci_high: Array(indicatorCount).fill(0.55),
            jaccard_median: 0.5,
            jaccard_p05: 0.2,
            retained_median: 6,
            warnings: [],
          },
        })
      }
      return jsonResponse({ detail: 'not found' }, false, 404)
    })
    window.history.replaceState({}, '', '/projects/observed-upland/indicators')
    render(<App />)

    expect(await screen.findByRole('heading', { name: '2 대표지표 선발' })).toBeInTheDocument()
    // interactive: PCA/RMDS는 사전 중복 제외 계약을 적용한 21개 지표만 사용한다.
    expect(screen.getByText(/공극률은 다른 지표와의 상관이 매우 높아\(\|r\| ≥ 0\.95\) 제외하고 21개로 계산합니다/)).toBeInTheDocument()
    // 새 프로젝트 기본은 병렬분석 95% — 임계값을 구하는 동안은 계산 중 표시, 그다음 5성분(Kaiser는 6)
    expect(await screen.findByRole('heading', { name: '주성분 · 유지 5개' }, { timeout: 15_000 })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '선발 대표지표 · 5개' })).toBeInTheDocument()
    expect(within(screen.getByRole('group', { name: '주성분 수 결정' })).getByRole('button', { name: '병렬분석' })).toHaveAttribute('aria-pressed', 'true')
    const loadings = screen.getByRole('region', { name: '성분 적재량' })
    expect(within(loadings).queryByRole('rowheader', { name: '공극률' })).not.toBeInTheDocument()
    expect(within(loadings).getByRole('rowheader', { name: '용적밀도' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '상관 네트워크' })).toBeInTheDocument()
    expect(screen.getByText(/선발 대표지표/)).toBeInTheDocument()
    expect(screen.getByText('PCA 설정')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /이 대표지표를 SHI에 적용/ })).toBeDisabled()

    const retention = screen.getByRole('group', { name: '주성분 수 결정' })
    fireEvent.click(within(retention).getByRole('button', { name: '직접 지정' }))
    fireEvent.change(screen.getByRole('slider', { name: '유지할 주성분 수' }), { target: { value: '3' } })
    expect(screen.getByRole('heading', { name: '주성분 · 유지 3개' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '선발 대표지표 · 3개' })).toBeInTheDocument()

    fireEvent.click(within(retention).getByRole('button', { name: 'Kaiser 자동' }))
    expect(screen.getByRole('heading', { name: '주성분 · 유지 6개' })).toBeInTheDocument()
    fireEvent.click(within(retention).getByRole('button', { name: '직접 지정' }))
    expect(screen.getByRole('heading', { name: '주성분 · 유지 3개' })).toBeInTheDocument()

    // 안정성은 설정이 멈추면 저절로 계산된다(11-13) — 지금 설정(직접 지정 3개)으로 요청이 나갈 때까지 기다린다.
    await waitFor(() => expect(stabilityRequest?.manual_components).toBe(3), { timeout: 5000 })
    expect(stabilityRequest?.columns).toHaveLength(21)
    expect(stabilityRequest?.cluster_index).toHaveLength(814)
    expect(stabilityRequest?.retention).toBe('manual')
    expect(stabilityRequest?.manual_components).toBe(3)
    expect(await screen.findByLabelText('안정성 요약')).toBeInTheDocument()
    // 대표지표 칩마다 재선발 비율이 붙는다
    expect(await screen.findAllByText(/^안정성 \d+%$/)).not.toHaveLength(0)

    fireEvent.change(screen.getByRole('slider', { name: '유지할 주성분 수' }), { target: { value: '4' } })
    expect(screen.queryByLabelText('안정성 요약')).not.toBeInTheDocument()

    window.history.pushState({}, '', '/projects/observed-upland/regions')
    window.dispatchEvent(new PopStateEvent('popstate'))
    expect(await screen.findByRole('heading', { name: '권역 자료', level: 1 })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '지표별 권역 효과크기' })).toBeInTheDocument()
  })

  it('passes the selected SHI weighting method from indicator selection to integration', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.endsWith('/health/live')) return jsonResponse(localRuntimeResponse)
      if (url.endsWith('/api/v1/research/observed-upland')) return jsonResponse(observedResponse())
      if (url.endsWith('/distribution-fields-v0.1.json')) return jsonResponse(distFieldsArtifact)
      if (url.endsWith('/shi-fields-v0.1.json')) return jsonResponse(shiFieldsArtifact)
      return jsonResponse({ detail: 'not found' }, false, 404)
    })
    window.localStorage.setItem('soil.prep.v1', JSON.stringify({
      ph: { outlier: 'trim1', transform: 'none' },
    }))
    window.history.replaceState({}, '', '/projects/observed-upland/indicators')
    render(<App />)

    await screen.findByRole('heading', { name: '2 대표지표 선발' })
    const retention = screen.getByRole('group', { name: '주성분 수 결정' })
    fireEvent.click(within(retention).getByRole('button', { name: '직접 지정' }))
    fireEvent.change(screen.getByRole('slider', { name: '유지할 주성분 수' }), { target: { value: '3' } })
    // 가중치는 4 가중·통합에서만 고른다(2단계에는 가중치 선택이 없다)
    expect(screen.queryByRole('group', { name: '가중치 방법' })).not.toBeInTheDocument()

    const applyButton = screen.getByRole('button', { name: /이 대표지표를 SHI에 적용/ })
    expect(applyButton).toBeEnabled()
    fireEvent.click(applyButton)
    expect(await screen.findByRole('heading', { name: '3 점수화' })).toBeInTheDocument()
    expect(await screen.findByRole('status')).toHaveTextContent('대표지표')

    window.history.pushState({}, '', '/projects/observed-upland/integration')
    window.dispatchEvent(new PopStateEvent('popstate'))
    expect(await screen.findByRole('heading', { name: '4 가중·통합' })).toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('group', { name: '가중치' })).getByRole('button', { name: '영역균형' }))
    expect(within(screen.getByRole('group', { name: '가중치' })).getByRole('button', {
      name: '영역균형',
      pressed: true,
    })).toBeInTheDocument()
    // 저장 단추는 5 검증·저장 하나뿐이다
    expect(screen.queryByRole('button', { name: /현재 설정 저장/ })).not.toBeInTheDocument()
    window.history.pushState({}, '', '/projects/observed-upland/validation')
    window.dispatchEvent(new PopStateEvent('popstate'))
    expect(await screen.findByRole('heading', { name: '5 검증·저장' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /점검 후 평가체계 저장/ }))
    await waitFor(() => expect(window.localStorage.getItem('shi.frameworks.v2')).not.toBeNull())
    const frameworks = JSON.parse(window.localStorage.getItem('shi.frameworks.v2') ?? '[]') as {
      schemaVersion: string
      sourceSha256: string
      settings: { weighting: string }
      appliedMds: { provenance: {
        methodKey: string
        artifactSha256: string
        sourceSha256: string
        inputMode: string
        preprocessing: { key: string; requestedOutlier: string; outlier: string }[]
        pca: { retainedComponents: number }
      } }
    }[]
    expect(frameworks[0].schemaVersion).toBe('shi-framework-v2')
    expect(frameworks[0].settings.weighting).toBe('domain_balanced')
    expect(frameworks[0].sourceSha256).toBe(shiFieldsArtifact.source_sha256)
    expect(frameworks[0].appliedMds.provenance.methodKey).toBe('pca')
    expect(frameworks[0].appliedMds.provenance.artifactSha256).toBe(distFieldsArtifact.content_sha256)
    expect(frameworks[0].appliedMds.provenance.sourceSha256).toBe(distFieldsArtifact.source_sha256)
    expect(frameworks[0].appliedMds.provenance.inputMode).toBe('preprocessed')
    expect(frameworks[0].appliedMds.provenance.preprocessing).toEqual([
      expect.objectContaining({ key: 'ph', requestedOutlier: 'trim1', outlier: 'winsor1' }),
    ])
    expect(frameworks[0].appliedMds.provenance.pca.retainedComponents).toBe(3)

    window.history.pushState({}, '', '/projects/observed-upland/indicators')
    window.dispatchEvent(new PopStateEvent('popstate'))
    expect(await screen.findByRole('heading', { name: '주성분 · 유지 3개' })).toBeInTheDocument()
    expect(within(screen.getByRole('group', { name: '주성분 수 결정' })).getByRole('button', {
      name: '직접 지정',
      pressed: true,
    })).toBeInTheDocument()

    fireEvent.click(within(screen.getByRole('group', { name: '주성분 수 결정' })).getByRole('button', { name: 'Kaiser 자동' }))
    expect(screen.getByRole('heading', { name: '주성분 · 유지 6개' })).toBeInTheDocument()
    window.history.pushState({}, '', '/projects/observed-upland/validation')
    window.dispatchEvent(new PopStateEvent('popstate'))
    expect(await screen.findByRole('heading', { name: '5 검증·저장' })).toBeInTheDocument()
    window.localStorage.setItem('soil.mds.method.upland.v1', 'eo')
    window.localStorage.setItem('soil.mds.input-mode.upland.v1', 'raw')
    window.localStorage.setItem('soil.prep.v1', JSON.stringify({ ec: { outlier: 'winsor5', transform: 'none' } }))
    fireEvent.click(screen.getByRole('button', { name: /불러오기/ }))
    expect(window.localStorage.getItem('soil.mds.method.upland.v1')).toBe('pca')
    expect(window.localStorage.getItem('soil.mds.input-mode.upland.v1')).toBe('preprocessed')
    expect(JSON.parse(String(window.localStorage.getItem('soil.prep.v1')))).toEqual({
      ph: { outlier: 'trim1', transform: 'none' },
    })
    window.history.pushState({}, '', '/projects/observed-upland/indicators')
    window.dispatchEvent(new PopStateEvent('popstate'))
    expect(await screen.findByRole('heading', { name: '주성분 · 유지 3개' })).toBeInTheDocument()
  })

  it('hands off PCA provenance and representative-component variance weights', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.endsWith('/health/live')) return jsonResponse(localRuntimeResponse)
      if (url.endsWith('/api/v1/research/observed-upland')) return jsonResponse(observedResponse())
      if (url.endsWith('/distribution-fields-v0.1.json')) return jsonResponse(distFieldsArtifact)
      if (url.endsWith('/shi-fields-v0.1.json')) return jsonResponse(shiFieldsArtifact)
      return jsonResponse({ detail: 'not found' }, false, 404)
    })
    window.history.replaceState({}, '', '/projects/observed-upland/indicators')
    render(<App />)

    await screen.findByRole('heading', { name: '2 대표지표 선발' })
    fireEvent.click(within(screen.getByRole('group', { name: '주성분 수 결정' })).getByRole('button', { name: '직접 지정' }))
    fireEvent.change(screen.getByRole('slider', { name: '유지할 주성분 수' }), { target: { value: '7' } })

    fireEvent.click(screen.getByRole('button', { name: /이 대표지표를 SHI에 적용/ }))
    expect(await screen.findByRole('heading', { name: '3 점수화' })).toBeInTheDocument()

    await waitFor(() => expect(window.localStorage.getItem('soil.working.v2')).not.toBeNull())
    const saved = JSON.parse(String(window.localStorage.getItem('soil.working.v2'))) as {
      settings: { weightOverrides: { variance_ratio: number[] } }
      appliedMds: {
        provenance: {
          methodKey: string
          pca: { retainedComponents: number; selectedComponents: { key: string; component: number }[]; varianceRatios: number[] }
        }
      }
    }
    expect(saved.appliedMds.provenance.methodKey).toBe('pca')
    expect(saved.appliedMds.provenance.pca.retainedComponents).toBe(7)
    // PCA로 선발했으니 4 가중·통합에서 분산비율을 고를 수 있다
    window.history.pushState({}, '', '/projects/observed-upland/integration')
    window.dispatchEvent(new PopStateEvent('popstate'))
    expect(await screen.findByRole('heading', { name: '4 가중·통합' })).toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('group', { name: '가중치' })).getByRole('button', { name: '분산비율' }))
    expect(screen.getByText(/탐색적 민감도 분석/)).toBeInTheDocument()
    const shiKeys = shiFieldsArtifact.indicators.map((indicator) => indicator.key)
    saved.appliedMds.provenance.pca.selectedComponents.forEach(({ key, component }) => {
      expect(saved.settings.weightOverrides.variance_ratio[shiKeys.indexOf(key)])
        .toBeCloseTo(saved.appliedMds.provenance.pca.varianceRatios[component], 12)
    })
  })

  it('disables PCA-only weighting choices for non-PCA selection methods', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.endsWith('/health/live')) return jsonResponse(localRuntimeResponse)
      if (url.endsWith('/api/v1/research/observed-upland')) return jsonResponse(observedResponse())
      if (url.endsWith('/distribution-fields-v0.1.json')) return jsonResponse(distFieldsArtifact)
      if (url.endsWith('/shi-fields-v0.1.json')) return jsonResponse(shiFieldsArtifact)
      return jsonResponse({ detail: 'not found' }, false, 404)
    })
    window.history.replaceState({}, '', '/projects/observed-upland/indicators')
    render(<App />)

    await screen.findByRole('heading', { name: '2 대표지표 선발' })
    fireEvent.click(screen.getByRole('button', { name: '직접 고르기' }))
    expect(screen.queryByRole('group', { name: '가중치 방법' })).not.toBeInTheDocument()
    // PCA 선발 정보가 없으면 4 가중·통합에서 공통성·분산비율을 고를 수 없다
    window.history.pushState({}, '', '/projects/observed-upland/integration')
    window.dispatchEvent(new PopStateEvent('popstate'))
    expect(await screen.findByRole('heading', { name: '4 가중·통합' })).toBeInTheDocument()
    const weighting = screen.getByRole('group', { name: '가중치' })
    expect(within(weighting).getByRole('button', { name: '공통성' })).toBeDisabled()
    expect(within(weighting).getByRole('button', { name: '분산비율' })).toBeDisabled()
    expect(screen.getByText(/공통성·분산비율은 PCA-MDS 선발 체계에서만/)).toBeInTheDocument()
    // 선발 지표로 다시 하는 PCA 가중은 어떤 선발 방법에서도 고를 수 있다
    expect(within(weighting).getByRole('button', { name: 'PCA 가중' })).toBeEnabled()
  })

  it('announces that legacy v1 frameworks are isolated from v2 calculations', async () => {
    window.localStorage.setItem('shi.frameworks.v1', JSON.stringify([{
      id: 'legacy', name: '이전 영역균형', settings: { weighting: 'domain_balanced' },
    }]))
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.endsWith('/health/live')) return jsonResponse(localRuntimeResponse)
      if (url.endsWith('/api/v1/research/observed-upland')) return jsonResponse(observedResponse())
      if (url.endsWith('/shi-fields-v0.1.json')) return jsonResponse(shiFieldsArtifact)
      return jsonResponse({ detail: 'not found' }, false, 404)
    })
    window.history.replaceState({}, '', '/projects/observed-upland/validation')
    render(<App />)

    expect(await screen.findByRole('heading', { name: '5 검증·저장' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(/이전 계산 규칙으로 저장된 평가체계/)
  })

  it('offers the four paper MDS methods and switches to each analysis view', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.endsWith('/health/live')) return jsonResponse(localRuntimeResponse)
      if (url.endsWith('/api/v1/research/observed-upland')) return jsonResponse(observedResponse())
      if (url.endsWith('/distribution-fields-v0.1.json')) return jsonResponse(distFieldsArtifact)
      return jsonResponse({ detail: 'not found' }, false, 404)
    })
    window.history.replaceState({}, '', '/projects/observed-upland/indicators')
    render(<App />)
    await screen.findByRole('heading', { name: '2 대표지표 선발' })

    // RMDS: domain-stratified PCA
    fireEvent.click(screen.getByRole('button', { name: '영역층화(RMDS)' }))
    expect(await screen.findByText('영역층화 PCA 설정')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '물리성 · 지표 4개' })).toBeInTheDocument()
    // NA: network eigenvector centrality
    fireEvent.click(screen.getByRole('button', { name: '네트워크 중심성(NA)' }))
    expect(await screen.findByText('네트워크 중심성 설정')).toBeInTheDocument()
    expect(screen.getByText('지표별 고유벡터 중심성')).toBeInTheDocument()
    // EO: expert / literature designation
    // EO-MDS: 정해 둔 세트를 그대로 보여 주고 바로 적용한다
    fireEvent.click(screen.getByRole('button', { name: 'EO-MDS' }))
    expect(await screen.findByRole('heading', { name: 'EO-MDS 지표 · 10개' })).toBeInTheDocument()
    expect(screen.getByText(/대표지표만 정합니다/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /이 대표지표를 SHI에 적용 \(10개\)/ })).toBeInTheDocument()
    // 직접 고르기: 자유롭게 고르고, EO-MDS를 출발점으로 쓸 수 있다
    fireEvent.click(screen.getByRole('button', { name: '직접 고르기' }))
    expect(await screen.findByRole('heading', { name: '직접 고르기' })).toBeInTheDocument()
    expect(screen.getByText(/고른 대표지표/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /EO-MDS에서 시작/ }))
    expect(screen.getByRole('heading', { name: '고른 대표지표 · 10개' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /EO-MDS에서 시작/ })).toBeDisabled()
    fireEvent.click(screen.getAllByRole('checkbox', { name: 'pH' })[0])
    expect(screen.getByRole('heading', { name: '고른 대표지표 · 9개' })).toBeInTheDocument()
  })

  it('serves the paddy project with its own snapshot + artifact and keeps land use read-only', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.endsWith('/health/live')) return jsonResponse(localRuntimeResponse)
      if (url.endsWith('/api/v1/research/observed-upland')) return jsonResponse(observedResponse())
      if (url.endsWith('/observed-snapshot-paddy-v0.1.json')) return jsonResponse(observedPaddySnapshot)
      if (url.endsWith('/shi-fields-paddy-v0.1.json')) return jsonResponse(shiFieldsArtifact)
      if (url.endsWith('/shi-fields-v0.1.json')) return jsonResponse(shiFieldsArtifact)
      return jsonResponse({ detail: 'not found' }, false, 404)
    })
    window.history.replaceState({}, '', '/projects/observed-paddy/integration')
    render(<App />)

    expect(await screen.findByRole('heading', { name: '4 가중·통합' })).toBeInTheDocument()
    // 논 셸은 논 관측 스냅샷과 논 SHI 아티팩트를 읽는다(밭 API·밭 스냅샷은 읽지 않는다)
    const urls = fetchMock.mock.calls.map(([input]) => String(input))
    expect(urls.some((url) => url.endsWith('/observed-snapshot-paddy-v0.1.json'))).toBe(true)
    expect(urls.some((url) => url.endsWith('/shi-fields-paddy-v0.1.json'))).toBe(true)
    expect(urls.some((url) => url.endsWith('/api/v1/research/observed-upland'))).toBe(false)
    expect(urls.some((url) => url.endsWith('/observed-snapshot-public-v0.1.json'))).toBe(false)
    // 논·밭은 프로젝트 데이터가 정하므로 분석 화면에서 수동 전환하지 않는다.
    expect(screen.queryByRole('group', { name: '작목 체계' })).not.toBeInTheDocument()
    const headerDataset = within(screen.getByRole('banner')).getByText('논 · 완전사례 799')
    expect(headerDataset).toHaveAttribute('title', '논 · 제공 자료 · 완전사례 799')
    expect(within(screen.getByLabelText('사이드바')).getByRole('link', { name: /^모든 프로젝트/ })).toHaveAttribute('href', '/home')
  })

  it('serves the paddy entry page from its own observed snapshot, showing snapshot-only menus', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.endsWith('/health/live')) return jsonResponse(localRuntimeResponse)
      if (url.endsWith('/observed-snapshot-paddy-v0.1.json')) return jsonResponse(observedPaddySnapshot)
      if (url.endsWith('/shi-fields-paddy-v0.1.json')) return jsonResponse(shiFieldsArtifact)
      return jsonResponse({ detail: 'not found' }, false, 404)
    })
    window.history.replaceState({}, '', '/projects/observed-paddy')
    render(<App />)

    expect(await screen.findByRole('heading', { name: '개요', level: 1 })).toBeInTheDocument()
    const headerDataset = within(screen.getByRole('banner')).getByText('논 · 완전사례 799')
    expect(headerDataset).toHaveAttribute('title', '논 · 제공 자료 · 완전사례 799')
    // 논도 관측 스냅샷을 갖추었으니 참고 묶음에 권역 자료가 보인다
    const navigation = screen.getByRole('navigation', { name: '프로젝트 단계' })
    expect(within(navigation).getByRole('link', { name: /자료 확인/ })).toBeInTheDocument()
    expect(within(navigation).getByRole('link', { name: '권역 자료' })).toBeInTheDocument()
    // 계산 방법·문헌 근거는 홈 사이드바 '참고'에 있다(이 프로젝트 안 주소로 열어 단계 줄이 남는다)
    const sideMenu = within(screen.getByLabelText('사이드바')).getByRole('navigation', { name: '전체 메뉴' })
    expect(within(sideMenu).getByRole('link', { name: '문헌 근거·Q&A' })).toHaveAttribute('href', '/projects/observed-paddy/evidence')
    expect(within(sideMenu).getByRole('link', { name: '계산 방법' })).toHaveAttribute('href', '/projects/observed-paddy/methods')
  })

  it('renders the paddy data & regions pages without privacy-disclosure copy', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.endsWith('/health/live')) return jsonResponse(localRuntimeResponse)
      if (url.endsWith('/observed-snapshot-paddy-v0.1.json')) return jsonResponse(observedPaddySnapshot)
      if (url.endsWith('/shi-fields-paddy-v0.1.json')) return jsonResponse(shiFieldsArtifact)
      return jsonResponse({ detail: 'not found' }, false, 404)
    })
    window.history.replaceState({}, '', '/projects/observed-paddy/data')
    render(<App />)

    expect(await screen.findByRole('heading', { name: '0 자료 확인' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /다음: 1 분포·전처리/ })).toHaveAttribute('href', '/projects/observed-paddy/distribution')
    // EC 부분 측정 제외 사유가 QC 항목으로 노출된다
    expect(screen.getByText('EC 부분 측정')).toBeInTheDocument()
    // 화면 카피 규칙: 개인정보 비공개를 광고하는 문구를 화면에 쓰지 않는다(시군 집계 null은 무표기)
    expect(screen.queryByText(/비식별|주소·GPS/)).toBeNull()

    window.history.pushState({}, '', '/projects/observed-paddy/regions')
    window.dispatchEvent(new PopStateEvent('popstate'))
    expect(await screen.findByRole('heading', { name: '권역 자료', level: 1 })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '지표별 권역 효과크기' })).toBeInTheDocument()
  })

  it('carries ① preprocessing into the ② analysis input, with a raw-values toggle', async () => {
    window.localStorage.setItem('soil.prep.v1', JSON.stringify({ soil_hardness: { outlier: 'trim5', transform: 'log' } }))
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.endsWith('/health/live')) return jsonResponse(localRuntimeResponse)
      if (url.endsWith('/api/v1/research/observed-upland')) return jsonResponse(observedResponse())
      if (url.endsWith('/distribution-fields-v0.1.json')) return jsonResponse(distFieldsArtifact)
      if (url.endsWith('/api/v1/compute/mds')) {
        return jsonResponse({
          stability: {
            iterations: 1000,
            completed: 1000,
            cluster_count: 93,
            largest_cluster: 82,
            selection_frequency: Array(21).fill(0.5),
            selection_ci_low: Array(21).fill(0.45),
            selection_ci_high: Array(21).fill(0.55),
            jaccard_median: 0.5,
            jaccard_p05: 0.2,
            retained_median: 6,
            warnings: [],
          },
        })
      }
      return jsonResponse({ detail: 'not found' }, false, 404)
    })
    window.history.replaceState({}, '', '/projects/observed-upland/indicators')
    render(<App />)
    await screen.findByRole('heading', { name: '2 대표지표 선발' })

    // the banner names the applied prep and the trim→winsor substitution
    expect(await screen.findByText(/1단계 전처리 적용 중/)).toBeInTheDocument()
    expect(screen.getByText(/절사 1건은 행 정렬을 위해 윈저로 대체/)).toBeInTheDocument()

    expect(await screen.findByLabelText('안정성 요약', undefined, { timeout: 5000 })).toBeInTheDocument()

    // the toggle switches the analysis input back to raw values and returns; stale stability is cleared
    fireEvent.click(screen.getByRole('button', { name: '원값으로 보기' }))
    expect(await screen.findByText(/원값 기준/)).toBeInTheDocument()
    expect(screen.queryByLabelText('안정성 요약')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '1단계 전처리 적용' }))
    expect(await screen.findByText(/1단계 전처리 적용 중/)).toBeInTheDocument()
  })

  it('원값으로 되돌려도 열린 전처리 조정 패널을 유지한다', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.endsWith('/health/live')) return jsonResponse(localRuntimeResponse)
      if (url.endsWith('/api/v1/research/observed-upland')) return jsonResponse(observedResponse())
      if (url.endsWith('/distribution-fields-v0.1.json')) return jsonResponse(distFieldsArtifact)
      return jsonResponse({ detail: 'not found' }, false, 404)
    })
    window.history.replaceState({}, '', '/projects/observed-upland/distribution')
    render(<App />)
    await screen.findByRole('heading', { name: '1 분포·전처리' })
    const details = await screen.findAllByText('전처리 조정')
    const panel = details[0].closest('details')!
    fireEvent.click(panel.querySelector('summary')!)
    expect(panel).toHaveAttribute('open')
    const group = within(panel as HTMLElement).getByRole('group', { name: /이상치 처리/ })
    fireEvent.click(within(group).getByRole('button', { name: '윈저 1%' }))
    fireEvent.click(within(group).getByRole('button', { name: '안 함' }))
    expect(panel).toHaveAttribute('open')
    expect(panel).toHaveTextContent('원값')
  }, 15_000)

  it('2단계에서 전처리 변경 경고와 현재 전처리로 다시 선발 동작을 제공한다', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.endsWith('/health/live')) return jsonResponse(localRuntimeResponse)
      if (url.endsWith('/api/v1/research/observed-upland')) return jsonResponse(observedResponse())
      if (url.endsWith('/distribution-fields-v0.1.json')) return jsonResponse(distFieldsArtifact)
      if (url.endsWith('/shi-fields-v0.1.json')) return jsonResponse(shiFieldsArtifact)
      return jsonResponse({ detail: 'not found' }, false, 404)
    })
    window.history.replaceState({}, '', '/projects/observed-upland/indicators')
    render(<App />)
    await screen.findByRole('heading', { name: '2 대표지표 선발' })
    fireEvent.click(await screen.findByRole('button', { name: /이 대표지표를 SHI에 적용/ }, { timeout: 12000 }))
    await screen.findByRole('heading', { name: '3 점수화' })
    window.localStorage.setItem('soil.prep.v1', JSON.stringify({ ph: { outlier: 'winsor1', transform: 'none' } }))
    window.history.pushState({}, '', '/projects/observed-upland/indicators')
    window.dispatchEvent(new PopStateEvent('popstate'))
    await screen.findByRole('heading', { name: '2 대표지표 선발' })
    const banner = await screen.findByRole('alert', { name: '선발 전처리 바뀜' })
    expect(banner).toHaveTextContent('선발 뒤 1단계 전처리가 바뀌었습니다')
    fireEvent.click(within(banner).getByRole('button', { name: '지금 전처리로 다시 선발' }))
    await waitFor(() => expect(screen.queryByRole('alert', { name: '선발 전처리 바뀜' })).not.toBeInTheDocument())
  }, 15_000)

  it('carries an MDS selection from the MDS page into the SHI tool, and restores', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.endsWith('/health/live')) return jsonResponse(localRuntimeResponse)
      if (url.endsWith('/api/v1/research/observed-upland')) return jsonResponse(observedResponse())
      if (url.endsWith('/distribution-fields-v0.1.json')) return jsonResponse(distFieldsArtifact)
      if (url.endsWith('/shi-fields-v0.1.json')) return jsonResponse(shiFieldsArtifact)
      return jsonResponse({ detail: 'not found' }, false, 404)
    })
    window.history.replaceState({}, '', '/projects/observed-upland/indicators')
    render(<App />)
    await screen.findByRole('heading', { name: '2 대표지표 선발' })

    // apply the (default) PCA-MDS selection → hands off to the SHI tool
    fireEvent.click(screen.getByRole('button', { name: /이 대표지표를 SHI에 적용/ }))
    expect(await screen.findByRole('heading', { name: '3 점수화' })).toBeInTheDocument()
    // a banner names the method, and the SHI selection is reduced (not all 21 indicators)
    expect(await screen.findByText(/PCA-MDS/)).toBeInTheDocument()
    expect(screen.getByText(/대표지표 .* 적용/)).toBeInTheDocument()
    expect(screen.queryByText('지표 선택 · 점수 (21/21)')).toBeNull()

    // restore brings every indicator back
    fireEvent.click(screen.getByRole('button', { name: '전체 지표로 되돌리기' }))
    expect(await screen.findByText('지표 선택 · 점수 (21/21)')).toBeInTheDocument()
  })

  it('runs the ③ AICc scoring-function selection on demand', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.endsWith('/health/live')) return jsonResponse(localRuntimeResponse)
      if (url.endsWith('/api/v1/research/observed-upland')) return jsonResponse(observedResponse())
      if (url.endsWith('/shi-fields-v0.1.json')) return jsonResponse(shiFieldsArtifact)
      return jsonResponse({ detail: 'not found' }, false, 404)
    })
    window.history.replaceState({}, '', '/projects/observed-upland/scoring')
    render(<App />)
    await screen.findByRole('heading', { name: '3 점수화' })
    expect(screen.queryByRole('region', { name: '함수 자동선발 결과' })).not.toBeInTheDocument()

    // the selection is computed lazily on demand
    fireEvent.click(screen.getByRole('button', { name: '함수 자동선발 실행' }))
    expect(await screen.findByText(/최다 선택 함수/, {}, { timeout: 12000 })).toBeInTheDocument()
    // a ranked table appears with the AICc winner per indicator
    expect(screen.getByRole('columnheader', { name: '최적 함수' })).toBeInTheDocument()

    // applying it as the scoring function (fits already computed, so this is instant)
    fireEvent.click(screen.getByRole('button', { name: 'AICc 자동' }))
    expect(await screen.findByRole('button', { name: 'AICc 자동', pressed: true })).toBeInTheDocument()
  }, 20000)

  it('renders the interactive SHI tool that recomputes from the per-field score matrix', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.endsWith('/health/live')) return jsonResponse(localRuntimeResponse)
      if (url.endsWith('/api/v1/research/observed-upland')) return jsonResponse(observedResponse())
      if (url.endsWith('/shi-provisional-v0.1.json')) return jsonResponse(shiArtifact)
      if (url.endsWith('/shi-fields-v0.1.json')) return jsonResponse(shiFieldsArtifact)
      return jsonResponse({ detail: 'not found' }, false, 404)
    })
    window.history.replaceState({}, '', '/projects/observed-upland/integration')
    render(<App />)

    expect(await screen.findByRole('heading', { name: '4 가중·통합' })).toBeInTheDocument()
    // the default method reproduces the provisional index (mean 53.8, v0.2)
    expect(screen.getByText('전체 SHI')).toBeInTheDocument()
    expect(screen.getAllByText('53.8').length).toBeGreaterThan(0)
    // the method is adjustable, not a fixed read-out
    expect(screen.getByText('가중·통합 설정')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Nemerow' })).toBeInTheDocument()
    expect(screen.getAllByText('보통').length).toBeGreaterThan(0)
  })

  it('switches one indicator to its own scoring function from the card, with density dots drawn', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.endsWith('/health/live')) return jsonResponse(localRuntimeResponse)
      if (url.endsWith('/api/v1/research/observed-upland')) return jsonResponse(observedResponse())
      if (url.endsWith('/shi-fields-v0.1.json')) return jsonResponse(shiFieldsArtifact)
      return jsonResponse({ detail: 'not found' }, false, 404)
    })
    window.history.replaceState({}, '', '/projects/observed-upland/scoring')
    render(<App />)
    await screen.findByRole('heading', { name: '3 점수화' })

    // every curve card carries the observed fields as a density-dot layer
    const dotLayers = document.querySelectorAll('.scoring-curve__dots')
    expect(dotLayers.length).toBeGreaterThan(0)
    expect(dotLayers[0].getAttribute('d')).toContain('M')

    // the card-level select (next to the score chip) overrides the global family
    const selects = screen.getAllByRole('combobox', { name: /점수 함수$/ })
    expect(selects.length).toBeGreaterThan(0)
    fireEvent.change(selects[0], { target: { value: 'cnd' } })
    expect(await screen.findByText(/개별 지정한 1개/)).toBeInTheDocument()
    expect(screen.getAllByText(/^(상향|하향|최적범위) CND$/).length).toBeGreaterThan(0)

    // returning to 전역 clears the override and the hint
    fireEvent.change(selects[0], { target: { value: 'global' } })
    expect(screen.queryByText(/개별 지정한/)).toBeNull()
  })

  it('annotates each curve y-axis with the five grade bands, tracking the live cuts', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url.endsWith('/health/live')) return jsonResponse(localRuntimeResponse)
      if (url.endsWith('/api/v1/research/observed-upland')) return jsonResponse(observedResponse())
      if (url.endsWith('/shi-fields-v0.1.json')) return jsonResponse(shiFieldsArtifact)
      return jsonResponse({ detail: 'not found' }, false, 404)
    })
    window.history.replaceState({}, '', '/projects/observed-upland/scoring')
    render(<App />)
    await screen.findByRole('heading', { name: '3 점수화' })

    const firstCurve = document.querySelector('.scoring-curve')!
    const bands = firstCurve.querySelectorAll('.scoring-curve__grade')
    expect(bands).toHaveLength(5)
    expect(firstCurve.querySelectorAll('.scoring-curve__gradeline')).toHaveLength(4)
    // y-axis ticks in 0–100 score at every grade boundary
    const ticks = [...firstCurve.querySelectorAll('.scoring-curve__tick')].map((t) => t.textContent)
    expect(ticks).toEqual(expect.arrayContaining(['0', '20', '40', '60', '80', '100']))

    // moving a grade cut on ④ (낮음 20→40) grows the bottom band back on ③ — the
    // working framework is shared across stage pages
    const beforeH = Number(bands[0].getAttribute('height'))
    fireEvent.click(screen.getAllByRole('link', { name: '가중·통합' })[0])
    await screen.findByRole('heading', { name: '4 가중·통합' })
    fireEvent.change(screen.getAllByLabelText('낮음 시작 점수')[0], { target: { value: '40' } })
    fireEvent.click(screen.getAllByRole('link', { name: /점수화/ })[0])
    await screen.findByRole('heading', { name: '3 점수화' })
    const after = document.querySelector('.scoring-curve')!.querySelectorAll('.scoring-curve__grade')
    expect(Number(after[0].getAttribute('height'))).toBeGreaterThan(beforeH)
  })

  it.each([
    [
      'domain frequency below an indicator frequency',
      (payload: ReturnType<typeof observedResponse>) => {
        payload.analysis.primary.bootstrap.domain_inclusion_frequency.physical = 0.7
      },
    ],
    [
      'domain frequency above the indicator union bound',
      (payload: ReturnType<typeof observedResponse>) => {
        payload.analysis.primary.bootstrap.domain_inclusion_frequency.physical = 0.9
      },
    ],
    [
      'non-UTC generation timestamp',
      (payload: ReturnType<typeof observedResponse>) => {
        payload.generated_at_utc = '2026-07-29T15:06:06+09:00'
      },
    ],
    [
      'QC rows inconsistent with complete-case exclusion',
      (payload: ReturnType<typeof observedResponse>) => {
        payload.qc.missing_measurement_rows = 0
      },
    ],
  ])('fails closed on %s', (_label, mutation) => {
    const payload = observedResponse()
    mutation(payload)

    expect(() => normalizeObservedResearch(payload)).toThrow(/관측 연구 API 계약이 올바르지 않습니다/)
  })

  it('fails closed when the aggregate response contains an unapproved row-level field', async () => {
    const payload = { ...observedResponse(), row_level_records: [{ row_id: 'not-allowed' }] }
    mockObservedApi(payload)
    window.history.replaceState({}, '', '/projects/observed-upland')
    render(<App />)

    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText(/관측 연구 API 계약이 올바르지 않습니다: root 필드/)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '대시보드' })).not.toBeInTheDocument()
  })

  it('does not expose the local workspace when the endpoint is absent', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      if (String(input).endsWith('/health/live')) return jsonResponse(localRuntimeResponse)
      return jsonResponse({ detail: 'not found' }, false, 404)
    })
    window.history.replaceState({}, '', '/projects/observed-upland')
    render(<App />)

    expect(await screen.findByRole('heading', { name: '제공 자료를 불러올 수 없습니다' })).toBeInTheDocument()
  })
})
