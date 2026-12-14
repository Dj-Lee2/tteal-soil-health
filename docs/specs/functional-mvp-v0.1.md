> 보관 문서(2026-07 기준, 마지막 수정 2026-08). 현재 상태는 [docs/PROJECT_STATUS.md](../PROJECT_STATUS.md).

# 기능 완성 v0.1 계약

- 상태: 역사 기록 — 합성 PCA-MDS 데모(API `/api/v1/demo/*` 포함)는 실측 중심 방침(2026-07-31)에 따라
  화면(2026-07-31)과 백엔드(2026-08-08)에서 제거됐다. 현행 제품 범위는
  [`../PROJECT_STATUS.md`](../PROJECT_STATUS.md)를 본다.
- 목적: 사용자 제공 prototype의 단계형 화면을 유지하면서 합성 토양자료로 **실제 계산되는 PCA 기반 최소자료군(MDS) 절차**를 제공한다.
- 과학 방법: [`docs/domain/mds-methodology-v0.1.md`](../domain/mds-methodology-v0.1.md)
- 공개 배포 범위: 합성 fixture 전용 연구 데모
- 실제 연구자료 범위: 인증·암호화 저장소·백업·복구 게이트 전까지 차단

## 1. 완료 정의

v0.1은 다음이 모두 실제로 동작해야 한다.

1. 편집 가능한 React 앱에서 프로젝트와 자료 준비 상태를 확인한다.
2. 공개 데모는 저장소에 포함된 합성 자료만 사용한다.
3. 사용자가 PCA-MDS 옵션을 조정해 분석을 실행한다.
4. API가 eigenvalue, 설명분산, loadings, communalities, 상관, 지표별 선발·제외 사유, bootstrap 선택 안정성을 반환한다.
5. 화면은 scree, loadings, 선발 결과와 경고를 실제 API 결과로 표시한다.
6. 새로고침·직접 URL 접근·API 오류·빈 상태·모바일 화면이 깨지지 않는다.
7. backend unit/integration test, frontend test/build, browser E2E, production container smoke test가 통과한다.
8. Railway 공개 URL에서 합성 데모를 실행하고 결과가 표시된다.

다음은 v0.1의 완료 조건이 아니다.

- 실제 연구자료 공개 업로드
- 검증되지 않은 SHI 점수·등급·관리 권고
- EO-MDS, RMDS-PCA, 네트워크 MDS의 운영 승격
- 외부 타당화가 끝난 모형이라는 주장

## 2. 제품 모드

### `public_demo`

- 로그인 없이 읽을 수 있다.
- 내장 합성 fixture와 허용된 MDS 설정만 받는다.
- 파일·URL·코드·명령을 받지 않는다.
- 임의 프로젝트·업로드·내보내기를 차단한다.
- 결과에는 항상 `synthetic=true`, `validation_level=exploratory`가 포함된다.

### `local_dev`

- 고정된 개발 사용자로 프로젝트 CRUD, 5MB 이하 CSV import, mapping, QC, freeze를 시험한다.
- UTF-8·쉼표·헤더 1행 wide CSV만 허용한다.
- 한 행은 한 번 채취한 실험실 분석 시료다.
- 개발 자료는 저장소 fixture 또는 명시적으로 승인된 비식별 파일만 사용한다.

### `production`

- Google OIDC와 승인 계정, PostgreSQL, 서버측 암호화·versioning·독립 backup 객체 저장소가 모두 없으면 시작 또는 실자료 기능을 차단한다.
- `public_demo`와 실제 연구자료 session·cookie·object namespace를 공유하지 않는다.

## 3. 데이터 계약

### 필수 식별 열

- `row_id`: 업로드 행 유일 키
- `sample_id`: 채취 시료의 안정된 가명 ID

### 분석 적격성 열

- `site_id` 또는 `field_id`
- `year` 또는 `sampling_date`
- 선택: `plot_id`, `block_id`, `replicate_id`, `land_use`, 깊이

이 열이 없어도 ingestion은 가능하지만 이를 요구하는 protocol은 `blocked`다.

### 합성 fixture 지표

- 물리성: 용적밀도, 내수성입단, 유효수분
- 화학성: pH, 유기물, 총질소, 유효인산, 양이온교환용량
- 생물성: 미생물체탄소, 탈수소효소활성, β-glucosidase, 토양호흡

각 지표는 안정된 ID, 표시명, 영역, 기준단위, 별칭, 측정법 코드, 결측코드, 방향성 후보를 가진다. 방향성은 MDS 선발에는 사용하지 않는다.

## 4. QC 규칙

- 파일 최대 5MB
- UTF-8, 쉼표, 헤더 1행
- 열 이름 중복 금지
- `row_id`, `sample_id` 중복 금지
- 지표 열은 유한한 숫자
- 단위와 지표 사전 매핑 필수
- 상수열·결측·파싱 실패는 `error`
- 극단값·고상관·그룹 불균형은 `warning`
- warning 승인은 사용자·시각·사유가 있는 별도 불변 기록
- freeze는 final object hash, mapping revision, dictionary version, QC run을 고정

