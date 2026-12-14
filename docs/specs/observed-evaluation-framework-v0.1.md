# 관측 유기농 밭 평가모형 설계·비교 실험실 v0.1 기능 계약

## 1. 목적

참고 PDF의 5단계 토양건강성 평가체계(후보 지표 → 대표지표 선발 → 점수화 → 가중치·통합 → 비교·검증)를
연구자가 웹에서 **후보 방법으로 등록·비교**할 수 있게 하되, 실제 지표 점수·가중치·등급·SHI를 만들지
않는다. 이 기능의 주장 유형은 `exploratory_model_design`이다.

기존 관측 연구공간(`observed-upland`, `exploratory_indicator_selection`)의 v0.1 snapshot 계약은
변경하지 않는다. 평가체계는 별도 artifact와 별도 local-only endpoint로 분리한다.

## 2. 제품 모드

| 모드 | 관측 연구 집계 | 평가 설계 framework |
|---|---:|---:|
| `public_demo` | route 미장착 | route 미장착 |
| `local_dev` | snapshot 구성 시 | 관측 기능이 켜지고 framework를 구성한 경우만 |
| `production` | route 미장착 | route 미장착 |

합성 PCA-MDS 데모(API `/api/v1/demo/*`)는 실측 중심 방침에 따라 2026-08-08 모든 모드에서 제거했다
(당시 계약: [`functional-mvp-v0.1.md`](./functional-mvp-v0.1.md), 역사 기록).

평가 framework 환경변수는 `local_dev` 이외 모드에서 설정 검증 단계부터 거부한다. `local_dev`에서도
`SOIL_OBSERVED_EVALUATION_ENABLED=true`와 `SOIL_OBSERVED_RESEARCH_ENABLED=true`가 함께 필요하며,
평가 기능은 관측 연구 기능 없이는 활성화할 수 없다. 애플리케이션 모드만 경계로 쓰지 않고 client peer와
`Host`가 loopback인지 서버 middleware에서 확인한다.

## 3. 데이터 흐름

1. `scripts/build_observed_evaluation_snapshot.py`가 승인된 설계 constants(방법 registry, 단계 게이트,
   과학적 경계)와 이미 만들어진 관측 snapshot의 **원본 workbook SHA-256·후보 지표 수·생성시각만** 읽어
   framework를 만든다. 원본 workbook, 행 단위 측정 CSV, 지역별 원행은 읽지 않는다.
2. 출력은 git-ignored `storage/research-data/analysis-v0.1/evaluation_framework_v0_1.json`에만 쓰고
   권한을 `600`으로 설정한다.
3. framework의 22→21 계보 분석 후보는 승인된 21개 지표 카탈로그와 정확히 일치하고, 지표 사전 checksum과
   원본 해시가 관측 snapshot과 교차 검증된다.
4. FastAPI는 startup에서 고정 path의 일반 파일·owner-only 권한·크기·SHA-256·내용 계약을 모두 검증한 뒤
   메모리에 1회 고정한다. 그리고 로드된 관측 snapshot과 원본 해시·후보 지표 수·주장 유형이 일치하는지
   교차 확인한다. 하나라도 실패하면 서버가 시작되지 않는다.
5. Pydantic `extra=forbid`, `strict`, `frozen` 계약을 통과한 framework만 반환한다. 스키마에는 점수·
   가중치·등급을 담을 수 있는 필드가 없다.
6. React는 같은 필드·교차 불변식을 다시 엄격하게 정규화한다. 승인되지 않은 필드, `PASS` 게이트,
   깨진 계보 수, 중복 method ID가 하나라도 있으면 화면을 열지 않는다.
7. React StrictMode의 effect 재실행에서도 framework 요청은 provider lifecycle당 1회만 시작한다.

### 3-1. 공개본 파생 — `frontend/public/model-design-framework-v0.1.json`

공개 화면 `/model-design`이 정적으로 읽는 `frontend/public/model-design-framework-v0.1.json`은
위 빌더 출력의 **verbatim 복사본**이다. 별도 변환·필터 단계는 없다.

