import { fireEvent, render, screen, within } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { normalizeObservedEvaluation } from '../observed/evaluation-normalize'
import distFieldsArtifact from '../../public/distribution-fields-v0.1.json'
import observedPublicSnapshot from '../../public/observed-snapshot-public-v0.1.json'
import shiFieldsArtifact from '../../public/shi-fields-v0.1.json'

const DOMAINS = ['physical', 'chemical', 'biological'] as const

function observedSnapshot() {
  const evidence = [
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
      ],
      metadata_limits: [{ field: 'sampling_year', status: 'provisional', detail: '채취연도 잠정' }],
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
      { gate_id: 'shi_scoring', label: 'SHI 점수화', status: 'locked', reason: '미확정', requirements: ['방향성 승인'] },
      { gate_id: 'management_comparison', label: '관리체계 비교', status: 'blocked', reason: '자료 없음', requirements: ['양식 보완'] },
      { gate_id: 'external_validation', label: '외부 타당화', status: 'pending', reason: '준거 없음', requirements: ['준거 확보'] },
      { gate_id: 'operational_publication', label: '운영 점수 공개', status: 'locked', reason: '탐색 단계', requirements: ['게이트 통과'] },
    ],
    downloads: { reports_available: false, management_template_available: false },
  }
}

function frameworkResponse() {
  const indicators = Array.from({ length: 21 }, (_, index) => ({
    reference_label: `지표${String(index + 1).padStart(2, '0')}`,
    domain: DOMAINS[index % 3],
    disposition: 'analysis_candidate',
    analysis_indicator_id: `ind_${String(index).padStart(2, '0')}`,
    rationale: '측정 타당성과 반복성이 확인된 분석 후보입니다.',
  }))
  indicators.push({
    reference_label: '공극률',
    domain: 'physical',
    disposition: 'excluded_redundancy',
    analysis_indicator_id: null,
    rationale: '용적밀도와 상관이 매우 높아 PCA 동시 투입에서 제외했습니다.',
  } as never)
  indicators.push({
    reference_label: '토성',
    domain: 'texture',
    disposition: 'context_only',
    analysis_indicator_id: null,
    rationale: '점수 후보가 아니라 층화·해석용 맥락 변수로 유지합니다.',
  } as never)
  return {
    schema_version: 'observed-upland-evaluation-framework-v0.1',
    generated_at_utc: '2026-07-30T10:00:00.000Z',
    confidentiality: 'private_local_aggregate',
    claim_type: 'exploratory_model_design',
    validation_level: 'exploratory',
    reference_source: {
      kind: 'reference_design_pdf',
      title: '유기농경지 밭 토양 건전성 평가체계',
      sha256: 'b'.repeat(64),
      author_metadata: '농촌진흥청 기획재정담당관실',
      pages: 1,
      interpretation_status: 'candidate_design_not_approved_evaluation_method',
      notes: '문헌·승인 기록이 문서에 없어 후보 설계안으로 취급합니다.',
    },
    base_snapshot: {
      snapshot_schema_version: 'observed-upland-site-snapshot-v0.1',
      source_sha256: 'a'.repeat(64),
      claim_type: 'exploratory_indicator_selection',
      candidate_indicator_count: 21,
      indicator_dictionary_sha256: 'c'.repeat(64),
    },
    indicator_candidates: {
      reference_candidate_count: 22,
      analysis_candidate_count: 21,
      steps: [
        { step_order: 1, label: '원 후보군', detail: '물리 5·화학 10·생물 7', input_count: 22, output_count: 22 },
        { step_order: 2, label: '중복 검토', detail: '용적밀도·공극률 중복으로 공극률 제외', input_count: 22, output_count: 21 },
        { step_order: 3, label: '분석 후보 확정', detail: '21개 분석 후보 고정', input_count: 21, output_count: 21 },
      ],
      indicators,
    },
    methods: [
      { method_id: 'pca_mds', name: 'PCA-MDS', family: 'mds_selection', status: 'exploratory_only', summary: '전체 지표 PCA로 대표지표를 탐색합니다.', formula_reference: '고유값>1, 최고 적재 10% 이내', provenance: '참고 PDF 단계2', caveats: ['적재량은 건강 중요도가 아님'] },
      { method_id: 'eo_mds', name: 'EO-MDS', family: 'mds_selection', status: 'insufficient_evidence', summary: '문헌·전문가 판단 기반 선발.', formula_reference: null, provenance: '참고 PDF 단계2', caveats: ['전문가 목록은 정답이 아님'] },
      { method_id: 'rmds_pca', name: 'RMDS-PCA', family: 'mds_selection', status: 'insufficient_evidence', summary: '영역별 층화 PCA.', formula_reference: null, provenance: '참고 PDF 단계2', caveats: ['이중 가중 위험'] },
      { method_id: 'network_mds', name: '네트워크 MDS', family: 'mds_selection', status: 'insufficient_evidence', summary: '공변량 네트워크 중심성.', formula_reference: null, provenance: '참고 PDF 단계2', caveats: ['중심성=중요도 아님'] },
      { method_id: 'linear_score', name: '선형 점수식', family: 'scoring', status: 'available', summary: '상·하향·최적범위형 선형 점수.', formula_reference: 'S=(x−a)/(b−a)·척도, clip', provenance: '통계 검토', caveats: ['0~1 vs 0~100 척도 명시 필요'] },
      { method_id: 'cnd_score', name: 'CND', family: 'scoring', status: 'insufficient_evidence', summary: '누적분포 기반 상대점수.', formula_reference: null, provenance: '참고 PDF 단계3', caveats: ['독립 기준분포 고정 전 절대평가 금지'] },
      { method_id: 'equal_weight', name: '등가 가중', family: 'weighting', status: 'available', summary: '모든 지표 동일 가중 baseline.', formula_reference: 'w_i=1/n', provenance: '통계 검토', caveats: ['비교 baseline'] },
      { method_id: 'commonality_weight', name: '공통성 가중', family: 'weighting', status: 'exploratory_only', summary: 'PCA 공통성 기반 가중.', formula_reference: null, provenance: '참고 PDF 단계4', caveats: ['표본 공분산 구조일 뿐'] },
      { method_id: 'additive_index', name: '단순가법', family: 'integration', status: 'available', summary: '가중 평균 통합 baseline.', formula_reference: 'Σ w_i·s_i', provenance: '통계 검토', caveats: ['순서 불변'] },
      { method_id: 'nemerow_index', name: 'Nemerow', family: 'integration', status: 'insufficient_evidence', summary: '최저점수 강조 통합.', formula_reference: '√((mean²+min²)/2)', provenance: '참고 PDF 단계4', caveats: ['최저점수·측정오차 민감', 'n 의존 척도'] },
      { method_id: 'area_index', name: '면적법', family: 'integration', status: 'blocked', summary: '레이더 면적 통합.', formula_reference: '0.5·sin(2π/n)·Σ s_i·s_{i+1}', provenance: '참고 PDF 단계4', caveats: ['지표 배열 순서 의존'] },
      { method_id: 'sensitivity_index_si', name: '권역 SI', family: 'comparison_diagnostic', status: 'blocked', summary: '권역 최대/최소 비.', formula_reference: 'max/min', provenance: '참고 PDF 단계5', caveats: ['최소값 근처에서 폭증'] },
      { method_id: 'mds_vs_tds_r2', name: 'MDS-vs-TDS R²', family: 'comparison_diagnostic', status: 'exploratory_only', summary: '축약 충실도 보조지표.', formula_reference: null, provenance: '참고 PDF 단계5', caveats: ['외부 타당도 아님'] },
      { method_id: 'grouped_nested_cv', name: 'Grouped nested CV', family: 'validation', status: 'insufficient_evidence', summary: '군집 보존 중첩 교차검증.', formula_reference: null, provenance: '게이트 문서', caveats: ['자료 확보 후 수행'] },
      { method_id: 'external_validation', name: '외부 타당화', family: 'validation', status: 'blocked', summary: '독립 준거 검증.', formula_reference: null, provenance: '게이트 문서', caveats: ['독립 준거 없음'] },
    ],
    stage_gates: [
      { stage_id: 'candidate_indicators', order: 1, label: '후보 지표', status: 'CONDITIONAL', summary: '데이터 사전·QC는 진행 가능.', unlock_requirements: ['22개 지표 사전 확정'] },
      { stage_id: 'representative_selection', order: 2, label: '대표지표 선발', status: 'CONDITIONAL', summary: 'PCA 탐색만 가능.', unlock_requirements: ['선발 안정성 사전 고정'] },
      { stage_id: 'indicator_scoring', order: 3, label: '지표 점수화', status: 'BLOCKED', summary: '방향·기준 미승인.', unlock_requirements: ['지표별 방향 승인'] },
      { stage_id: 'weighting_integration', order: 4, label: '가중·통합', status: 'BLOCKED', summary: '점수 명세 확정 전 차단.', unlock_requirements: ['baseline 승인'] },
      { stage_id: 'model_validation', order: 5, label: '모형 검증', status: 'BLOCKED', summary: '외부 준거 없음.', unlock_requirements: ['독립 외부 준거 확보'] },
    ],
    publication_gate: {
      status: 'locked',
      summary: '운영 점수·등급 공개 조건',
      unlock_requirements: ['외부 타당화 통과', '재식별 위험 검토'],
    },
    indicator_scoring_candidates: [
      {
        indicator_id: 'ph',
        display_name: '토양산도(pH)',
        domain: 'chemical',
        direction_candidate: 'optimum_range',
        curve_shape: 'optimum',
        reference_basis: 'rda_naas_standard',
        reference_low: 6.0,
        reference_high: 7.0,
        unit: '(1:5)',
        source_citation: 'RDA(2022) 작물별 비료사용처방(5차 개정본) · SMAF(Andrews 2004)',
        status: 'pending_expert_review',
        confirmation_required: true,
        note: '출처별 편차',
      },
      ...Array.from({ length: 20 }, (_, index) => ({
        indicator_id: `sind_${String(index).padStart(2, '0')}`,
        display_name: `점수후보${String(index + 1).padStart(2, '0')}`,
        domain: DOMAINS[index % 3],
        direction_candidate: 'more_is_better',
        curve_shape: 'more',
        reference_basis: 'smaf',
        reference_low: null,
        reference_high: null,
        unit: null,
        source_citation: 'SMAF(Andrews 2004)',
        status: 'pending_expert_review',
        confirmation_required: true,
        note: null,
      })),
    ],
    scientific_boundaries: ['PDF를 확정 평가법으로 간주하지 않습니다.', '적재량·공통성을 건강 중요도로 쓰지 않습니다.'],
    unsupported_uses: ['개별 관리행위의 인과효과 판정', '미관측 지역 자동 처방'],
  }
}