공개 데모 fixture는 같은 QC 코드를 통과한 snapshot만 사용한다.

## 5. PCA-MDS v0.1 절차

### 5.1 분석 경계

- 주장 유형: `exploratory_indicator_selection`
- 검증 수준: `exploratory`
- PCA-MDS는 대표 지표 후보를 줄이는 탐색 절차이며 최종 토양건강 기준이 아니다.
- 결과변수·R²·RMSE를 만들지 않는다.
- protocol은 `analysis_unit_id`와 `resampling_unit_id`를 별도 필드로 고정한다.
- v0.1 공개 fixture는 `analysis_unit_id = resampling_unit_id = site_id`이고 site당 분석행 1개만 허용한다.
- 반복행은 사전 집계 규칙·equal-cluster weighting·multilevel PCA 중 하나가 별도 protocol로 고정되기 전까지 차단한다.

### 5.2 입력 검사

- 최소 독립 분석 단위 `G`: 30
- 최소 후보 지표: 3
- `G <= p`이면 PCA 차단
- `G < 5p`이면 `small_G_relative_to_p` 경고. 이는 과학적 충분성 법칙이 아니라 v0.1 운영 휴리스틱이다.
- 결측 지표는 v0.1 분석 전에 QC에서 차단한다. 자동 대치는 하지 않는다.
- zero variance 열은 차단한다.

### 5.3 표준화와 PCA

- 기본 행렬: 상관행렬
- 기본 표준화: 표본표준편차(`ddof=1`) z-score
- 서로 다른 단위·척도의 토양 지표를 다루므로 v0.1에서는 covariance PCA를 허용하지 않는다.
- SVD 기반 PCA를 사용한다.
- eigenvalue는 `S²/(G-1)`, loading은 `eigenvector × sqrt(eigenvalue)`로 계산한다.
- eigenvalue, explained variance ratio, cumulative variance를 저장한다.

### 5.4 주성분 유지

허용 규칙:

- `parallel`: Monte Carlo parallel analysis 95백분위, 고정 seed, release 기본 1,000회
- `kaiser`: eigenvalue ≥ 1, 최소 1개
- `cumulative`: 누적 설명분산 목표, 기본 0.80

기본값은 `parallel`이다. null은 같은 `G × p` 독립 표준정규 행렬을 `ddof=1`로 표준화하고, 95백분위는 linear quantile로 계산한다. 실제 eigenvalue가 순위별 null eigenvalue를 엄격하게 초과한 축을 PC1부터 첫 실패 전까지만 연속 유지한다. 통과 축이 없으면 PC1을 강제하지 않고 `selection_status=no_nontrivial_component`로 반환한다.

### 5.5 회전

- `none`
- `varimax`

기본값은 Kaiser-normalized orthogonal `varimax`다. retained correlation loading만 회전하고 `k=1`이면 no-op이다. 회전축은 `RC1`처럼 표시하며, 회전 전 eigenvalue를 회전축 eigenvalue로 오표기하지 않는다. Promax는 v0.1에서 노출하지 않는다.

### 5.6 후보 추출

허용 규칙:

- `highest`: 각 유지 PC에서 절대 적재량 최고 지표
- `within_10_percent`: PC별 최고 절대 적재량의 90% 이상
- `threshold`: 절대 적재량 기준 이상, 기본 0.50

기본값은 `within_10_percent`다.

### 5.7 공통성과 중복 처리

- 기본 communality 하한: 0.50
- 후보 간 Spearman `|ρ| ≥ 0.85`를 중복으로 본다.
- 후보 우선순위는 축별 상대 절대 loading, communality, 유효한 사전 비용, 안정된 `indicator_id` 순서로 고정한다.
- bootstrap 안정성을 단일 반복 내부 tie-break로 사용하지 않는다.
- 위 순서로 greedy하게 검사하고 이미 선택된 후보와 `|ρ| ≥ 0.85`이면 어떤 지표와 어떤 `ρ` 때문에 제외됐는지 기록한다.
- 자동으로 물리·화학·생물 영역을 강제하지 않는다. 빠진 영역은 경고한다.

### 5.8 안정성

- 최고 독립 단위(`site_id`) cluster bootstrap
- release 기본 1,000회, 고정 seed
- 매 반복에서 표준화·PCA·선발 전체를 다시 fit한다.
- 지표별 선택 빈도, 요청·성공 반복 수, 실패 사유별 수와 Wilson 95% **Monte Carlo interval**을 반환한다. 과학적 중요도의 신뢰구간으로 부르지 않는다.
- 성공률이 0.90 미만이면 안정성 판정을 `insufficient`로 둔다.
- 안정성 0.60 기준은 MC 구간 하한이 0.60 이상이면 `stable`, 상한이 0.60 미만이면 `unstable`, 나머지는 `indeterminate`다.
- 원 선발집합 대비 Jaccard 분포, retained component 수 분포와 영역 포함 빈도를 함께 반환한다.

