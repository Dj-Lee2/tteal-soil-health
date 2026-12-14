# ADR 0004: 참고 PDF 평가체계를 로컬 전용 평가모형 설계·비교 실험실로 추가

- 상태: 제안 — Phase 1 범위만 조건부 승인. 실제 SHI 점수·등급·관리 권고는 후속 게이트 전까지 금지.
- 결정 주제: 참고 PDF의 5단계 토양건강성 평가체계를 제품에 어떻게 반영할 것인가

## 맥락

농촌진흥청 참고 PDF(`2_유기농경지_밭_토양_건전성_평가쳬계_구축_및_증진기술_개발.pdf`,
SHA-256 `570825…7ee6ae`)는 후보 지표군, 대표지표(MDS) 선발, 지표 점수화, 가중치·지수 통합,
후보 조합 비교·검증의 5단계 평가체계를 한 장에 정리한다. 원문에는 문헌목록, 승인 상태, 외부검증
결과가 표시되어 있지 않다. 통계·설계 검토(`organic-soil-health-statistical-review.md`)는 이 자료가
**설계 지도로는 유용하지만 그대로 최적 평가모형으로 구현하기에는 핵심 검증이 빠져 있다**고 판정했다.

기존 로컬 관측 연구공간(`observed-upland`)은 이미 `exploratory_indicator_selection` 주장 수준에서
PCA-MDS 대표지표 후보 선발까지 집계 전용으로 제공한다. 관리체계 메타데이터는 미완성이고 독립 외부
준거는 없다. 따라서 PDF를 "확정 SHI 계산기"로 구현하면 근거 없는 점수·등급·처방을 만들게 된다.

## 결정

1. PDF는 확정 평가법이 아니라 **후보 설계안**으로 취급한다. 이 기능의 주장 유형은
   `exploratory_model_design`이며 실제 지표 점수·가중치·등급·SHI를 만들지 않는다.
2. 기존 `observed-upland` v0.1 snapshot 계약은 변경하지 않는다. 평가체계는 **별도 artifact와 별도
   local-only endpoint**(`/api/v1/research/observed-upland/evaluation-framework`)로 분리한다.
3. 최상위 계약 `ObservedEvaluationFramework`는 참고 provenance, base snapshot 교차 링크(원본 workbook
   SHA-256·21개 지표 사전 checksum), 22→21 지표 계보, 후보 방법 registry, 정확히 5개 단계 게이트,
   운영 공개 게이트, 과학적 경계를 담는다. **점수를 담을 수 있는 필드가 스키마에 존재하지 않는다.**
4. 방법 registry는 각 방법을 `available`·`exploratory_only`·`insufficient_evidence`·`blocked` 중
   하나로 표시한다. `available`은 수식이 투명한 baseline이라는 뜻이며, Phase 1에서 실제 지표에 적용해
   점수를 생성하지 않는다.
5. 5단계 게이트는 통계 검토에 따라 현재 후보 지표=`CONDITIONAL`, 대표지표 선발=`CONDITIONAL`,
   점수화·가중통합·모형검증=`BLOCKED`으로 둔다. 어떤 단계도 외부검증 전 `PASS`가 될 수 없다.
6. 분석 엔진에는 투명한 수학 primitive만 승인해 `analysis_engine/src/soil_mds/evaluation/`에 구현한다:
   선형 상향·하향·최적범위형 점수식(명시적 척도·clip), 등가·영역등가 가중과 유효가중치, 단순가법
   baseline. Nemerow·면적법은 성질(최저점수 민감성, 순서 의존성)을 시험으로 드러내는 진단용으로만
   구현하고, 15종 비선형 함수·AICc 자동선택은 구현하지 않는다.
7. 보안 경계는 관측 연구공간과 동일하게 적용한다: `local_dev`에서 기존 관측 기능이 함께 켜진 경우에만
   허용, 고정 path+SHA-256+owner-only 권한+startup preload, loopback peer/Host, private, no-store.
   `public_demo`·`production`에서는 설정 자체를 거부하고 route를 mount하지 않는다.
8. artifact는 git-ignored 비공개 저장소에만 두고, generator는 승인된 설계 constants와 관측 snapshot의
   원본 해시만 읽어 점수 없는 framework를 만든다.

## 대안과 기각 이유

### PDF를 확정 SHI 계산기로 바로 구현

출처 문헌·승인·외부검증이 없고, 점수함수 방향·기준값·통합식 성질이 검증되지 않았다. 근거 없는 점수·
등급·처방을 만들게 되어 AGENTS.md와 개발 게이트를 위반하므로 기각한다.

### 기존 관측 snapshot에 평가 필드를 추가

이미 병합·검증된 v0.1 계약을 훼손하고 두 관심사를 얽는다. 별도 endpoint·artifact 계약으로 분리한다.

### 모든 후보 점수함수(15종)를 구현하고 AICc로 자동 선택

같은 자료에서 다수 함수를 고르면 선택편향·과적합 위험이 크고, 반응변수·우도·독립 표본 수가 정의되지
않았다. 지표별 농학적 후보를 사전 제한하는 Phase 2로 미룬다.

### 면적법·Nemerow를 기본 통합법으로 제공

면적법은 지표 배열 순서에, Nemerow는 최저점수와 지표 수에 값이 좌우된다. 진단·시각화용으로만 두고
단순가법을 baseline으로 고정한다.

## 결과

- 연구자는 5단계 방법론과 22→21 계보, 방법별 상태·근거·주의사항을 검토할 수 있다.
- 실제 SHI·등급·관리 권고는 계속 잠금 상태이며, 공개 데모에는 평가 route·API가 존재하지 않는다.
- 분석 엔진에는 golden·property 시험으로 성질이 고정된 투명한 계산 primitive만 존재한다.
- Phase 2 이후 지표별 방향·기준값 승인, 제한된 후보 비교, grouped nested CV로 확장한다.

## 후속 게이트

이 ADR을 `채택`으로 바꾸고 실제 점수화를 여는 조건은 [`analysis-engine-development-gates.md`]
(../domain/analysis-engine-development-gates.md)와 [`observed-evaluation-framework-v0.1.md`]
(../specs/observed-evaluation-framework-v0.1.md)를 따른다.

- 지표별 상향·하향·최적범위형 방향과 기준값·문헌의 독립 승인
- 관리체계 메타데이터 확보와 비교계획 사전 확정
- 누출 없는 grouped nested CV와 cluster bootstrap
- 독립 외부 준거로의 calibration·전이성·불확실성 확인
