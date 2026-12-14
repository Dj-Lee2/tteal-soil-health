# 관측 유기농 밭 연구공간 v0.1 기능 계약

## 1. 목적

완료된 전국 유기농 밭 토양자료의 QC·PCA-MDS·민감도·권역 이질성 결과를 연구자가 웹에서 검토할 수 있게 하되, 원자료와 행 단위 측정값을 공개 서비스·Git·브라우저에 전달하지 않는다.

이 기능의 주장 유형은 `exploratory_indicator_selection`이다. SHI 점수, 등급, 처방, 관리효과와 인과효과를 만들지 않는다.

## 2. 제품 모드

| 모드 | 관측 연구 집계 | 행 단위 자료 |
|---|---:|---:|
| `public_demo` | route 미장착 | 금지 |
| `local_dev` | 서버에 명시적으로 구성한 snapshot만 허용 | 브라우저 응답 금지 |
| `production` | route 미장착 | 기존 production 실자료 게이트 유지 |

합성 PCA-MDS 데모(API `/api/v1/demo/*`)는 실측 중심 방침에 따라 2026-08-08 모든 모드에서 제거했다
(당시 계약: [`functional-mvp-v0.1.md`](./functional-mvp-v0.1.md), 역사 기록).

관측 연구 artifact 환경변수는 `local_dev` 이외 모드에서 설정 검증 단계부터 거부한다. `local_dev`에서도 `SOIL_OBSERVED_RESEARCH_ENABLED=true`를 명시해야 하며, 다운로드는 `SOIL_OBSERVED_DOWNLOADS_ENABLED=true`를 별도로 요구한다. 애플리케이션 모드만 보안 경계로 사용하지 않고 client peer와 `Host`가 loopback인지 서버 middleware에서 확인한다.

## 3. 데이터 흐름

1. 원본 XLSX는 `storage/research-data/raw/`에 권한 `600`으로 보존한다.
2. 분석 파이프라인은 `storage/research-data/analysis-v0.1/`에 비식별 분석본과 보고서를 만든다.
3. `scripts/build_observed_research_snapshot.py`는 다음 집계 파일만 읽는다.
   - 연구계약·분석 manifest
   - workbook inventory
   - QC issue **건수**
   - PCA-MDS 집계 결과와 bootstrap 빈도
   - 지표별 통합 증거표
   - 권역 omnibus 검정 집계
4. generator는 원본 workbook, analysis-ready 행 단위 측정 CSV, 지역별 기술통계 원행을 읽지 않는다.
5. 출력은 Git에서 제외된 `storage/research-data/analysis-v0.1/`에만 쓰고 권한을 `600`으로 설정한다.
   - `site_snapshot_v0_1.json`: strict aggregate API snapshot
   - `site_reports_v0_1.zip`: allowlist에 있는 Markdown·JSON 집계 보고서만 담은 reports-only archive
6. generator는 분석 실행 manifest의 고정 버전·완료 상태·검토 check 전체 통과, primary/raw/권역 중심화 run ID의 실제 집계 산출물 일치, 웹에 포함할 검토 보고서·근거표의 manifest 크기·SHA-256 일치를 확인한다. 하나라도 실패·누락·불일치하거나 symlink이면 snapshot을 만들지 않는다.
7. FastAPI는 startup에서 고정 path의 일반 파일·owner-only 권한·크기·SHA-256·내용 계약을 모두 검증한 후 bytes와 snapshot을 메모리에 1회 고정한다. 검증에 실패하면 서버가 시작되지 않는다.
8. Pydantic `extra=forbid` 계약을 통과한 집계만 `/api/v1/research/observed-upland`로 반환한다.
9. React는 같은 필드·과학적 교차 불변식을 다시 엄격하게 정규화한다. 승인되지 않은 추가 필드나 모순된 집계가 하나라도 있으면 화면을 열지 않는다.
10. React StrictMode의 effect 재실행에서도 runtime과 관측 snapshot 요청은 provider lifecycle당 각각 1회만 시작하며, 관측 단계의 SPA 이동에서는 검증된 snapshot을 재사용한다.

## 4. API

### `GET /api/v1/research/observed-upland`