### 5.9 결과 계약

분석 결과에는 다음이 있어야 한다.

- run ID, protocol version, settings, seed
- 원본 fixture byte checksum과 canonical analysis-input checksum
- 행·지표·독립 site 수
- eigenvalues, 설명분산, 누적분산, parallel threshold
- 원/회전 loadings와 communalities
- 후보·최종 선발 지표
- 각 선발·제외 사유
- 후보 간 Spearman 상관
- 지표별 bootstrap 선택 빈도와 interval
- 경고, 가정, 적용 범위
- `synthetic`, `validation_level`, runtime/package provenance

## 6. API 계약

### 운영

- `GET /health/live`
- `GET /health/ready`
- `GET /api/v1/version`

### 공개 합성 데모

- `GET /api/v1/demo/bootstrap`
  - 프로젝트, fixture metadata, 지표 사전, QC summary, 기본 설정 반환
- `GET /api/v1/demo/mds/options`
  - 허용 method와 settings schema 반환
- `POST /api/v1/demo/mds/run`
  - body에는 MDS 설정만 허용
  - 임의 데이터·파일·URL 필드는 `422`
  - 응답은 5.9 결과 계약을 따른다.

### 로컬 개발·후속 인증 API

- `GET|POST /api/v1/projects`
- `GET|PATCH /api/v1/projects/{project_id}`
- `POST /api/v1/projects/{project_id}/datasets`
- `POST /api/v1/datasets/{dataset_id}/versions/import` — local_dev 전용 multipart
- `POST /api/v1/dataset-versions/{version_id}/column-mappings`
- `POST /api/v1/dataset-versions/{version_id}/qc-runs`
- `POST /api/v1/dataset-versions/{version_id}/freeze`
- `POST /api/v1/dataset-versions/{version_id}/analysis-runs`
- `GET /api/v1/analysis-runs/{run_id}`

모든 리소스 API는 actor와 project owner를 검사한다.

## 7. 프런트엔드 계약

### 경로

- `/`: 합성 연구 데모 진입
- `/projects`: 프로젝트 목록 또는 public demo 안내
- `/projects/demo`: 합성 프로젝트 개요
- `/projects/demo/data`: 데이터 사전·QC
- `/projects/demo/mds`: PCA-MDS 옵션·실행·결과
- `/projects/demo/validation`: 안정성·경고·재현성
- `/methodology`: 계산 절차와 제한

FastAPI는 `/api/*`, `/health/*`를 SPA fallback보다 먼저 처리하고 미존재 API는 JSON 404를 반환한다.

### MDS 화면

원 prototype의 정보구조를 유지한다.

1. 방법 카드: EO-MDS, PCA-MDS, RMDS-PCA, 네트워크
2. v0.1에서는 PCA-MDS만 실행 가능
3. PCA 기준 행렬
4. 주성분 유지 기준
5. 지표 추출 기준
6. 회전 방법
7. 공통성 기준
8. 중복 지표 처리 기준
9. scree·설명분산
10. loadings와 선발·제외 사유
11. bootstrap 안정성

EO·RMDS·네트워크 카드는 삭제하지 않고 `후속 검증 필요`로 표시한다. 가짜 결과는 보여 주지 않는다.

### 표시 원칙

- 모든 숫자는 실제 API 결과만 표시
- 합성 자료와 탐색 수준을 항상 표시
- 로딩 skeleton, 빈 상태, 오류 상태, 재실행 상태 제공
- 390×844에서 가로 넘침 없음
- 내부 DB ID·object key·자격증명 미노출
- SHI·등급·점수화·권고 화면은 검증 전까지 잠금 상태

## 8. 검증 계약

### Backend

- 계산 unit test: scaling, PCA, eigenvalue, varimax, retention, redundancy, bootstrap determinism
- API test: demo body allowlist, size limits, JSON 404, health, provenance
- fixture checksum golden test
- 같은 seed의 정형 결과는 허용오차 내 일치

### Frontend

- typecheck, unit test, production build
- options 변경→실행→API 결과 반영
- EO/RMDS/network 비활성 상태
- API loading/error/empty 상태
- 390px와 1280px browser smoke

### Container/live

- non-root container
- `/health/live`, `/health/ready` JSON 200
- 알 수 없는 `/api/*` JSON 404
- `/projects/demo/mds` 직접 접근 200
- 공개 데모 요청에 파일·URL을 넣으면 422
- 라이브 브라우저에서 합성 분석 실행과 결과 렌더링 확인
