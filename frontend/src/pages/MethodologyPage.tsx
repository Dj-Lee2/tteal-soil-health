import { ExternalLink } from 'lucide-react'
import { useEffect } from 'react'
import { useLocation } from 'react-router'
import { ObservedEvaluationProvider } from '../context/ObservedEvaluationContext'
import { NIAS_CHOICES, NIAS_NAME, NIAS_WEIGHTS } from '../observed/nias-preset'
import { knownIndicator } from '../workspace/catalog'
import { CASH_CHOICES, CASH_NAME } from '../observed/cash-preset'
import { useSoilSystem } from '../context/SoilSystemContext'
import { METHOD_SECTION_ID, METHOD_STAGE_LABEL, type MethodReferenceStage } from '../observed/MethodReference'
import {
  AssessmentReference,
  CandidatesReference,
  IntegrationReference,
  ScoringReference,
  SelectionReference,
  ValidationReference,
} from '../observed/method-reference-content'

// '계산 방법' 문서 — 1~6단계의 계산 순서·근거·방법 후보를 한 곳에 둔다(2026-10-02: 단계마다 있던 접이 패널
// '방법 설명·근거' 5개를 여기로 모음). 단계 화면 맨 아래 링크가 `#method-<단계>`로 이 문서의 그 절을 연다.
// 방법 레지스트리(framework 아티팩트)는 밭 기준 문서라 논 프로젝트에서는 요약만 보인다.

// 2 대표지표 선발 화면이 실제로 실행하는 순서다.
// 화면에 없는 절차를 여기에 적지 않는다 — 문서와 도구가 어긋나면 둘 다 못 믿는다.
const selectionProcedure = [
  { title: '입력 적격성', text: '한 포장의 관측 한 행을 분석 단위로 고정하고, 결측·상수열·중복 단위를 분석에서 제외합니다. |r| ≥ 0.95인 고상관 지표 쌍과, 모래·미사·점토처럼 합이 거의 일정해 한 지표가 나머지로 결정되는 묶음(R² ≥ 0.99)은 자료를 올릴 때 하나를 제외하도록 제안하고 연구자가 확정합니다. 제외한 지표는 모든 선발 방법에서 쓰지 않습니다.' },
  { title: '표준화·PCA', text: '표본표준편차(n−1로 나눔)로 z-점수 표준화한 뒤 상관행렬 고유분해로 주성분을 구합니다. 상관은 Pearson·Spearman 중 고릅니다. KMO·Bartlett 검정으로 상관행렬의 PCA 적용 적합성을 함께 제시합니다.' },
  { title: '성분 유지', text: '새 프로젝트 기본은 병렬분석 95%(같은 크기 무작위 자료 1,000개의 고유값 95백분위보다 큰 성분만 유지, 난수 seed 고정 — 분석 엔진과 같은 기본값)입니다. Kaiser(λ>1), Kaiser+5%(λ>1이고 설명분산 5% 이상), 누적 설명분산 목표, 직접 지정으로 바꿔 비교할 수 있으며, 화면에는 Kaiser와 병렬분석의 성분 수를 항상 함께 제시합니다. 이전에 저장한 설정은 그대로 유지합니다.' },
  { title: '회전(선택)', text: 'Varimax를 고르면 유지한 성분 적재량을 Kaiser 정규화 직교 회전한 RC 축에서 대표를 고릅니다. 회전 전후 공통성은 같고, 분산비율 가중은 회전축 설명분산을 씁니다.' },
  { title: '후보 추출', text: '선발 규칙은 최대 적재·Andrews(최대 |적재량|의 90% 이내 후보를 |적재량| 순으로)·Andrews Σ|r|(같은 후보를 서로 간 |r| 합 순으로)·Norm 값(지표를 최대 적재 성분에 묶고 묶음마다 Norm 최댓값의 90% 이내 후보)·적재 임계 중 고릅니다.' },
  { title: '중복 처리', text: 'Andrews·Andrews Σ|r|·Norm 값 규칙은 후보끼리 |r|이 기준(기본 0.7) 이상이면 한쪽만 남깁니다. 최대 적재·적재 임계 규칙은 중복을 걸러내지 않으므로, 고른 집합의 최대 |r|과 VIF를 함께 보여 남은 중복을 확인합니다.' },
  { title: '안정성', text: '제공 자료는 시군 단위 군집 부트스트랩, 내 자료는 포장(행) 단위 부트스트랩으로 1,000회 재표집해 같은 지표가 다시 선발되는 비율과 Jaccard 유사도를 봅니다. 병렬분석 임계값은 전체 자료에서 정한 값을 재표집에도 씁니다.' },
  { title: '상관 네트워크', text: '|r| 임계(기본 0.4)와 p < 0.05를 모두 만족한 지표 쌍을 잇고, 연결된 묶음마다 같은 묶음의 다른 지표와의 평균 |r|이 가장 큰 지표 하나를 대표로 남깁니다. 어느 지표와도 연결되지 않은 지표는 그대로 남깁니다. 네트워크 중심성(NA)은 같은 간선에서 묶음을 모듈성 최대화로 다시 나누고 모듈마다 중심성이 가장 큰 지표를 고릅니다.' },
  { title: '방법 비교', text: 'PCA-MDS·영역층화·상관 네트워크·네트워크 중심성을 같은 입력(대표지표 후보)에 적용해, 정한 수 이상의 방법이 선발한 지표를 합의 대표지표로 넘길 수 있습니다.' },
  { title: '다음 단계로 전달', text: '선발한 대표지표와 방법별 설정(상관법·임계·성분 유지·회전·중심성·제외한 지표)·전처리(순서 포함)가 점수화와 가중·통합 단계 및 저장 평가체계에 함께 전달됩니다. 선발 뒤 1단계 전처리가 바뀌면 3 점수화와 노드 흐름에서 이를 표시하고, 같은 방법·같은 설정으로 다시 선발할 수 있습니다. PCA-MDS로 선발하면 4 가중·통합에서 공통성·대표 성분 설명분산 가중을 탐색적으로 비교할 수 있습니다.' },
]

