# Soil Health Model Builder frontend

React 19 + TypeScript + Vite로 작성한 공개 합성자료 연구 데모입니다. 화면의 분석 수치는 `POST /api/v1/demo/mds/run` 응답이 있을 때만 표시하며, API 실패 시 예시값으로 대체하지 않습니다.

## 실행

```bash
npm install
npm run dev
```

개발 서버는 `/api`를 기본적으로 `http://localhost:8000`으로 전달합니다. 다른 API를 사용할 때는 다음처럼 지정합니다.

```bash
VITE_API_PROXY_TARGET=http://127.0.0.1:8080 npm run dev
```

프로덕션에서는 API와 SPA를 같은 origin에서 제공합니다. `npm run build` 결과는 저장소의 `dist/`에 생성되며, FastAPI SPA fallback이 `/projects/demo/mds` 같은 직접 접근을 `index.html`로 전달합니다.

## 검증

```bash
npm test
npm run typecheck
npm run build
npm run test:browser
```

`test:browser`는 시스템 Chromium을 사용해 작업공간·프로젝트 경로의 직접 접근, 전역/프로젝트 두 레일과
모바일 드로어, 1280×900·390×844 가로 넘침, 사용자 CSV 업로드→분석→새로고침 지속성, 무시 열 값 미저장,
다크 모드를 확인합니다. Chromium 위치가 다르면 `CHROMIUM_PATH`를 지정할 수 있습니다.
