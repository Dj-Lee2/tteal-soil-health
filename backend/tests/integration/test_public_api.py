import json
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from soil_health.analysis import mds_compute
from soil_health.api.routes import compute as compute_route
from soil_health.config import AppMode, Settings
from soil_health.main import create_app

COMPUTE_MDS = "/api/v1/compute/mds"


def compute_matrix(indicators: int = 6, rows: int = 600) -> list[list[float]]:
    """상관을 구할 수 있는 결정적 행렬. 값 자체에 의미는 없고 크기·형태만 쓴다."""
    return [
        [round(float(row % (7 + index)) + index * 0.5 + row / 1000.0, 6) for row in range(rows)]
        for index in range(indicators)
    ]


def test_health_version_and_hardening_headers(public_client: TestClient) -> None:
    live = public_client.get("/health/live")
    ready = public_client.get("/health/ready")
    version = public_client.get("/api/v1/version")

    assert live.status_code == ready.status_code == 200
    assert live.json()["status"] == "ok"
    assert ready.json() == {
        "status": "ready",
        "mode": "public_demo",
        "database": "not_required",
        "observed_research_enabled": False,
        "observed_evaluation_enabled": False,
        "qa_enabled": False,
    }
    assert version.json()["contract_version"] == "0.1"
    assert version.json()["backend_version"] == "0.3.0"
    # 작업 폴더에서는 export-subst가 치환되지 않으므로 None(배포본만 40자 커밋 ID).
    assert version.json()["source_revision"] is None
    # 합성 데모 어댑터 철거 후 /version은 더 이상 분석 엔진 계약을 광고하지 않는다.
    assert "analysis_adapter_contract" not in version.json()
    assert "analysis_package" not in version.json()
    assert public_client.get("/docs").status_code == 404
    assert "content-security-policy" in version.headers
    csp = version.headers["content-security-policy"]
    assert "script-src 'self'" in csp
    assert "style-src-attr 'unsafe-inline'" in csp
    assert version.headers["cache-control"] == "no-store"


def test_removed_demo_routes_stay_removed(public_client: TestClient) -> None:
    bootstrap = public_client.get("/api/v1/demo/bootstrap")
    options = public_client.get("/api/v1/demo/mds/options")
    run = public_client.post("/api/v1/demo/mds/run", json={})

    for response in (bootstrap, options):
        assert response.status_code == 404
        assert response.json()["error"]["code"] == "route_not_found"
    # 캐치올 SPA 라우트는 GET/HEAD 전용이라 미등록 POST 경로는 앱 전역에서 405다.
    assert run.status_code == 405


def test_public_api_rejects_oversized_request_body(public_client: TestClient) -> None:
    response = public_client.post(
        "/api/v1/qa",
        content=b'{"question":"' + (b"x" * 20_000) + b'"}',
        headers={"content-type": "application/json"},
    )

    assert response.status_code == 413
    assert response.json()["error"]["code"] == "request_body_too_large"
    assert "content-security-policy" in response.headers