function jsonResponse(body: unknown, ok = true, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status: ok ? status : (status >= 400 ? status : 500), headers: { 'Content-Type': 'application/json' } }))
}

function runtimeResponse(evaluationEnabled: boolean, mode: 'local_dev' | 'public_demo' = 'local_dev') {
  return {
    status: 'ok',
    mode,
    observed_research_enabled: mode === 'local_dev',
    observed_evaluation_enabled: evaluationEnabled,
    qa_enabled: false,
  }
}

function mockApi(options: { evaluation?: boolean; mode?: 'local_dev' | 'public_demo'; framework?: unknown } = {}) {
  const { evaluation = true, mode = 'local_dev', framework = frameworkResponse() } = options
  return vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
    const url = String(input)
    if (url.endsWith('/health/live')) return jsonResponse(runtimeResponse(evaluation, mode))
    if (url.endsWith('/evaluation-framework')) return jsonResponse(framework)
    if (url.endsWith('/model-design-framework-v0.1.json')) return jsonResponse(framework)
    if (url.endsWith('/api/v1/research/observed-upland')) return jsonResponse(observedSnapshot())
    if (url.endsWith('/observed-snapshot-public-v0.1.json')) return jsonResponse(observedPublicSnapshot)
    if (url.endsWith('/shi-fields-v0.1.json')) return jsonResponse(shiFieldsArtifact)
    if (url.endsWith('/distribution-fields-v0.1.json')) return jsonResponse(distFieldsArtifact)
    return jsonResponse({ detail: 'not found' }, false, 404)
  })
}