- `local_dev`에서만 route를 mount한다.
- 전체 `local_dev` 앱은 IPv4/IPv6 loopback peer와 loopback/localhost `Host`만 허용하고 proxy forwarding header를 신뢰하지 않는다.
- 고정 `local-dev-actor` dependency를 통과해야 한다.
- `Cache-Control: private, no-store`, `Pragma: no-cache`, `X-Robots-Tag: noindex`를 반환한다.
- 최대 snapshot 크기는 1 MiB다.
- snapshot·report·template 파일은 group/world permission이 없는 owner-only 파일이어야 한다.
- feature flag 또는 path·SHA-256 pair가 없으면 관측 route 자체를 mount하지 않아 generic `404 route_not_found`다.
- checksum·권한·JSON·strict schema·artifact 구조가 틀리면 startup이 실패하며 잘못된 bytes로 HTTP 요청을 처리하지 않는다.

응답에 허용되는 범주:

- 연구명·주장 수준·생성시각
- 원본 SHA-256과 외부 업로드 미수행 여부
- 연구계약과 설계상 제외 열
- 전체·완전사례·제외 건수와 권역/지역 수
- QC 건수와 처리 정책
- PCA 성분 수·설명분산·bootstrap 집계
- 지표별 선발빈도·민감도·권역 효과크기
- SHI·관리체계·외부 타당화·운영 공개 게이트
- 로컬 export 제공 여부

금지되는 범주:

- 원본 또는 가명 row ID
- Excel 행 번호, 권역+연번, 인증번호
- 주소, 지역명, GPS, 필지 식별자
- 개별 포장의 측정값 또는 파생 점수
- 원자료·행 단위 분석본의 파일 경로
- SHI 점수·등급·권고

### 로컬 export

- `GET /api/v1/research/observed-upland/exports/reports`
- `GET /api/v1/research/observed-upland/exports/management-template`

서버 설정에 고정한 path와 SHA-256을 startup에서 확인해 메모리에 고정하며 사용자 입력 path를 받지 않는다. 보고서 묶음은 단일 고정 root와 검토된 10개 member의 exact allowlist를 사용한다. 경로 탈출·역슬래시 경로·중복·암호화·고압축·symlink·ZIP comment/extra metadata를 거부하고, Markdown은 안전한 UTF-8 텍스트, JSON은 중복 key·비정상 숫자·행 단위 key가 없는 문서만 허용하며, 내장 snapshot bytes도 설정 snapshot과 일치해야 한다. reports-only ZIP 한도는 10 MiB다. 관리체계 양식은 고정 25열 header, 현재 원자료와 일치하는 824개 행, 고유 행 ID·원본행·권역+일련번호 연결키, 수식 prefix 금지, 편집 대상 관리 메타데이터 셀 공란 계약을 통과한 CSV이며 최대 5 MiB다. 두 응답 모두 `Cache-Control: private, no-store`다.

관리체계 양식은 로컬 연구자 작업을 위한 행 연결키를 포함할 수 있으므로 공개 모드와 production에는 route가 존재하지 않는다.

## 5. 화면

### 프로젝트 목록

- local snapshot이 검증되면 관측 연구 프로젝트 카드를 표시한다.
- snapshot이 없는 공개 모드에서는 관측 연구 카드를 숨기고 실자료 기능 잠금을 표시한다.
- React는 `/health/live`의 엄격한 runtime 계약이 `local_dev`와 관측 feature 활성화를 함께 확인한 경우에만 provider와 route를 구성한다. 공개 모드의 관측 URL은 generic 404이며 관측 API 요청을 만들지 않는다.
- 관측 endpoint 오류가 있어도 합성 값으로 대체하지 않는다.

### 연구 개요

- 분석 단위·분석법·브라우저 공개 경계
- 독립 포장·완전사례·권역·지역·후보지표 집계
- 주분석 성분·설명분산·bootstrap·변환 공통 신호
- 검증된 로컬 보고서와 관리체계 양식 export

### 데이터·QC

- 완전사례 선별 흐름과 결측 무대치 정책
- 입도 검토·결측·용적밀도/공극률 중복 처리
- 미생물다양성·유효규산의 `excluded_by_study_design` 구분
- 채취연도·깊이·관리체계·외부 준거·AP 명칭의 메타데이터 한계