def test_compute_route_takes_matrices_larger_than_the_public_body_limit(
    public_client: TestClient,
) -> None:
    """계산 라우트만 4MB 예외를 받는다. 예외가 풀리면 화면의 대표지표 선발이 413으로 죽는다."""
    body = json.dumps({"columns": compute_matrix()}).encode("utf-8")
    assert len(body) > 16 * 1024, "이 시험은 공개 기본 상한(16KB)을 넘는 본문이어야 의미가 있다"

    response = public_client.post(
        COMPUTE_MDS, content=body, headers={"content-type": "application/json"}
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["retained"] >= 1
    assert len(payload["loadings"]) == 6
    assert payload["stability"] is None


def test_compute_route_keeps_its_own_ceiling_and_leaves_other_routes_at_16kb(
    public_client: TestClient,
) -> None:
    oversized = public_client.post(
        COMPUTE_MDS,
        content=b"x" * (4 * 1024 * 1024 + 1),
        headers={"content-type": "application/json"},
    )
    # 예외는 접두사로만 걸린다 — 이웃 경로까지 4MB로 열리면 안 된다.
    neighbour = public_client.post(
        "/api/v1/computed-elsewhere",
        content=b'{"x":"' + (b"y" * 20_000) + b'"}',
        headers={"content-type": "application/json"},
    )

    assert oversized.status_code == 413
    assert oversized.json()["error"]["code"] == "request_body_too_large"
    assert neighbour.status_code == 413
    assert neighbour.json()["error"]["code"] == "request_body_too_large"


def test_compute_route_fails_closed_on_bad_input(public_client: TestClient) -> None:
    columns = compute_matrix(indicators=3, rows=12)
    bad_corr = public_client.post(COMPUTE_MDS, json={"columns": columns, "corr": "kendall"})
    bad_selection = public_client.post(
        COMPUTE_MDS, json={"columns": columns, "selection": "whatever"}
    )
    ragged = public_client.post(COMPUTE_MDS, json={"columns": [[1.0, 2.0, 3.0], [1.0, 2.0]]})
    missing_clusters = public_client.post(COMPUTE_MDS, json={"columns": columns, "stability": True})
    # 반복 상한이 풀리면 공개 엔드포인트가 CPU 소진 통로가 된다.
    too_many_iterations = public_client.post(
        COMPUTE_MDS,
        json={
            "columns": columns,
            "cluster_index": list(range(12)),
            "stability": True,
            "iterations": 50_000,
        },
    )

    assert bad_corr.status_code == 422
    assert bad_corr.json()["error"]["code"] == "invalid_corr"
    assert bad_selection.status_code == 422
    assert bad_selection.json()["error"]["code"] == "invalid_selection"
    assert ragged.status_code == 422
    assert ragged.json()["error"]["code"] == "invalid_matrix"
    assert missing_clusters.status_code == 422
    assert missing_clusters.json()["error"]["code"] == "cluster_index_required"
    assert too_many_iterations.status_code == 422


def test_compute_waits_for_slot_then_succeeds(
    public_client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(compute_route, "COMPUTE_WAIT_SECONDS", 0.15)
    compute_route._compute_slots.acquire()
    compute_route._compute_slots.acquire()
    try:
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(
                public_client.post, COMPUTE_MDS, json={"columns": compute_matrix(3, 12)}
            )
            time.sleep(0.03)
            assert not future.done()
            compute_route._compute_slots.release()
            assert future.result(timeout=2).status_code == 200
    finally:
        compute_route._compute_slots.release()


def test_compute_busy_returns_retry_after_three(
    public_client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(compute_route, "COMPUTE_WAIT_SECONDS", 0.01)
    with compute_route._compute_slot(), compute_route._compute_slot():
        response = public_client.post(COMPUTE_MDS, json={"columns": compute_matrix(3, 12)})
    assert response.status_code == 503
    assert response.headers["Retry-After"] == "3"


def test_compute_time_budget_returns_partial_result(
    public_client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(mds_compute, "STABILITY_TIME_BUDGET_SECONDS", 0.03)
    monkeypatch.setattr(mds_compute, "MIN_COMPLETED_STABILITY", 2)
    counter = iter(i * 0.01 for i in range(100))
    monkeypatch.setattr(mds_compute, "_clock", lambda: next(counter))
    response = public_client.post(
        COMPUTE_MDS,
        json={
            "columns": compute_matrix(3, 12),
            "cluster_index": list(range(12)),
            "stability": True,
            "iterations": 10,
        },
    )
    assert response.status_code == 200
    stability = response.json()["stability"]
    assert 2 <= stability["completed"] < 10
    assert any("시간" in warning for warning in stability["warnings"])


def test_compute_time_budget_rejects_too_few_repetitions(
    public_client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(mds_compute, "STABILITY_TIME_BUDGET_SECONDS", 0.001)
    counter = iter(i * 0.01 for i in range(100))
    monkeypatch.setattr(mds_compute, "_clock", lambda: next(counter))
    response = public_client.post(
        COMPUTE_MDS,
        json={
            "columns": compute_matrix(3, 12),
            "cluster_index": list(range(12)),
            "stability": True,
            "iterations": 10,
        },
    )
    assert response.status_code == 422
    assert "자료가 커서 시간 안에 계산하지 못했습니다" in response.json()["error"]["message"]


def test_deep_json_body_error_is_korean(public_client: TestClient) -> None:
    response = public_client.post(
        COMPUTE_MDS,
        content=b"[" * 10000 + b"0" + b"]" * 10000,
        headers={"content-type": "application/json"},
    )
    assert response.status_code == 400
    assert response.json()["error"]["message"] == "요청 본문을 해석하지 못했습니다."


def test_compute_route_has_no_read_surface(public_client: TestClient) -> None:
    """POST 하나만 있는 라우트다. GET이 생기면 캐시·크롤러에 노출되는 표면이 늘어난다."""
    read = public_client.get(COMPUTE_MDS)

    assert read.status_code == 404
    assert read.json()["error"]["code"] == "route_not_found"


def test_unknown_api_is_json_404_and_spa_deep_link_is_html(tmp_path: Path) -> None:
    (tmp_path / "index.html").write_text("<html><body>app shell</body></html>")
    (tmp_path / "storage").mkdir()
    (tmp_path / "storage" / "private-manifest.json").write_text('{"private": true}')
    (tmp_path / "backend").mkdir()
    (tmp_path / "backend" / "source.py").write_text("PRIVATE = True")
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets" / "app.js").write_text("console.log('shell')")
    settings = Settings(mode=AppMode.PUBLIC_DEMO, spa_dist_dir=tmp_path)

    with TestClient(create_app(settings)) as client:
        missing_api = client.get("/api/v1/not-a-route")
        deep_link = client.get("/projects/observed-upland/shi")
        design_system = client.get("/design-system")
        design_folder = client.get("/design")
        missing_asset = client.get("/assets/missing.js")
        allowed_asset = client.get("/assets/app.js")
        private_manifest = client.get("/storage/private-manifest.json")
        backend_source = client.get("/backend/source.py")

    assert missing_api.status_code == 404
    assert missing_api.headers["content-type"].startswith("application/json")
    assert missing_api.json()["error"]["code"] == "route_not_found"
    assert deep_link.status_code == 200
    assert "text/html" in deep_link.headers["content-type"]
    assert deep_link.headers["cache-control"] == "no-store"
    # 디자인 견본 화면은 SPA 주소지만, 저장소 design/ 폴더 이름과 같은 '/design'은 막힌 채로 둔다.
    assert design_system.status_code == 200
    assert "text/html" in design_system.headers["content-type"]
    assert design_folder.status_code == 404
    assert missing_asset.status_code == 404
    assert allowed_asset.status_code == 200
    assert private_manifest.status_code == 404
    assert b"private" not in private_manifest.content.lower()
    assert backend_source.status_code == 404
    assert b"PRIVATE" not in backend_source.content


def test_public_root_json_artifacts_served_but_arbitrary_root_json_is_not(tmp_path: Path) -> None:
    (tmp_path / "index.html").write_text("<html><body>app shell</body></html>")
    (tmp_path / "model-design-framework-v0.1.json").write_text('{"framework": "public"}')
    (tmp_path / "observed-snapshot-public-v0.1.json").write_text('{"snapshot": "public"}')
    (tmp_path / "observed-snapshot-paddy-v0.1.json").write_text('{"snapshot": "paddy"}')
    (tmp_path / "evidence-library-v0.1.json").write_text('{"library": "public"}')
    (tmp_path / "shi-provisional-v0.1.json").write_text('{"shi": "public"}')
    (tmp_path / "secret-root.json").write_text('{"secret": true}')
    settings = Settings(mode=AppMode.PUBLIC_DEMO, spa_dist_dir=tmp_path)

    with TestClient(create_app(settings)) as client:
        framework = client.get("/model-design-framework-v0.1.json")
        observed = client.get("/observed-snapshot-public-v0.1.json")
        observed_paddy = client.get("/observed-snapshot-paddy-v0.1.json")
        evidence = client.get("/evidence-library-v0.1.json")
        shi = client.get("/shi-provisional-v0.1.json")
        arbitrary = client.get("/secret-root.json")

    assert framework.status_code == 200
    assert framework.headers["content-type"].startswith("application/json")
    assert observed.status_code == 200
    assert observed.headers["content-type"].startswith("application/json")
    assert observed_paddy.status_code == 200
    assert observed_paddy.headers["content-type"].startswith("application/json")
    assert evidence.status_code == 200
    assert evidence.headers["content-type"].startswith("application/json")
    assert shi.status_code == 200
    assert shi.headers["content-type"].startswith("application/json")
    # A non-allowlisted root file (has a suffix) must 404 and never leak its bytes.
    assert arbitrary.status_code == 404
    assert b"secret" not in arbitrary.content.lower()


def test_icon_set_is_served_from_root_but_other_root_png_is_not(tmp_path: Path) -> None:
    (tmp_path / "index.html").write_text("<html><body>app shell</body></html>")
    for name in (
        "favicon.ico",
        "favicon.svg",
        "apple-touch-icon.png",
        "icon-192.png",
        "icon-512.png",
        "manifest.webmanifest",
    ):
        (tmp_path / name).write_bytes(b"icon")
    (tmp_path / "private.png").write_bytes(b"secret")
    settings = Settings(mode=AppMode.PUBLIC_DEMO, spa_dist_dir=tmp_path)

    with TestClient(create_app(settings)) as client:
        served = {
            name: client.get(f"/{name}")
            for name in (
                "favicon.ico",
                "favicon.svg",
                "apple-touch-icon.png",
                "icon-192.png",
                "icon-512.png",
                "manifest.webmanifest",
            )
        }
        private = client.get("/private.png")

    for name, response in served.items():
        assert response.status_code == 200, name
        assert response.headers["cache-control"] == "no-cache", name
    assert private.status_code == 404
    assert b"secret" not in private.content


def test_public_mode_does_not_mount_local_workflows(public_client: TestClient) -> None:
    response = public_client.get("/api/v1/projects")

    assert response.status_code == 404