afterEach(() => {
  window.history.replaceState({}, '', '/')
  window.localStorage.clear()
  vi.restoreAllMocks()
})

// 단계 화면 맨 아래 '○ 계산 방법·근거' 링크를 눌러 '계산 방법' 문서의 그 절로 간다
// (2026-10-02: 단계마다 있던 접이 패널 '방법 설명·근거' 5개를 문서 하나로 모음).
async function openMethodReference() {
  fireEvent.click(await screen.findByRole('link', { name: /계산 방법·근거$/ }))
  await screen.findByRole('heading', { name: '계산 방법', level: 1 })
}

describe('계산 방법 문서(단계 화면 링크로 여는 방법 레지스트리)', () => {
  it('deduplicates the framework request under React StrictMode', async () => {
    const fetchMock = mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/scoring')
    render(<StrictMode><App /></StrictMode>)

    await screen.findByRole('heading', { name: '3 점수화' }, { timeout: 10000 })
    await openMethodReference()
    expect(await screen.findByRole('heading', { name: '지표별 방향·기준값과 근거' }, { timeout: 10000 })).toBeInTheDocument()
    const urls = fetchMock.mock.calls.map(([input]) => String(input))
    expect(urls.filter((url) => url.endsWith('/model-design-framework-v0.1.json'))).toHaveLength(1)
  })

  it('links each stage to its own section of the methods document', async () => {
    mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/integration')
    render(<App />)

    await screen.findByRole('heading', { name: '4 가중·통합' })
    expect(screen.queryByRole('button', { name: /방법 설명·근거/ })).not.toBeInTheDocument()
    const link = screen.getByRole('link', { name: '4 가중·통합 계산 방법·근거' })
    expect(link).toHaveAttribute('href', '/projects/observed-upland/methods#method-integration')
    fireEvent.click(link)
    expect(await screen.findByRole('heading', { name: '계산 방법', level: 1 })).toBeInTheDocument()
    const toc = screen.getByRole('navigation', { name: '계산 방법 목차' })
    expect(within(toc).getAllByRole('link').map((item) => item.textContent)).toEqual([
      '1 분포·전처리', '2 대표지표 선발', '3 점수화', '4 가중·통합', '5 검증·저장', '6 건강성 평가',
    ])
    for (const id of ['method-distribution', 'method-selection', 'method-scoring', 'method-integration', 'method-validation', 'method-assessment']) {
      expect(document.getElementById(id)).not.toBeNull()
    }
  })

  it('renders the 22 to 21 candidate lineage on the ① page panel', async () => {
    mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/distribution')
    render(<App />)

    await screen.findByRole('heading', { name: '1 분포·전처리' })
    await openMethodReference()
    expect(await screen.findByRole('heading', { name: /원 후보에서 분석 후보까지 \(22→21\)/ })).toBeInTheDocument()
    expect(screen.getAllByText('공극률').length).toBeGreaterThan(0)
    expect(screen.getByText('토성')).toBeInTheDocument()
    expect(screen.getByText(/후보 설계안입니다/)).toBeInTheDocument()
    expect(screen.queryByText(/토양건강 점수/)).not.toBeInTheDocument()
  })

  it('shows scoring method statuses on the ③ page panel', async () => {
    mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/scoring')
    render(<App />)

    await screen.findByRole('heading', { name: '3 점수화' })
    await openMethodReference()
    expect(await screen.findByRole('heading', { name: '선형 점수식' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'CND' })).toBeInTheDocument()
    // literature-sourced scoring standards
    expect(screen.getByText('토양산도(pH)')).toBeInTheDocument()
    expect(screen.getAllByText('최적범위형').length).toBeGreaterThan(0)
    expect(screen.getByText(/작물별 비료사용처방/)).toBeInTheDocument()
  })

  it('presents the five stage gates on the ⑤ page panel', async () => {
    mockApi()
    window.history.replaceState({}, '', '/projects/observed-upland/validation')
    render(<App />)

    await screen.findByRole('heading', { name: '5 검증·저장' })
    await openMethodReference()
    expect(await screen.findByRole('heading', { name: '5단계 검토 기준' })).toBeInTheDocument()
    const gateSection = screen.getByRole('region', { name: '평가 단계 게이트' })
    expect(within(gateSection).getByRole('heading', { name: /점수화/ })).toBeInTheDocument()
    expect(within(gateSection).getAllByText('확정 전').length).toBeGreaterThan(0)
    expect(within(gateSection).queryByText(/점수를 만들지 않습니다/)).toBeNull()
    expect(screen.getByText(/grouped nested CV/)).toBeInTheDocument()
  })

  it('redirects old lab deep links to ③ and makes no private API requests in public mode', async () => {
    const fetchMock = mockApi({ evaluation: false, mode: 'public_demo' })
    window.history.replaceState({}, '', '/projects/observed-upland/shi/candidates')
    render(<App />)

    expect(await screen.findByRole('heading', { name: '3 점수화' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/projects/observed-upland/scoring')
    const urls = fetchMock.mock.calls.map(([input]) => String(input))
    expect(urls.filter((url) => url.endsWith('/evaluation-framework'))).toHaveLength(0)
    expect(urls.filter((url) => url.includes('/api/v1/'))).toHaveLength(0)
  })

  it('redirects the old model-design lab into the tool and serves the panel from the static framework file', async () => {
    const fetchMock = mockApi({ evaluation: false, mode: 'public_demo' })
    window.history.replaceState({}, '', '/model-design/scoring')
    render(<App />)

    expect(await screen.findByRole('heading', { name: '3 점수화' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/projects/observed-upland/scoring')
    await openMethodReference()
    expect(await screen.findByRole('heading', { name: '지표별 방향·기준값과 근거' })).toBeInTheDocument()
    const urls = fetchMock.mock.calls.map(([input]) => String(input))
    // the panel reads the git-shipped static framework artifact, never a private API
    expect(urls.filter((url) => url.endsWith('/model-design-framework-v0.1.json'))).toHaveLength(1)
    expect(urls.some((url) => url.endsWith('/evaluation-framework'))).toBe(false)
  })

  it('fails closed when the framework response contains an unapproved field', () => {
    const payload = { ...frameworkResponse(), shi_score: 55 }
    expect(() => normalizeObservedEvaluation(payload)).toThrow(/관측 평가 API 계약이 올바르지 않습니다/)
  })

  it.each([
    [
      'a non-UTC timestamp',
      (payload: ReturnType<typeof frameworkResponse>) => {
        payload.generated_at_utc = '2026-07-30T19:00:00+09:00'
      },
    ],
    [
      'a PASS stage gate before validation',
      (payload: ReturnType<typeof frameworkResponse>) => {
        payload.stage_gates[0].status = 'PASS'
      },
    ],
    [
      'a duplicate method id',
      (payload: ReturnType<typeof frameworkResponse>) => {
        payload.methods[1].method_id = 'pca_mds'
      },
    ],
    [
      'a broken lineage count',
      (payload: ReturnType<typeof frameworkResponse>) => {
        payload.indicator_candidates.analysis_candidate_count = 20
      },
    ],
    [
      'a scoring curve that contradicts the direction',
      (payload: ReturnType<typeof frameworkResponse>) => {
        payload.indicator_scoring_candidates[0].curve_shape = 'less'
      },
    ],
    [
      'a scoring candidate presented as approved',
      (payload: ReturnType<typeof frameworkResponse>) => {
        payload.indicator_scoring_candidates[0].confirmation_required = false
      },
    ],
  ])('fails closed on %s', (_label, mutation) => {
    const payload = frameworkResponse()
    mutation(payload)
    expect(() => normalizeObservedEvaluation(payload)).toThrow(/관측 평가 API 계약이 올바르지 않습니다/)
  })
})