- 사설 입력(관측 snapshot)에서 파생되는 값은 `generated_at_utc`(snapshot 생성시각)와
  `base_snapshot.source_sha256`(원본 workbook SHA-256) 2개뿐이며 둘 다 원자료가 아닌 메타데이터다.
  나머지 내용 전부(방법 registry·단계 게이트·22→21 계보·점수화 후보·과학적 경계·참고 provenance)는
  이 저장소 안의 빌더 정적 테이블과 승인된 21개 지표 카탈로그에서 나온다.
- **재생성 절차(사설 자료 보유 기계에서):** `python scripts/build_observed_evaluation_snapshot.py`
  실행 후 출력 `storage/research-data/analysis-v0.1/evaluation_framework_v0_1.json`을
  `frontend/public/model-design-framework-v0.1.json`으로 복사한다. 빌더는 사설 트리 밖에 직접 쓰기를
  거부하므로 복사가 공개 단계다. 포맷은 빌더의 canonical dump(`ensure_ascii=False`·`indent=2`·
  `sort_keys=True`·끝 개행)를 그대로 유지한다.
- **사설 입력이 없는 환경에서 수정할 때:** 인용·문구 등 정적 내용은 빌더 테이블
  (`SCORING_CANDIDATES`·`METHODS` 등)과 공개본을 **함께** 고친다. 정합은
  `backend/tests/unit/test_framework_artifact_parity.py`가 게이트에서 강제한다 — 공개본이 빌더
  테이블과 1바이트라도 어긋나면 실패한다(2026-08-05 수기 병행 수정에서 확인된 표류 위험의 재발 방지).

## 4. API

### `GET /api/v1/research/observed-upland/evaluation-framework`

- `local_dev`에서 관측 연구와 평가 기능이 모두 켜진 경우에만 route를 mount한다.
- 전체 `local_dev` 앱은 loopback peer와 loopback/localhost `Host`만 허용하고 proxy header를 신뢰하지 않는다.
- 고정 `local-dev-actor` dependency를 통과해야 한다.
- `Cache-Control: private, no-store`, `Pragma: no-cache`, `X-Robots-Tag: noindex`를 반환한다.
- 최대 framework 크기는 512 KiB, owner-only 파일이어야 한다.
- feature flag 또는 path·SHA-256 pair가 없으면 route 자체를 mount하지 않아 generic `404 route_not_found`다.
- checksum·권한·JSON·strict schema·base 교차검증이 틀리면 startup이 실패한다.

응답에 허용되는 범주:

- 참고 provenance(제목·SHA-256·작성 메타데이터·해석 상태)와 base snapshot 교차 링크
- 22→21 지표 계보와 지표별 포함·제외 근거
- 방법별 이름·계열·상태·요약·공식 참조·근거·주의사항
- 5개 단계 게이트의 상태와 해제 조건, 운영 공개 게이트
- 과학적 경계와 지원하지 않는 사용

금지되는 범주:

- 지표 점수, 가중치 값, 등급, 임계값, SHI, 예측 R²/RMSE
- 원본·가명 row ID, Excel 행 번호, 인증번호, 주소, 좌표, 필지 식별자
- 개별 포장의 측정값 또는 파생 점수

## 5. 화면

기존 `/projects/observed-upland/shi`(SHI 개발 게이트)를 진입점으로 유지하고, 그 아래에 nested 5단계를 둔다.

- `/projects/observed-upland/shi` — 게이트 요약(기존 SHI 화면)
- `/projects/observed-upland/shi/candidates` — 22→21 지표 계보와 포함·제외 근거
- `/projects/observed-upland/shi/selection` — EO/PCA/RMDS/네트워크 방법 카드
- `/projects/observed-upland/shi/scoring` — 승인된 선형 점수 형태와 점수함수 후보 상태
- `/projects/observed-upland/shi/integration` — 가중치·통합식·비교 진단 방법 카드
- `/projects/observed-upland/shi/validation` — 검증 방법, 5단계 게이트, 운영 공개 잠금, 과학적 경계

`ObservedEvaluationProvider`는 nested route 진입 시에만 요청한다. 공개 모드에서는 관측 route 자체가
없으므로 평가 provider·route가 만들어지지 않고 평가 API 요청도 0건이다.

UI 원칙:

- method card마다 `사용 가능`·`탐색만 가능`·`근거 부족`·`차단` 상태와 근거·주의사항을 함께 표시한다.
- 적재량·공통성·중심성을 건강 중요도라고 쓰지 않는다.
- 실제 점수·등급·권고는 validation 게이트 통과 전 잠금이며 화면에 만들지 않는다.
- 작은 화면 390px 이상에서 가로 넘침이 없고 주요 터치 영역은 최소 44px다.

## 6. 분석 엔진 primitive

`analysis_engine/src/soil_mds/evaluation/`에는 투명한 수학 primitive만 승인한다.

- `scoring.py`: 선형 상향·하향·최적범위형. caller가 단위·경계를 명시하고 출력은 명시적 `[0, 척도]`로 clip.
- `weighting.py`: 등가 baseline, 정규화, 영역×지표 유효가중치(이중 가중 가시화).
- `integration.py`: 단순가법 baseline(순서 불변). Nemerow(최저점수 민감성)와 면적법(순서 의존성)은
  성질을 시험으로 드러내는 진단용으로만 구현.

15종 비선형 함수·AICc 자동선택·CND 절대평가·SI 최대화는 구현하지 않는다. golden·property 시험으로 범위·
단조성·경계·순서 의존성·지표 수 의존성을 고정한다.

## 7. 로컬 실행

```bash
uv run --project backend python scripts/build_observed_research_snapshot.py
uv run --project backend python scripts/build_observed_evaluation_snapshot.py

SNAPSHOT=storage/research-data/analysis-v0.1/site_snapshot_v0_1.json
FRAMEWORK=storage/research-data/analysis-v0.1/evaluation_framework_v0_1.json

SOIL_MODE=local_dev \
SOIL_DATABASE_URL=sqlite+pysqlite:///./storage/soil-health-local.db \
SOIL_AUTO_CREATE_SCHEMA=true \
SOIL_SPA_DIST_DIR="$PWD/dist" \
SOIL_OBSERVED_RESEARCH_ENABLED=true \
SOIL_OBSERVED_RESEARCH_SNAPSHOT_PATH="$PWD/$SNAPSHOT" \
SOIL_OBSERVED_RESEARCH_SNAPSHOT_SHA256="$(sha256sum "$SNAPSHOT" | cut -d' ' -f1)" \
SOIL_OBSERVED_EVALUATION_ENABLED=true \
SOIL_OBSERVED_EVALUATION_SNAPSHOT_PATH="$PWD/$FRAMEWORK" \
SOIL_OBSERVED_EVALUATION_SNAPSHOT_SHA256="$(sha256sum "$FRAMEWORK" | cut -d' ' -f1)" \
uv run --project backend uvicorn soil_health.main:app --host 127.0.0.1 --port 8000 --no-proxy-headers
```

브라우저 경로: `http://127.0.0.1:8000/projects/observed-upland/shi/candidates`

## 8. 검증

- backend integration test: mode·loopback 경계, startup preload, strict schema·교차 불변식, base 원본 해시
  일치, checksum/권한, 추가 필드·PASS 게이트·중복 method·깨진 계보 fail-closed
- analysis engine golden/property test: 선형 점수 범위·단조성·경계, 가중치 합·유효가중, 단순가법 순서
  불변, 면적법 순서 의존, Nemerow 최저점수 민감성
- frontend component test: runtime mode gate, 공개 평가 API 무요청·generic 404, 5단계 렌더, 점수 미표시,
  추가 필드·PASS·계보 오류 fail-closed
- 전체 lint·typecheck·test·build
- 공개 desktop·390×844와 로컬 평가 6개 route browser matrix에서 overflow·콘솔 오류·점수 미표시 확인
- `python scripts/verify_private_research_boundary.py`로 Git·Docker context·framework 권한·점수/행단위 금지
  key를 함께 검사

## 9. 배포 경계

이 기능을 구현한 사실은 공개 평가 서비스를 활성화한 것이 아니다. 공개 서비스(운영 VPS의
`public_demo` 모드)는 평가 route·framework를 mount하지 않는다. 평가 framework를 production에 mount하거나
Git/컨테이너 image/object storage에 넣는 변경은 별도 보안·발행 승인 없이는 금지한다.
