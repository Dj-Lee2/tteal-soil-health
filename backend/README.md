# Soil Health FastAPI backend

유기농 밭 토양건강성 평가모형 웹의 FastAPI 백엔드다. 기본 실행 모드는 가장 제한적인
`public_demo`(공개 서비스 모드, 이름은 초기 데모 시절 명칭)이며, 공개 API는 health/version과
호출자가 보낸 행렬만 계산하는 무상태 계산 라우트뿐이다. 서버에 있는 어떤 연구자료도 공개 모드에서
읽지 않으며, 실제 연구자료·비밀값·검증되지 않은 점수·등급·권고는 포함하지 않는다.

## 개발 명령

Python 3.12와 [`uv`](https://docs.astral.sh/uv/)를 사용한다.

```bash
uv sync --all-groups
uv run alembic upgrade head
SOIL_MODE=local_dev \
SOIL_DATABASE_URL=sqlite+pysqlite:///./soil_health_dev.db \
SOIL_AUTO_CREATE_SCHEMA=true \
uv run uvicorn soil_health.main:app --reload --host 127.0.0.1 --no-proxy-headers

uv run pytest
uv run ruff check .
uv run ruff format --check .
uv run mypy
```

`SOIL_AUTO_CREATE_SCHEMA`는 local development 편의 기능이다. production에서는
Alembic migration만 사용하며 이 값을 켤 수 없다.

## 제품 모드와 경계

- `public_demo` (기본): `/health/*`, `GET /api/v1/version`, `POST /api/v1/compute/mds`만
  mount한다(문헌 Q&A `POST /api/v1/qa`는 `SOIL_OPENAI_API_KEY`가 있을 때만 추가). DB가 필요
  없고(`/health/ready`가 `database: not_required`), OpenAPI 문서 경로는 닫히며 요청 body는
  16 KiB(계산 라우트만 4 MiB)로 제한한다. 합성 데모 API(`/api/v1/demo/*`)는 2026-08-08에
  제거됐고 `scripts/verify-public-demo.py`가 재등장을 막는다.
- `local_dev`: 고정된 `local-dev-actor`의 owner scope로 프로젝트 CRUD와 최대
  5 MB UTF-8 comma wide CSV → immutable mapping revision → QC → warning 승인 →
  freeze 수직 흐름을 활성화한다. 업로드마다 `synthetic_fixture` 또는
  `approved_deidentified` 분류와 명시적 local-development 승인이 필요하다.
  파일 bytes는 local DB에만 저장되며 저장소에 추가하면 안 된다. 전체 `local_dev`
  요청은 loopback peer와 loopback/localhost `Host`만
  허용하며 `Forwarded` 계열 header를 신뢰하지 않는다. aggregate-only 관측 연구는
  명시적 feature flag와 별도 path+SHA-256 pair가 모두 있어야 제공한다.
- `production`: local route를 mount하지 않는다. PostgreSQL과 Google
  OIDC 설정 guard가 필수다. `/api/v1/me`는 검증된 서버측 OIDC session actor가
  없으면 401로 실패하며, 이 기반에는 브라우저 OIDC flow나 client-side token
  신뢰 로직을 넣지 않는다. `SOIL_REAL_DATA_ENABLED=true`는 서버측 암호화,
  versioning, 독립 backup을 포함한 object-storage safety flag와 설정이 모두
  있어야 validation을 통과한다. 현재 기반은 production 실자료 route를
  제공하지 않는다.

환경변수 이름은 저장소 루트 [`.env.example`](../.env.example)에만 적혀 있다. 실제 값은
커밋하지 않는다. `tests/unit/test_config.py`가 `Settings` 필드와 그 목록의 정합을 가드한다.

## 관측 연구 aggregate adapter

`local_dev`의 `GET /api/v1/research/observed-upland`는
`SOIL_OBSERVED_RESEARCH_ENABLED=true`와
`SOIL_OBSERVED_RESEARCH_SNAPSHOT_PATH`와
`SOIL_OBSERVED_RESEARCH_SNAPSHOT_SHA256`이 모두 있을 때만 동작한다. 다음 경계를
강제한다.

- 공개·production 모드에서는 관련 설정 자체를 거부하고 route를 mount하지 않음
- startup에서 최대 1 MiB UTF-8 JSON, SHA-256 일치, 심볼릭 링크 거부, owner-only 파일 권한을 검증하고 메모리에 1회 고정
- strict `ObservedResearchSnapshot`의 모든 중첩 모델에 `extra=forbid`, strict type, 유한 수치와 과학적 교차 불변식 적용
- `synthetic=false`, `validation_level=exploratory`, `row_level_measurements_included=false`
- 원본 미수정·외부 업로드 미수행 경계
- 행 ID·주소·위치·측정값·점수 field 부재
- `Cache-Control: private, no-store`와 `X-Robots-Tag: noindex`

allowlist generator가 만든 reports-only ZIP과 관리체계 CSV export도 startup에서 고정
path·checksum·member/header/행 수 계약을 검증해 메모리에 고정하며, 사용자 입력 path는 받지 않는다. 상세 계약과 로컬 실행법은
[`docs/specs/observed-research-workspace-v0.1.md`](../docs/specs/observed-research-workspace-v0.1.md)를
따른다.

## 무상태 계산 라우트 `POST /api/v1/compute/mds`

`backend/src/soil_health/api/routes/compute.py`가 제공하며 모드와 무관하게 mount된다.
`/api/v1/research/*`(비공개 관측 자료 제공)와 성격이 다르다 — 서버에 있는 어떤 자료도 읽지
않고, 요청 body의 `columns`(지표별 관측값 열)와 선택적 `cluster_index`(행별 익명 군집 번호)만
계산해 집계를 돌려준다. 여기 두는 이유는 군집(시군) 단위 재표집이다. 시군을 통째로 뽑아
최대 2,000회 다시 적합하는 계산은 브라우저에서 감당하기 어렵고, 행 단위로 재표집하면 안정성을
과대평가한다.

- 계산은 `soil_health/analysis/mds_compute.py`(numpy)가 수행하며, 브라우저의
  `frontend/src/observed/mds-analysis.ts`와 **같은 절차**다. 같은 입력이면 같은 대표지표가
  나와야 하고 그 일치는 `backend/tests/test_mds_compute.py`가 지킨다.
- 응답은 고유값·설명분산·적재량·유지 성분 수·선발 지표와, 요청 시 재표집 안정성(선발 빈도와
  Wilson 구간, Jaccard 중앙값·5백분위)이다. 점수·등급·가중치·예측·권고 field는 없다.
- 상관 방식·성분 수 규칙·선발 규칙이 허용값 밖이면 `422`, 행렬이 계산 불가하면
  `422 invalid_matrix`로 실패한다.
- 계산 슬롯은 작업자 1개당 동시 2개이며 추가 요청은 최대 8초 기다린다. 이후에도 자리가
  없으면 `503`과 `Retry-After: 3`을 반환한다. 클라이언트는 지터를 넣어 재시도한다.
- 재표집에는 20초 시간 예산을 적용한다. 예산 도달 시 완료한 반복이 100회 이상이면
  `completed/iterations`와 경고를 함께 반환하고, 100회 미만이면 `422`로 거부한다.
  참조 PCA 적합 한 회는 중단할 수 없어 실제 총 처리 시간은 예산보다 조금 길 수 있다.
- `backend/pyproject.toml`의 `soil-mds-analysis-engine`(로컬 `analysis_engine`) 의존성은 남아
  있으나 현재 `backend/src`·`backend/tests`는 `soil_mds`를 import하지 않는다. 제거는
  `Dockerfile`의 `analysis_engine` 동봉과 함께 결정할 배포 구성 사항이다.

## DB migration

```bash
SOIL_DATABASE_URL=postgresql+psycopg://... uv run alembic upgrade head
```

초기 migration은 프로젝트, 데이터셋/버전, mapping revision, QC run, immutable
warning approval, freeze snapshot, 분석 실행 provenance metadata 테이블을 만든다.
운영 DB에는 이 저장소 작업만으로 migration을 적용하지 않는다.
