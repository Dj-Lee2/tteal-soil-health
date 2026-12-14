# ADR 0003: 백엔드는 Python 모듈형 모놀리스와 버전형 분석 엔진으로 구축

- 상태: 제안 — 비판 검토상 방향은 조건부 승인, 후속 게이트 전 `채택`·실자료 출시 금지
- 결정 주제: 백엔드 기술, 데이터 저장, 비동기 분석, 배포 경계

## 맥락

현재 프런트엔드는 연구자용 토양건강성 평가모형 구축 흐름을 보여주는 단일 HTML 프로토타입이다. 실제 업로드, 데이터 영속화, 통계분석, 모형 버전, 인증은 구현되지 않았다.

토양건강성 분석은 일반 CRUD뿐 아니라 파일 처리, 통계 계산, 재현성, 근거·단위·분석법 추적이 필요하다. 그러나 초기 단계에서 알고리즘별 서비스를 분리하면 배포와 변경 관리가 복잡해진다.

## 결정

1. 백엔드는 Python 3.12, FastAPI, Pydantic 2, SQLAlchemy 2, Alembic으로 구성한다.
2. 한 저장소와 한 도메인 코드베이스를 사용하는 모듈형 모놀리스로 시작한다.
3. 공개 `web/api`와 비공개 분석 worker는 같은 코드·패키지를 사용하고, CI에서 한 번 만든 동일 OCI image digest를 Railway에 배포하되 시작 명령만 분리한다.
4. FastAPI가 새 편집 가능 프런트엔드와 `/api/v1`을 같은 origin에서 제공한다. 기존 인라인 prototype은 인증 cookie·실자료와 분리한 demo/design asset으로만 보존한다.
5. PostgreSQL에는 사용자, 프로젝트, 데이터·모형 버전, 실행 상태, `jobs`, provenance, 요약 결과를 저장한다.
6. 원본·정제 Parquet·분석 산출물은 비공개 S3 호환 bucket에 저장하고 체크섬을 PostgreSQL에 기록한다. Railway Bucket은 서버측 암호화·versioning·object lock·lifecycle이 없어 합성 fixture 개발에만 사용한다. 실제 연구자료는 서버측 암호화·versioning·독립 backup을 지원하는 저장소 adapter에서만 허용한다.
7. 초기 업로드·QC부터 PostgreSQL job lease를 사용하는 worker를 둔다. Redis·Kafka는 실제 큐 병목이 측정될 때만 별도 ADR로 검토한다.
8. 분석 코어는 FastAPI와 DB에 의존하지 않는 순수 Python 모듈로 구현한다.
9. 동결된 데이터 버전, 분석 실행, 발행된 모형 버전은 덮어쓰지 않는다.
10. 실제 평가식·점수·가중치·등급은 출처와 검증 기준을 통과한 경우에만 발행한다.
11. 분석 방법의 구현·승격 순서는 [`analysis-engine-development-gates.md`](../domain/analysis-engine-development-gates.md)의 PASS/CONDITIONAL/BLOCKED 게이트를 따른다.
12. 첫 개발 슬라이스는 최대 5MB, UTF-8·쉼표·헤더 1행 wide CSV와 `verify_upload`·`run_qc` job으로 제한하고, 자동 dialect 감지·50MB·XLSX·범용 작업은 별도 검증 뒤 추가한다.
13. ingestion, job, model validation level, publication 상태를 분리하고 analysis eligibility는 `dataset_version × analysis_protocol_version` 객체로 관리한다.
14. 실제 연구자료 pilot은 암호화 저장소·인증·보존·백업복원·로그 마스킹·quota·rate limit·관측 게이트를 통과한 뒤에만 허용한다.
15. client upload는 quarantine key로만 받고, worker 검증 후 content-addressed final key에 복사한다. freeze는 final hash·mapping·dictionary·QC revision을 원자적으로 참조한다.
16. 열 매핑보다 먼저 안정된 지표 ID·별칭·단위변환·측정법·검출한계·결측 코드가 있는 최소 지표 사전 버전을 구현한다.
17. R은 운영 worker에 넣지 않고 우선 `renv.lock` 기반 오프라인 golden 검산·CI에만 사용한다.

## 대안과 기각 이유

### Node.js 하나로 API와 통계를 모두 구현

프런트엔드와 언어를 통일할 수 있지만, PCA, 통계 검증, 과학 계산과 연구자 재현성 생태계는 Python 쪽이 적합해 기각한다.

### 처음부터 알고리즘별 마이크로서비스

독립 배포 이점보다 계약·네트워크·관측·버전 관리 비용이 크므로 기각한다.

### 프런트엔드와 API를 서로 다른 공개 도메인으로 운영

현재 규모에서는 CORS, OIDC callback, cookie·CSRF, 배포 순서가 불필요하게 복잡해진다. FastAPI가 정적 프런트엔드를 같은 origin에서 제공하도록 한다.

### 처음부터 Redis/RQ를 작업 큐로 운영

초기 저빈도 연구 작업에는 서비스와 장애 지점이 하나 더 늘어난다. PostgreSQL의 row lease, heartbeat, idempotency로 시작하고 큐 적체와 락 경합이 실측되면 재검토한다.

### 모든 측정값을 PostgreSQL EAV 테이블로 저장

현재 핵심 사용례는 연구용 배치 분석이다. 원본과 분석 snapshot을 파일 버전으로 보존하는 편이 단순하고 재현 가능하므로 초기에는 채택하지 않는다. 향후 포장별 상시 기록 기능이 확정되면 별도 ADR로 재검토한다.

### 요청 안에서 모든 분석을 동기 실행

대용량 파싱과 통계 계산은 재시도·취소·시간 제한·실패 복구가 필요하므로 분석 단계에는 적합하지 않다. 다만 첫 업로드 흐름의 빠른 미리보기만 동기 처리할 수 있다.

## 결과

- 첫 개발 단위는 프로젝트→업로드→매핑→QC→데이터 버전 동결이다.
- 과학 계산과 웹 프레임워크가 분리되어 독립 테스트가 가능하다.
- `web/api`와 worker를 하나의 코드베이스·이미지로 유지하면서 Railway에서 프로세스만 분리할 수 있다.
- 프런트엔드와 API가 같은 origin을 사용해 인증·보안 경계가 단순해진다.
- PostgreSQL job queue는 lease 만료, heartbeat, idempotency, 재시도 정책을 명시적으로 구현·시험해야 한다.
- PostgreSQL 백업과 artifact 체크섬을 함께 관리해야 한다.
- Railway Bucket은 자체 암호화·versioning·lifecycle·backup을 제공하지 않으므로 합성 fixture 외 자료에는 사용하지 않는다.
- 프런트엔드는 검증된 API 계약부터 단계적으로 편집 가능한 소스로 전환한다.

## 후속 게이트

이 ADR을 `채택`으로 바꾸기 전에 다음을 확인한다.

- 비식별 대표 CSV와 관측 단위
- 첫 연구 질문
- 사용자 인증 방식과 허용 사용자 범위
- 실제 연구자료용 암호화 저장소 provider, 데이터 소재지, 보존정책, 독립 백업 위치
- 분석 주장 유형과 protocol별 적격성 기준
- 첫 수직 슬라이스의 완료 조건 승인