const STAGE_SUMMARY: Record<MethodReferenceStage, string> = {
  candidates: '후보 지표의 분포와 왜도·첨도·Shapiro–Wilk W를 보고 지표마다 이상치 처리·변수변환·순서(이상치→변환 또는 변환→이상치)를 고릅니다. 여러 지표를 함께 본 다변량 이상치(강건 마할라노비스 거리)도 셉니다. 고른 설정은 2 대표지표 선발의 입력이 됩니다.',
  selection: '후보 지표에 분석법(PCA-MDS·영역층화·상관 네트워크·네트워크 중심성·EO-MDS·직접 고르기·방법 비교)을 적용해 정보가 중복되지 않는 대표지표를 선발합니다.',
  scoring: '지표마다 측정값을 0–100 점수로 바꿉니다. 점수 함수(선형·비선형·CND·AICc 자동)와 기준(문헌 기준·관측 분포 기준)을 고릅니다. 방향(상향·하향·최적범위)은 지표 정의를 따릅니다.',
  integration: '지표 점수를 가중치(균등·영역균형·공통성·분산비율·PCA 가중·엔트로피·CRITIC)와 통합 방법(단순가법·Nemerow·면적법)으로 묶어 토양건강성 지수(SHI)를 계산하고 등급 구간으로 나눕니다.',
  validation: '작업 중 평가체계의 민감도(SI)·권역 판별력(ε², Kruskal–Wallis 효과크기)·기본 TDS와의 선형 연관(R²)·등급 분포를 확인하고, 평가체계를 저장해 서로 비교합니다. TDS와의 R²는 같은 측정 지표끼리의 내부 비교이지 외부 검증이 아닙니다.',
  assessment: '저장 평가체계로 전체·권역의 SHI와 영역 점수·등급 분포·95% 신뢰구간(CI)을 계산합니다. 외부 타당도 검증이나 면적 가중 전국 평균이 아닙니다.',
}

const STAGES: MethodReferenceStage[] = ['candidates', 'selection', 'scoring', 'integration', 'validation', 'assessment']

function RegistryDetail({ stage }: { stage: MethodReferenceStage }) {
  switch (stage) {
    case 'candidates': return <CandidatesReference />
    case 'selection': return <SelectionReference />
    case 'scoring': return <ScoringReference />
    case 'integration': return <IntegrationReference />
    case 'validation': return <ValidationReference />
    case 'assessment': return <AssessmentReference />
  }
}

