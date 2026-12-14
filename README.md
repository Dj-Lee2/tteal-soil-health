<div align="center">

# 떼알

> 운영 중인 서비스 https://soil.orfa.shop의 공개용 소스 스냅샷입니다.
> 배포 설정과 운영 데이터는 제외했습니다.
> 설치 없이 브라우저로 열어 보는 축약 체험판은 [`demo` 브랜치](https://github.com/Dj-Lee2/tteal-soil-health/tree/demo)에 있습니다.

**유기농 토양 측정 자료로 토양건강성 평가체계를 만들고 비교하는 연구 도구**

### 👉 [soil.orfa.shop](https://soil.orfa.shop)

🌾 제공 자료 밭 814포장 · 논 799포장 · 📂 내 엑셀·CSV · 🙈 가입 없음 · 🔒 내 파일은 서버로 보내지 않음

</div>

> ℹ️ 지수(SHI)와 등급은 방법을 바꿔 보며 비교하는 **탐색적 계산값**입니다. 확정 기준이나 관리 권고가 아닙니다.

---

## 📌 목차

- [🤔 어떤 도구인가요?](#-어떤-도구인가요)
- [🚀 시작하기](#-시작하기)
- [🧭 평가체계를 만드는 단계](#-평가체계를-만드는-단계)
- [🔗 노드 흐름](#-노드-흐름)
- [🩺 내 포장 진단](#-내-포장-진단)
- [📱 휴대폰에서](#-휴대폰에서)
- [🗂️ 자료와 방법](#️-자료와-방법)
- [🔒 자료는 어떻게 다루나요?](#-자료는-어떻게-다루나요)
- [🛠️ 직접 실행해 보기 (개발자용)](#️-직접-실행해-보기-개발자용)
- [📜 출처](#-출처)

---

## 🤔 어떤 도구인가요?

포장마다 물리성·화학성·생물성 지표를 측정한 자료에서 대표지표를 고르고, 점수·가중·통합 방법을 바꿔 가며 토양건강성 지수(SHI)를 계산합니다. 방법마다 결과가 어떻게 달라지는지 평가체계로 저장해 나란히 비교합니다.

![도구 안내 화면](docs/images/guide.webp)

---

## 🚀 시작하기

| 길 | 설명 |
|---|---|
| 🌾 **제공 자료** | 전국 8개 권역 유기농 포장 자료(밭 814 · 논 799)로 바로 시작 |
| 📂 **내 파일** | 엑셀(.xlsx)·CSV를 올리거나 끌어다 놓기. 측정한 지표만 있어도 됩니다 |

![파일 올리기](docs/images/upload.webp)

- 지표 이름 23개를 알아봅니다(단위 괄호·띄어쓰기 무관). 모르는 숫자 열은 영역·방향을 정해 지표로 더할 수 있어요.
- 한국어 엑셀의 'CSV(쉼표로 분리)'도 그대로 읽습니다. 맨 위 제목 줄은 건너뜁니다.
- 숫자가 아닌 칸은 **몇 행 어느 지표인지** 모두 알려 줍니다.
- 거의 같은 지표 쌍(|r| ≥ 0.95)은 한쪽을 빼자고 제안하고, 연구자가 정합니다.
- 밭·논 양식(XLSX·CSV)을 내려받을 수 있습니다.

---

## 🧭 평가체계를 만드는 단계

| 단계 | 하는 일 |
|---|---|
| 0 자료 확인 | 분석에 들어가는 포장과 빠지는 포장 |
| 1 분포·전처리 | 지표별 분포·왜도, 이상치 처리·변환(추천 한 번에 적용) |
| 2 대표지표 선발 | PCA-MDS·영역층화·상관 네트워크·중심성·전문가 지정·방법 비교 |
| 3 점수화 | 측정값 → 0~1 점수(선형·비선형·CND·AICc), 문헌·관측 분포 기준 |
| 4 가중·통합 | 균등·영역균형·공통성·분산비율·엔트로피·CRITIC 가중, 단순가법·Nemerow·면적법 |
| 5 검증·저장 | 민감도 SI, 기본 TDS와의 R², 등급 분포, 평가체계 저장·비교 |
| 6 건강성 평가 | 저장한 평가체계로 포장·권역별 건강성 결과 확인 |

### 1 분포·전처리

![분포·전처리](docs/images/distribution.webp)

### 2 대표지표 선발

![대표지표 선발](docs/images/indicators.webp)

- 성분 수는 병렬분석 95%(기본)·Kaiser·누적 설명분산·직접 지정, Varimax 회전, KMO·Bartlett 적합성.
- 고른 지표끼리 최대 |r|·VIF로 남은 중복을 확인합니다.
- 선발 안정성: 제공 자료는 시군 단위, 내 자료는 포장 단위로 1,000번 다시 뽑습니다.

### 3 점수화

![점수화](docs/images/scoring.webp)

- 지표마다 점수 곡선과 실측 분포를 함께 보며 기준값을 고칩니다. 근거 문헌을 바로 펼쳐 볼 수 있어요.
- 지표 선택을 바꾼 직후 **되돌리기**가 됩니다.

### 4 가중·통합

![가중·통합](docs/images/integration.webp)

- 전체 SHI 평균과 95% CI, 등급 분포, 권역별 평균을 봅니다. 한 등급에 몰리면 '등급 쏠림'을 표시합니다.
- **포장별 CSV**(SHI·등급·지표 점수)와 **지표별 CSV**(가중치)를 내려받습니다. PCA 적재량도 CSV로 받을 수 있어요.

---

## 🔗 노드 흐름

![노드 흐름](docs/images/flow.webp)

0~5단계의 핵심 설정을 한 화면에 이어 둡니다. 노드에서 설정을 바꾸면 뒤 노드 결과가 바로 다시 계산됩니다.

---

## 🩺 내 포장 진단

![내 포장 진단](docs/images/diagnosis.webp)

- 내 포장 값을 넣으면 지금 평가체계로 SHI·기준분포 백분위·점수가 낮은 지표·관리 검토 방향을 보여 줍니다.
- 엑셀에서 한 행(또는 열 이름 줄 + 값 줄)을 복사해 붙여 넣으면 여러 칸이 한 번에 채워집니다. Enter로 계산합니다.
- **인쇄·PDF**: 결과만 깔끔하게 인쇄합니다.

---

## 📱 휴대폰에서

![휴대폰 화면 - 노드 흐름, 가중·통합, 메뉴](docs/images/mobile.webp)

- 390px 휴대폰에서도 가로로 넘치지 않고, 누르는 곳은 44px 이상입니다.
- 다크 모드, 키보드만으로 쓰기, 화면 낭독기를 지원합니다.

---

## 🗂️ 자료와 방법

- **제공 자료**: 전국 8개 권역 유기농 밭·논 독립 포장시료의 집계·비식별 값. 행 단위 원자료·주소·좌표·인증번호는 서빙하지 않습니다.
- **점수 기준**: 화학성은 국내 문헌 절대기준(NAAS·흙토람), 물리·생물성은 관측 분포 기준(5–95백분위).
- **방법 문서**
  - [SHI 산정 방법](docs/domain/shi-provisional-method-v0.1.md)
  - [대표지표(MDS) 선발 방법](docs/domain/mds-methodology-v0.1.md)
  - [점수 기준 문헌](docs/domain/scoring-references-v0.1.md)
- 사이트 안 **계산 방법**·**문헌 근거·Q&A** 화면에서도 같은 내용을 봅니다.

---

## 🔒 자료는 어떻게 다루나요?

- 🙅 가입·로그인이 없습니다.
- 📂 올린 파일과 프로젝트·평가체계는 **지금 쓰는 브라우저 안에만** 저장되고 서버로 보내지 않습니다. 계산도 브라우저에서 합니다.
- 🧮 제공 자료의 선발 안정성(시군 재표집)만 서버에서 계산하며, 공개 집계 자료만 씁니다.
- 🛡️ 보안 헤더(HTTPS 고정·콘텐츠 보안 정책)로 이 사이트 밖 스크립트는 실행되지 않습니다.
- 🧹 브라우저의 사이트 데이터를 지우면 저장된 내용도 사라집니다.

---

## 🛠️ 직접 실행해 보기 (개발자용)

<details>
<summary><b>펼쳐 보기</b> — 폴더 구성, 실행, 검증</summary>

### 📁 폴더 구성

```text
frontend/          React 19 + TypeScript 화면, 공개 집계 자료(public/*.json), 테스트
analysis_engine/   Python soil_mds — PCA·회전·MDS 선발, SHI 점수화
backend/           FastAPI — health/version, 문헌 Q&A, 선발 안정성 계산, 화면·공개 자료 서빙
scripts/           공개 자료 생성(build_*.py), 공개 표면 검증
docs/              방법·명세·결정 기록, README 그림(images/)
```

### ⚙️ 준비

Node.js 22+, Python 3.12, [uv](https://docs.astral.sh/uv/)

### ▶️ 실행

```bash
npm ci
npm run build
uv sync --project backend --frozen
SOIL_MODE=public_demo SOIL_SPA_DIST_DIR="$PWD/dist" \
  uv run --project backend uvicorn soil_health.main:app --host 127.0.0.1 --port 8000 --no-proxy-headers
```

`http://127.0.0.1:8000/home`을 엽니다. 화면만 고칠 때는 다른 터미널에서 `VITE_API_PROXY_TARGET=http://127.0.0.1:8000 npm run dev`.
공개 실행과 Docker 이미지는 백엔드 기본 의존성만 설치합니다. DB·엑셀 서버 업로드가 필요한 `local_dev` 개발·시험은 `uv sync --project backend --extra local --frozen`을 사용합니다.

### ✅ 검증

```bash
npm run check                                        # 화면: 문법·타입·테스트·빌드·브라우저 스모크
uv run --project analysis_engine pytest -q analysis_engine/tests
uv run --project backend --extra local pytest -q backend/tests
python scripts/verify-public-demo.py http://127.0.0.1:8000
```

GitHub Actions가 같은 검사와 full-stack smoke를 돌립니다.

### 📚 더 자세한 규칙

- 작업 규칙: [AGENTS.md](AGENTS.md)
- 화면 규칙: [docs/DESIGN.md](docs/DESIGN.md)
- 연구공간 로컬 실행(비공개 집계 자료): [docs/specs/observed-research-workspace-v0.1.md](docs/specs/observed-research-workspace-v0.1.md)

</details>

---

## 📜 출처

- 🧭 **사이드바 메뉴**: [React Bits "Branched Menu"](https://reactbits.dev/micro/branched-menu)(MIT + Commons Clause)를 이 사이트에 맞게 옮겨 썼습니다.
- 🎨 **화면 일부 무늬**: 빈 작업 공간 모눈·차트 말풍선 꼬리·체크 상자(`frontend/src/styles.css`)는 [Uiverse.io](https://uiverse.io) 패턴(csemszepp, johnliter, DaniloMGutavo)을 고쳐 썼습니다 — MIT License, © 2023 Uiverse.io.
- 📚 **점수 기준 문헌**: [점수 기준 문헌 목록](docs/domain/scoring-references-v0.1.md)

<div align="center">

---

**떼알** · 유기농 토양건강성 평가

</div>

## 저작권

별도의 오픈소스 라이선스를 부여하지 않았습니다(모든 권리 보유). 코드는 열람 목적으로 공개하며, 복제·수정·재배포가 필요하면 이슈로 문의해 주세요. 포함된 외부 구성요소(글꼴·라이브러리)는 각자의 라이선스를 따릅니다.