### 대표지표 근거

- 주분석 선발집합과 bootstrap 빈도
- 원값·권역 중심화 Jaccard 민감도
- A군 영역 안정 후보, B군 민감도 검토 후보, C군 기록 유지
- PCA 선발과 건강 방향·점수화를 명시적으로 분리

### 권역 비교

- 순열 Kruskal-Wallis와 BH-FDR 집계
- epsilon-squared 상대 막대와 실제 값
- 관찰자료 omnibus 결과를 관리효과·인과효과·권역 등급으로 해석하지 않는 경고

### SHI 개발 게이트

- SHI 점수화, 관리체계 비교, 외부 타당화, 운영 공개의 상태와 해제 조건
- 건강 방향 → 점수곡선/기준분포 → 가중치 → 외부 타당화 순서
- 빈 관리체계 정보를 지역으로 대체하지 않음

## 6. 로컬 실행

```bash
uv run --project backend python scripts/build_observed_research_snapshot.py

SNAPSHOT=storage/research-data/analysis-v0.1/site_snapshot_v0_1.json
REPORT=storage/research-data/analysis-v0.1/site_reports_v0_1.zip
TEMPLATE=storage/research-data/analysis-v0.1/management_metadata_template_v0_1.csv

SOIL_MODE=local_dev \
SOIL_DATABASE_URL=sqlite+pysqlite:///./storage/soil-health-local.db \
SOIL_AUTO_CREATE_SCHEMA=true \
SOIL_SPA_DIST_DIR="$PWD/dist" \
SOIL_OBSERVED_RESEARCH_ENABLED=true \
SOIL_OBSERVED_DOWNLOADS_ENABLED=true \
SOIL_OBSERVED_RESEARCH_SNAPSHOT_PATH="$PWD/$SNAPSHOT" \
SOIL_OBSERVED_RESEARCH_SNAPSHOT_SHA256="$(sha256sum "$SNAPSHOT" | cut -d' ' -f1)" \
SOIL_OBSERVED_RESEARCH_REPORT_PATH="$PWD/$REPORT" \
SOIL_OBSERVED_RESEARCH_REPORT_SHA256="$(sha256sum "$REPORT" | cut -d' ' -f1)" \
SOIL_OBSERVED_MANAGEMENT_TEMPLATE_PATH="$PWD/$TEMPLATE" \
SOIL_OBSERVED_MANAGEMENT_TEMPLATE_SHA256="$(sha256sum "$TEMPLATE" | cut -d' ' -f1)" \
uv run --project backend uvicorn soil_health.main:app --host 127.0.0.1 --port 8000 --no-proxy-headers
```

브라우저 경로: `http://127.0.0.1:8000/projects/observed-upland`

## 7. 검증

- backend integration test: mode·loopback peer/Host 경계, startup preload, strict schema·교차 불변식, checksum/권한/symlink, 추가 row field, ZIP·CSV 계약
- frontend component test: runtime mode gate, 공개 관측 API 무요청·generic 404, 개요·대표지표·권역·SHI 게이트, 추가 row-level 필드 fail-closed
- 전체 lint·typecheck·test·build
- local full-stack API와 SPA deep-link smoke
- 공개 desktop·390×844와 로컬 관측 5개 route browser matrix에서 overflow·콘솔 오류·핵심 문구·공개 관측 API 0건 확인
- Git tracked 파일에 `storage/`, workbook, row ID, 주소, 위치, 측정 행이 없는지 유출 검사
- `python scripts/verify_private_research_boundary.py`로 Git·Docker context·snapshot·웹 보고서 archive·권한을 함께 검사

## 8. 배포 경계

이 기능을 구현한 사실은 공개 관측 연구 서비스를 활성화한 것이 아니다. 공개 서비스(운영 VPS의 `public_demo` 모드)는 관측 연구 route를 mount하지 않으며, 공개 화면은 행 단위 자료가 없는 정적 집계 아티팩트(`frontend/public/*.json`)만 제공한다. 관측 연구 route를 production에 mount하거나 snapshot을 Git/컨테이너 image/object storage에 넣는 변경은 별도 보안·발행 승인 없이는 금지한다.

### 브라우저 로컬 사용자 자료 경계 (2026-08-30)