/** 단계 화면의 링크(`…/methods#method-scoring`)로 들어오면 내용이 그려진 뒤 그 절로 스크롤한다. */
function useScrollToHash() {
  const { hash } = useLocation()
  useEffect(() => {
    const id = decodeURIComponent(hash.replace(/^#/, ''))
    if (!id) return undefined
    let frame = 0
    let attempts = 0
    const tryScroll = () => {
      const target = document.getElementById(id)
      if (target) {
        if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'start' })
        return
      }
      if (attempts++ < 120) frame = requestAnimationFrame(tryScroll)
    }
    // 화면 전환 직후 맨 위로 올리는 처리(RouteEffects)가 끝난 다음에 옮긴다.
    const timer = window.setTimeout(() => { frame = requestAnimationFrame(tryScroll) }, 60)
    return () => {
      window.clearTimeout(timer)
      cancelAnimationFrame(frame)
    }
  }, [hash])
}

export function MethodologyPage() {
  const { key: system } = useSoilSystem()
  const showRegistry = system === 'upland'
  useScrollToHash()
  return (
    <div className="methodology-page">
      <nav className="method-toc" aria-label="계산 방법 목차">
        <ol>
          {STAGES.map((stage) => (
            <li key={stage}><a href={`#${METHOD_SECTION_ID[stage]}`}>{METHOD_STAGE_LABEL[stage]}</a></li>
          ))}
        </ol>
      </nav>
      {!showRegistry ? (
        <p className="method-note">방법 후보·기준값 목록은 밭 자료 기준 문서라 논 프로젝트에서는 단계별 요약만 보여 줍니다.</p>
      ) : null}
      <ObservedEvaluationProvider source="public">
        {STAGES.map((stage) => (
          <section className="method-stage" id={METHOD_SECTION_ID[stage]} key={stage} aria-labelledby={`${METHOD_SECTION_ID[stage]}-title`}>
            <div className="method-stage__head">
              <h2 id={`${METHOD_SECTION_ID[stage]}-title`}>{METHOD_STAGE_LABEL[stage]}</h2>
              <p>{STAGE_SUMMARY[stage]}</p>
              {stage === 'scoring' ? <p>{system === 'paddy'
                ? '논 용적밀도는 CASH 토성 묶음별 관측 분포 기준이 기본입니다. 선형 p5–p95, 비선형 중앙값, CND 평균·표본표준편차를 묶음별로 씁니다. 문헌 기준은 USDA NRCS 밭작물 기준(논 적용 주의)입니다. 논은 써레질·쟁기바닥층과 담수로 일반 작물 뿌리 생장 기준을 직접 적용하기 어렵고, 국내 논 심토(20–30cm) 기준은 표토(0–15cm)에 참고만 합니다.'
                : '밭 용적밀도는 토성별 USDA NRCS 문헌 기준이 기본이며, CASH 토성 묶음별 관측 기준을 선택할 수 있습니다.'}</p> : null}
            </div>
            {stage === 'selection' ? (
              <>
                <div className="method-steps" role="group" aria-label="대표지표 선발 계산 순서">
                  <ol>{selectionProcedure.map((step, index) => <li key={step.title}><span>{String(index + 1).padStart(2, '0')}</span><div><h3>{step.title}</h3><p>{step.text}</p></div></li>)}</ol>
                </div>
                <div className="method-sources">
                  <p>토양질 MDS/PCA는 아래 선행연구를 출발점으로 삼습니다. 기본 성분 유지 규칙은 병렬분석 95%이며, 나머지 규칙(Kaiser 등)은 사전에 정한 대안 시나리오를 비교하기 위한 설정입니다.</p>
                  <ul className="reference-list">
                    <li><a href="https://doi.org/10.1016/S0167-8809(01)00174-8" target="_blank" rel="noopener noreferrer" aria-label="Andrews et al. (2002) (새 창에서 열기)">Andrews et al. (2002) <ExternalLink size={13} aria-hidden="true" /></a><span>토양질 지수화와 최소자료군 비교</span></li>
                    <li><a href="https://doi.org/10.1016/j.geoderma.2006.03.021" target="_blank" rel="noopener noreferrer" aria-label="Rezaei et al. (2006) (새 창에서 열기)">Rezaei et al. (2006) <ExternalLink size={13} aria-hidden="true" /></a><span>PCA 기반 토양질 MDS 적용</span></li>
                    <li><a href="https://doi.org/10.1177/001316446002000116" target="_blank" rel="noopener noreferrer" aria-label="Kaiser (1960) (새 창에서 열기)">Kaiser (1960) <ExternalLink size={13} aria-hidden="true" /></a><span>고유값 1 기준의 성분 유지</span></li>
                    <li><a href="https://doi.org/10.1007/BF02289447" target="_blank" rel="noopener noreferrer" aria-label="Horn (1965) (새 창에서 열기)">Horn (1965) <ExternalLink size={13} aria-hidden="true" /></a><span>병렬분석</span></li>
                    <li><a href="https://doi.org/10.1177/0013164495055003002" target="_blank" rel="noopener noreferrer" aria-label="Glorfeld (1995) (새 창에서 열기)">Glorfeld (1995) <ExternalLink size={13} aria-hidden="true" /></a><span>병렬분석 95백분위</span></li>
                    <li><a href="https://doi.org/10.1007/BF02289233" target="_blank" rel="noopener noreferrer" aria-label="Kaiser (1958) (새 창에서 열기)">Kaiser (1958) <ExternalLink size={13} aria-hidden="true" /></a><span>Varimax 회전</span></li>
                    <li><a href="https://doi.org/10.1016/j.still.2005.02.017" target="_blank" rel="noopener noreferrer" aria-label="Yemefack et al. (2006) (새 창에서 열기)">Yemefack et al. (2006) <ExternalLink size={13} aria-hidden="true" /></a><span>Norm 값 기반 MDS 선발</span></li>
                    <li><a href="https://doi.org/10.3390/agriculture14040572" target="_blank" rel="noopener noreferrer" aria-label="Lu et al. (2024) (새 창에서 열기)">Lu et al. (2024) <ExternalLink size={13} aria-hidden="true" /></a><span>네트워크 분석·PCA·랜덤포레스트 MDS 비교</span></li>
                    <li><a href="https://doi.org/10.1016/j.soilbio.2018.01.030" target="_blank" rel="noopener noreferrer" aria-label="Bünemann et al. (2018) (새 창에서 열기)">Bünemann et al. (2018) <ExternalLink size={13} aria-hidden="true" /></a><span>토양질 평가·MDS 비평적 검토</span></li>
                    <li><a href="https://doi.org/10.1016/S0167-8809(01)00174-8" target="_blank" rel="noopener noreferrer" aria-label="Andrews et al. (2002) (새 창에서 열기)">Andrews et al. (2002) <ExternalLink size={13} aria-hidden="true" /></a><span>선발 지표 PCA 설명분산 가중(PCA 가중)</span></li>
                    <li><a href="https://doi.org/10.1016/0305-0548(94)00059-H" target="_blank" rel="noopener noreferrer" aria-label="Diakoulaki et al. (1995) (새 창에서 열기)">Diakoulaki et al. (1995) <ExternalLink size={13} aria-hidden="true" /></a><span>CRITIC 객관 가중</span></li>
                    <li><a href="https://doi.org/10.1016/j.scitotenv.2018.08.259" target="_blank" rel="noopener noreferrer" aria-label="Rinot et al. (2019) (새 창에서 열기)">Rinot et al. (2019) <ExternalLink size={13} aria-hidden="true" /></a><span>토양 건강 평가 지표·검증 검토</span></li>
                  </ul>
                </div>
              </>
            ) : null}
            {stage === 'assessment' || showRegistry ? <RegistryDetail stage={stage} /> : null}
          </section>
        ))}
      </ObservedEvaluationProvider>
      {showRegistry && <p className="method-note">연구진 확정 범위는 BD·WSA·pH·EC·OM·AvP·K·CEC·DHA·β-Glu 10개 지표뿐입니다. 점수 함수·가중은 미확정입니다. 아래 농과원 v1·CASH v2·v1 + EC·BD 절대기준은 확정 전 후보입니다.</p>}
      {showRegistry && <section className="method-stage" aria-labelledby="nias-method-title"><h2 id="nias-method-title">{NIAS_NAME}</h2><p>밭 814포장 그림 1의 계단형 점수(공유 경계는 높은 점수, 범위 밖은 0점)를 적용합니다. 10개 지표의 고정 가중치(재-PCA, 2025-07 기준)는 자료가 늘어도 바뀌지 않습니다. 단순가법 Σ(지표 점수 × 가중치), 등급 경계 20·40·60·80점입니다.</p><ul>{Object.entries(NIAS_WEIGHTS).map(([key, weight]) => <li key={key}>{knownIndicator(key)?.displayName ?? key}: {weight.toFixed(4)}</li>)}<li>합계: {Object.values(NIAS_WEIGHTS).reduce((sum, weight) => sum + weight, 0).toFixed(4)}</li></ul><p>3단계에서 아래 여섯 쟁점을 선택하면 즉시 4~6단계와 진단에 반영됩니다. 기본은 문서 그림 1이며, 다른 선택은 문서 기준과 구별합니다.</p><ul>{Object.values(NIAS_CHOICES).map((choice) => <li key={choice.title}><strong>{choice.title}</strong> — {choice.options.map((option) => option[1]).join(' / ')}</li>)}</ul><p>경계값과 같은 SHI는 위 등급에 넣고, 1e-9 미만의 부동소수점 오차는 경계값으로 봅니다. 814포장 SHI 평균 47.02, 등급 분포 1.7/24.9/59.6/13.8/0.0%입니다(문서와는 40점 포장 1개 차이). 80점 이상은 ‘매우 양호’로 부릅니다. 관리 방향 문구는 사이트의 기존 관리 후보를 사용합니다.</p></section>}
      {showRegistry && <section className="method-stage" aria-labelledby="absolute-method-title"><h2 id="absolute-method-title">v1 + EC·BD 절대기준 · 확정 전 후보</h2><p>그림 1의 나머지 8개 계단과 v1 가중·등급을 유지합니다. EC는 2.0 dS/m 이하 만점, 초과 시 제공 밭 p95(2.3896)에서 0점까지 선형 감점합니다. BD는 토성별 NRCS 표토 문헌 만점·제한값을 선형으로 적용하며 토성을 모르면 그림 1 계단을 사용합니다. 국내 밭 심토의 BD 1.6/1.5 기준은 표토에 옮기지 않습니다. 제공 814포장 SHI 평균 59.29이며 점수화 함수·가중을 확정한 결과가 아닙니다.</p></section>}
      {showRegistry && <section className="method-stage" aria-labelledby="cash-method-title"><h2 id="cash-method-title">{CASH_NAME}</h2><p>밭 제공 자료의 동일한 최소자료군 10개 지표를 연속 채점합니다. 용적밀도·입단율·유기물·양이온교환용량·탈수소효소·β-글루코시다아제는 814포장 토성 묶음별 동결 모수의 누적정규분포(CND)를 쓰며, 묶음 표본 왜도 1 초과 지표는 로그 척도에서 계산합니다. 묶음 표본 30 미만 또는 토성 미기록은 전체 분포 모수를 적용합니다.</p><p>pH·유효인산·치환성 칼륨·EC에는 현행 문헌 적정범위 연속 함수를 적용합니다(EC 2.0 이하 만점). 유효인산은 농촌진흥청 밭 적정범위(300–550 mg/kg)를 적용하며 농과원 v1 그림 1과 같습니다. 기본 가중은 지표 단순평균이고 재-PCA 고정 가중을 대안으로 제공합니다. 등급 경계는 20·40·60·80점, 취약 지표는 40점 미만입니다.</p><p>토성 묶음별 모수와 선택지별 814포장 요약·측정오차 점검값은 평가 근거 문서에 기록합니다.</p><ul>{Object.values(CASH_CHOICES).map((choice) => <li key={choice.title}><strong>{choice.title}</strong> — {choice.options.map((option) => option[1]).join(' / ')}</li>)}</ul></section>}
    </div>
  )
}
