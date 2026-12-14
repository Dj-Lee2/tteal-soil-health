# 프로젝트 상태

## 현재 단계

공개 제품은 `frontend/` React·TypeScript 화면과 FastAPI `public_demo`(health·version·compute·qa)로 구성됩니다. 제공 자료 밭 814·논 799포장의 비식별 파생본 또는 연구자가 브라우저에서 직접 불러온 CSV·엑셀로 프로젝트를 만들고, 0 자료 확인~6 건강성 평가와 내 포장 진단을 사용합니다. 내 파일·프로젝트·평가체계는 브라우저에만 저장하고 서버로 전송하지 않습니다. 제공 자료의 선발 안정성 계산만 공개 집계 자료를 사용해 서버에서 실행합니다. 지수·등급은 탐색적 계산값이며 확정 기준이나 관리 권고가 아닙니다. `local_dev` DB·업로드·비공개 관측 API는 코드와 선택 의존성(`backend[local]`)으로만 유지되며 공개 이미지에 포함되지 않습니다. 2026-08 이전의 합성 데모·설계 실험실 기록은 아래 구현 이력과 보관 문서에 남아 있으나 현행 공개 흐름을 설명하지 않습니다.

## 구현 이력 (초기 단계 포함)

다음 목록에는 현재 공개 제품에서 더 이상 쓰지 않는 초기 연구·합성 데모의 구현 기록도 포함합니다.

- 초기 전달 원본 UI의 보존 파이프라인은 2026-11 제거(기록은 Git 이력)
- 편집 가능한 React 19 + TypeScript 단계형 UI
- 데스크톱과 390×844 모바일 반응형 레이아웃
- 데이터 중심 작업공간(2026-10-02 구조 정리, [ADR 0007](decisions/0007-site-structure-cleanup.md)): 사이드바 하나(260px ↔ 56px, 접힌 채 마우스를 올리면 펼침)가 프로젝트 밖에서는 새 분석·프로젝트 목록·자료 관리·방법·근거를, 안에서는 목록으로 돌아가기·프로젝트 카드·`0 자료 확인~5 검증·저장`·결과(내 포장 진단·방법·근거)를 보여준다. `/home`=프로젝트 목록, `/new`=자료 고르기 한 화면(같은 자료 프로젝트가 있으면 이어서 할지 확인), 작업 개요 화면 없음, 옛 주소는 새 자리로 넘김
- 브라우저 로컬 엑셀/CSV: `.xlsx`·`.xlsm`·`.csv`·`.tsv`를 서버 전송 없이 파싱, 논·밭 자동판정, 혼합·미확정 fail-closed, 측정한 지표만으로 분석(최소 1개, 사용자 지표 추가, |r|≥0.95 중복 지표 제안·확정)·독립 포장 완전사례 10행 이상(30행 미만은 화면마다 안내, 2026-11-11)·값이 없는 지표 열 자동 제외와 한 행=한 독립단위 확인, 원본/분석입력 SHA-256 분리, 분석 엔진 연결
- `local_dev` 서버 저장형 엑셀/CSV: `.xlsx`·`.xlsm`·`.csv`·`.tsv` 미리보기 검증, legacy `.xls` 차단, 확정 저장 시 프로젝트·데이터셋·데이터 버전과 원본 파일 SHA-256 보관
- FastAPI same-origin `/api/*`, `/health/*`, SPA deep-link routing
- 알 수 없는 API와 문서 경로의 JSON 404, 보안·no-store header
- 합성 fixture 72 독립 단위·12 지표와 단일 기계 판독형 지표 사전
- PCA-MDS v0.1 계산
  - 한 행=한 분석·재표집 단위, `G≥30`, `G>p`
  - 표본 z-score(`ddof=1`)와 상관행렬 SVD PCA
  - 기본 1,000회 Monte Carlo parallel analysis 95백분위
  - 연속 선두 성분 유지, Kaiser/cumulative 비교 옵션
  - Kaiser-normalized Varimax와 PC/RC 축 분리
  - 공통성 적격 집합, 적재량 후보, Spearman 중복 제거
  - 기본 1,000회 독립 site 재표집, selection frequency·Wilson Monte Carlo 구간·Jaccard·영역 포함 빈도
  - fixture/source/dependency hash와 런타임 provenance
- public demo 요청 본문의 외부 자료·URL·파일 필드 차단
- process-local 계산 quota·동시성 제한과 설정별 bounded result cache
- `local_dev` 프로젝트·CSV·매핑·QC·경고 승인·immutable 동결 백엔드 경로
- `local_dev` 관측 연구 aggregate workspace
  - private storage의 집계 snapshot generator와 권한 `600`
  - path+SHA-256 pair, 크기 제한, 심볼릭 링크 거부, strict schema
  - 명시적 feature gate, loopback peer/Host 경계, startup fail-closed artifact preload
  - snapshot 과학적 교차 불변식과 reports-only ZIP·관리 CSV 구조 검증
  - 연구계약·QC·대표지표·민감도·권역 이질성·SHI 개발 게이트 UI
  - allowlist 기반 reports-only archive와 검증된 관리체계 양식 local export
  - `storage/**` Git·Docker build context 제외와 owner-only 권한 검사
  - public/production mode 설정 거부, route 미장착, 프런트 관측 API 무요청·generic 404