사용자 CSV 경로는 위 서버측 관측 원자료 경계와 별개다. 파일은 API·object storage로 전송하지 않고 브라우저에서
파싱한다. 저장하는 값은 작목별 canonical 21지표의 완전사례 숫자, 최대 40자 권역, QC 건수, 파일명,
원본/분석입력 SHA-256뿐이다. 농가명 등 선택하지 않은 열은 열 이름만 QC에 기록하고 셀 값은 저장하지 않는다.
논·밭 혼합·알 수 없는 작목·필수 지표 누락·독립 포장 완전사례 10행 미만(2026-11-11 개정, 10~29행은 경고)·손상 localStorage는 fail-closed한다.
연구자가 업로드 때 한 행=한 독립 포장시료임을 확인해야 하며, 권역은 PCA 재표집 군집으로 대체하지 않는다. 사용자 자료에는
측정방법 동등성을 확인하지 못한 문헌 절대기준을 자동 적용하지 않고 코호트 관측분포 기준을 기본으로 쓴다.
계정 동기화, 서버 백업, 공유, XLSX 직접 파싱은 이 계약에 포함되지 않는다.

## 9. 논(paddy) 스냅샷 v0.1 (밭 준용, feat/paddy-snapshot 2026-08-11)

밭 v0.1 절차·설정을 준용해 전국 유기농 논 800포장 자료의 관측 스냅샷을 만들었다. 원본 xlsx(PII 포함)는 어떤 코드도 열지 않는다.

- **사설 파이프라인**(`storage/research-data/tools/*_paddy.py`, gitignore): 왜도 변환계획+지표사전 → PCA-MDS 파일럿(주=변환·민감도=원값, 각 bootstrap 1,000·무실패)·권역중심화 민감도 → 권역 순열 Kruskal–Wallis(4,999·BH-FDR, 21지표) → 근거표 종합 → 실행 매니페스트 검증. seed는 논 전용(20260811)으로 문서화한다.
- **빌더**: `scripts/build_observed_research_snapshot_paddy.py`는 절대 PRIVATE_ROOT에서 집계·비식별 CSV(권역+가명 PF-####+측정값)만 읽어 `ObservedPaddyResearchSnapshot`(pydantic `extra=forbid`, strict)로 검증하고, 비공개 `site_snapshot_paddy_v0_1.json`(권한 600)과 **공개** `frontend/public/observed-snapshot-paddy-v0.1.json`(비공개본 verbatim, 밭 공개본과 동일 비식별 수준)을 동시에 쓴다.
- **스키마 차이**(`observed-paddy-site-snapshot-v0.1`): 지표 카탈로그 21 = 밭 21 − EC + 유효규산; `land_use="논"`; `localities`는 **null**(주소·GPS 비식별 미사용 — 시군 집계 미공개, 권역=도 단위 유지); 영역별 PCA 진단을 생략해 지표별 `domain_transformed_frequency`/`domain_raw_frequency`는 **null**이고 evidence tier는 도메인 안정이 아니라 **전체행렬 합의**(`A_full_matrix_consensus_candidate`)로 산정한다. 관리체계 양식은 논에서 생성하지 않는다(관리열 없음). 매니페스트에 두 생략을 기록한다.
- **정직성 경계**: 논 자료에 대한 연구자 개별 확인(사용자확인) 라벨을 만들지 않는다. 문헌 주장을 지어내지 않는다. QC는 분석본 CSV+적재 매니페스트에서만 도출한다(원본 미열람). EC 부분측정(500/800) 후보 제외 사유를 QC 항목으로 노출한다.
- **서빙**: 논은 비공개 API 엔드포인트가 없다. 공개·로컬 모드 모두 정적 공개 아티팩트를 읽는다. 관측 스냅샷 공급자는 각 시스템 셸(`ObservedResearchShell`) 안으로 내려 시스템별 아티팩트 경로를 사용한다. 논 `hasSnapshot=true`로 데이터·QC/권역 자료 참고 화면을 노출한다.
- **코호트**: 원자료 800 · 완전사례 799 · 제외 1(PF-0201, urease 결측) · 8권역(도) · 후보 21 · 안정키(권역+시료번호) 800.