- `local_dev` 평가모형 설계·비교 실험실 (Phase 1, `exploratory_model_design`)
  - 참고 PDF 5단계 후보 방법 registry와 22→21 지표 계보를 담은 별도 strict framework artifact·local-only endpoint
  - 관측 snapshot과 원본 해시·지표 사전 checksum 교차 검증, owner-only·SHA-256·startup preload
  - 방법별 `사용 가능`/`탐색만 가능`/`근거 부족`/`차단` 상태와 5단계 게이트(현재 CONDITIONAL/BLOCKED)
  - 분석 엔진 투명 primitive(선형 점수·등가/유효 가중·단순가법)와 Nemerow·면적법 성질 진단, golden/property 시험
  - 공개 브라우저 PCA의 Kaiser 자동 기본값과 직접 성분 수 시나리오, 선택 지표 기준 4종 가중치 미리보기·③/④단계 핸드오프
  - PCA 공통성·분산비율은 현재 선발 시나리오의 유지 성분·대표 성분을 사용하며, RMDS·NA·EO에서는 PCA 전용 가중치를 차단
  - `mds-handoff-v2`/`shi-framework-v2`에 방법·원값/전처리 입력·상관법·성분 유지·대표 성분·설명분산·가중치 출처를 저장하고, v1 저장체계는 계산 의미가 달라 별도 감지·분리
  - 공개 SHI·점수·등급은 정적 비식별 아티팩트와 브라우저 계산으로 제공하고, 비공개 평가 framework API·원자료 경로는 계속 feature gate 뒤에 유지
- React, 분석 엔진, 백엔드, full-stack smoke CI

## 공개 계산과 과학적 주장 경계

현재 공개 서비스는 `exploratory_indicator_selection`과 탐색적 SHI v0.1을 제공합니다. 관측 분포와 현재 설정을 이용해 SHI 점수·등급을 계산하고 방법별 내부 일치도를 비교할 수 있지만, 이를 최종 타당화·예측 성능·인과 효과로 해석하지 않습니다.

현재 공개 계산이 확정하지 않는 것은 다음과 같습니다.

- 지표 방향성·점수식·가중치의 최종 표준
- 독립 외부 준거에 대한 예측 R²·RMSE 또는 판정 성능
- 관리체계의 인과 효과와 농가별 관리 권고
- 다른 연도·지역·토지이용으로의 일반화 가능성

RMDS-PCA·네트워크·전문가 지정 등은 방법 비교를 위한 탐색 기능입니다. 관리체계 비교와 외부 타당화는 메타데이터 표준화·독립 준거 확보 전까지 차단합니다.

## 비공개 원자료·추가 pilot 차단 조건

현재 승인된 2025.07 비식별 파생본 외에 새 원자료를 서버에 올리거나 비공개 연구 API를 운영하려면 다음 조건을 먼저 충족합니다.

- 대표 CSV와 한 행의 분석 단위, 최고 독립 단위, 반복 구조 확정
- 지표·단위·측정법·검출한계 사전
- Google OIDC 허용 사용자와 보존기간
- PostgreSQL과 승인된 암호화·versioning object storage
- 독립 backup과 실제 restoration 시험
- 로그 마스킹, quota, 감사 기록, 침해 대응 절차
- claim별 protocol과 외부·시간·공간 검증 설계

운영은 Hostinger VPS의 공개 정적 파생본만 사용하며, 비공개 원본 XLSX·주소·GPS·인증번호·행 연결키를 서버 이미지와 공개 저장소에 포함하지 않습니다.

## 과거 확인 기록 (현재 시험 수는 CI 결과 참조)

- 프런트엔드 420개 test(2026-10-02 디자인 시스템 통일 후), TypeScript typecheck, production build 통과
- 분석 엔진 191개 test 통과
- 백엔드 156개 unit/integration test 통과
- `PUBLIC_DEMO_SMOKE_OK`, 공개 모드 관측 API·download 404 확인
- `LOCAL_OBSERVED_FULL_STACK_OK`, snapshot·reports-only ZIP hash·6개 SPA deep-link 확인
- StrictMode에서도 runtime·관측 snapshot을 provider lifecycle당 각 1회만 요청하며, 관측 5개 화면의 SPA 이동·390×844 touch target을 browser smoke로 확인
- `PRIVATE_RESEARCH_BOUNDARY_OK`, Git private artifact 0·Docker storage 제외·owner-only artifact 확인
- 작업공간 6개·프로젝트 10개 화면 desktop·mobile browser smoke와 CSV 업로드→분석→새로고침 지속성 통과, console/JS error 0
- 공개 모드 관측 URL generic 404와 관측 API 요청 0건 확인
- 관측 연구 5개 화면 390×844: `documentElement.scrollWidth == clientWidth`, 비의도 overflow 요소 0
- 현재 제품 UI는 `frontend/index.html` → `dist/` 빌드만 배포하며, 옛 루트 HTML 동기화 검증은 제거

## 남은 연구·운영 작업

- 관리체계 메타데이터 표준화·코딩 검토 뒤 관리체계 비교 재개 여부 결정
- 독립 외부 준거를 확보한 뒤 SHI 외부 타당화
- 행 단위 비식별 공개본의 재식별·연계 위험을 데이터 버전마다 다시 검토
- 새 원자료 릴리스마다 private QC → 파생본 재생성 → CI → Hostinger 배포 → 라이브 hash 대조를 반복

상세 방법은 [`domain/mds-methodology-v0.1.md`](./domain/mds-methodology-v0.1.md), 공개 데모 계약은 [`specs/functional-mvp-v0.1.md`](./specs/functional-mvp-v0.1.md), 관측 연구공간 계약은 [`specs/observed-research-workspace-v0.1.md`](./specs/observed-research-workspace-v0.1.md), 평가모형 설계·비교 실험실 계약은 [`specs/observed-evaluation-framework-v0.1.md`](./specs/observed-evaluation-framework-v0.1.md)와 [`decisions/0004-observed-evaluation-framework.md`](./decisions/0004-observed-evaluation-framework.md)를 확인합니다.
