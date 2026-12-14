#!/usr/bin/env python3
"""공개 표면 스모크 검증기 (`SOIL_MODE=public_demo` — 공개 서비스 모드의 초기 명칭).

배포 후보 서버가 현행 공개 표면 계약을 지키는지 확인한다.

- health/version 계약과 보안 헤더·캐시 정책
- 제거된 합성 데모 API(`/api/v1/demo/*`)가 되살아나지 않았는지 (회귀 가드)
- 공개 집계 아티팩트 9종(밭·논 스냅샷 포함)의 서빙·JSON 무결성·PII 키 부재
- 문헌 Q&A의 fail-closed(키 없으면 503)와 요청 본문 16KB 제한
- 무상태 계산 라우트(`/api/v1/compute/mds`)의 본문 예외·입력 검증·읽기 표면 부재
- SPA 딥링크 서빙과 저장소 내부 경로 차단

Usage:
    python scripts/verify-public-demo.py http://127.0.0.1:8000
"""

from __future__ import annotations

import json
import re
import sys
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Any

PUBLIC_ARTIFACTS = (
    "/model-design-framework-v0.1.json",
    "/observed-snapshot-public-v0.1.json",
    "/observed-snapshot-paddy-v0.1.json",
    "/evidence-library-v0.1.json",
    "/shi-provisional-v0.1.json",
    "/shi-fields-v0.1.json",
    "/distribution-fields-v0.1.json",
    "/shi-fields-paddy-v0.1.json",
    "/distribution-fields-paddy-v0.1.json",
)

# 공개 아티팩트에 존재해서는 안 되는 키(정확 일치, 소문자 비교).
# 한국어 '경도'는 토양 硬度 지표라 금지하지 않는다. 좌표는 영문 키로만 검사한다.
FORBIDDEN_ARTIFACT_KEYS = {
    "address",
    "gps",
    "latitude",
    "longitude",
    "resident_id",
    "source_excel_row",
    "주소",
    "위도",
    "인증번호",
}


@dataclass(frozen=True)
class Response:
    status: int
    content_type: str
    headers: dict[str, str]
    body: bytes

    def json(self) -> Any:
        return json.loads(self.body)


# http·https만 여는 요청기. 기본 urlopen과 달리 file:// 같은 다른 방식은 처리하지 않는다.
_OPENER = urllib.request.OpenerDirector()
for _handler in (
    urllib.request.HTTPHandler,
    urllib.request.HTTPSHandler,
    urllib.request.HTTPDefaultErrorHandler,
    urllib.request.HTTPRedirectHandler,
    urllib.request.HTTPErrorProcessor,
    urllib.request.UnknownHandler,
):
    _OPENER.add_handler(_handler())


def request(
    base: str,
    path: str,
    *,
    method: str = "GET",
    payload: dict[str, Any] | None = None,
) -> Response:
    data = None
    headers = {"Accept": "application/json"}
    if payload is not None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(
        f"{base.rstrip('/')}{path}", data=data, headers=headers, method=method
    )
    try:
        with _OPENER.open(req, timeout=60) as res:
            return Response(
                status=res.status,
                content_type=res.headers.get("Content-Type", ""),
                headers={key.lower(): value for key, value in res.headers.items()},
                body=res.read(),
            )
    except urllib.error.HTTPError as exc:
        return Response(
            status=exc.code,
            content_type=exc.headers.get("Content-Type", ""),
            headers={key.lower(): value for key, value in exc.headers.items()},
            body=exc.read(),
        )


def require(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def object_keys(value: Any) -> set[str]:
    if isinstance(value, dict):
        keys = {str(key).lower() for key in value}
        for child in value.values():
            keys.update(object_keys(child))
        return keys
    if isinstance(value, list):
        keys: set[str] = set()
        for child in value:
            keys.update(object_keys(child))
        return keys
    return set()


def find_key(value: Any, key: str) -> list[Any]:
    found: list[Any] = []
    if isinstance(value, dict):
        for child_key, child in value.items():
            if child_key == key:
                found.append(child)
            found.extend(find_key(child, key))
    elif isinstance(value, list):
        for child in value:
            found.extend(find_key(child, key))
    return found


def main() -> int:
    base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8000"

    live = request(base, "/health/live")
    require(live.status == 200, f"live health: expected 200, got {live.status}")
    require("json" in live.content_type.lower(), "live health must be JSON")
    live_json = live.json()
    require(live_json.get("status") == "ok", "live health status mismatch")
    require(live_json.get("mode") == "public_demo", "live health mode mismatch")
    require(isinstance(live_json.get("qa_enabled"), bool), "live health must declare qa_enabled")
    require("content-security-policy" in live.headers, "security headers missing")
    require(
        live.headers.get("x-content-type-options") == "nosniff",
        "nosniff header missing",
    )
    require(live.headers.get("x-frame-options") == "DENY", "frame-options header missing")
    require(live.headers.get("cache-control") == "no-store", "health must be no-store")

    ready = request(base, "/health/ready")
    require(ready.status == 200, f"ready health: expected 200, got {ready.status}")
    require("json" in ready.content_type.lower(), "ready health must be JSON")
    ready_json = ready.json()
    require(ready_json.get("status") == "ready", "ready health status mismatch")
    require(
        ready_json.get("database") == "not_required",
        "public surface must not require a database",
    )

    version = request(base, "/api/v1/version")
    require(version.status == 200, f"version: expected 200, got {version.status}")
    require("json" in version.content_type.lower(), "version must be JSON")
    require(version.headers.get("cache-control") == "no-store", "API must be no-store")
    version_json = version.json()
    require(version_json.get("backend_version") == "0.3.0", "unexpected backend release version")
    revision = version_json.get("source_revision")
    require(
        revision is None or (isinstance(revision, str) and re.fullmatch(r"[0-9a-f]{40}", revision) is not None),
        "source_revision must be null or a 40-hex commit id",
    )
    for retired_field in ("analysis_adapter_contract", "analysis_package"):
        require(
            retired_field not in version_json,
            f"retired demo field resurfaced in version payload: {retired_field}",
        )

    # 합성 데모 API는 2026-08-08에 제거됐다. 어떤 형태로도 되살아나면 안 된다.
    # 캐치올 SPA 라우트가 GET/HEAD 전용이라 미등록 POST 경로는 앱 전역에서 405다.
    for method, path, expected in (
        ("GET", "/api/v1/demo/bootstrap", 404),
        ("GET", "/api/v1/demo/mds/options", 404),
        ("POST", "/api/v1/demo/mds/run", 405),
    ):
        gone = request(base, path, method=method, payload={} if method == "POST" else None)
        require(
            gone.status == expected,
            f"retired demo API must stay removed: {method} {path} -> {gone.status}",
        )

    unknown = request(base, "/api/v1/does-not-exist")
    require(unknown.status == 404, f"unknown API expected 404, got {unknown.status}")
    require("json" in unknown.content_type.lower(), "unknown API 404 must be JSON")

    for artifact_path in PUBLIC_ARTIFACTS:
        artifact = request(base, artifact_path)
        require(artifact.status == 200, f"artifact {artifact_path}: expected 200, got {artifact.status}")
        require(
            "json" in artifact.content_type.lower(),
            f"artifact {artifact_path} must be served as JSON",
        )
        artifact_json = artifact.json()
        forbidden_hits = object_keys(artifact_json) & FORBIDDEN_ARTIFACT_KEYS
        require(
            not forbidden_hits,
            f"artifact {artifact_path} exposes forbidden keys: {sorted(forbidden_hits)}",
        )

    snapshot = request(base, "/observed-snapshot-public-v0.1.json").json()
    row_level_flags = find_key(snapshot, "row_level_measurements_included")
    require(bool(row_level_flags), "observed snapshot must declare row_level_measurements_included")
    require(
        all(flag is False for flag in row_level_flags),
        "observed snapshot must not include row-level measurements",
    )

    # 논 스냅샷: 집계 전용 계약(행 단위·가명 ID 없음) + 논 land_use + 시군 집계 미공개(null).
    paddy_response = request(base, "/observed-snapshot-paddy-v0.1.json")
    paddy = paddy_response.json()
    require(
        paddy.get("schema_version") == "observed-paddy-site-snapshot-v0.1",
        "paddy snapshot schema mismatch",
    )
    require(paddy.get("cohort", {}).get("land_use") == "논", "paddy snapshot land_use must be 논")
    require(
        paddy.get("cohort", {}).get("localities") is None,
        "paddy snapshot must keep localities null (도 단위 유지)",
    )
    paddy_flags = find_key(paddy, "row_level_measurements_included")
    require(bool(paddy_flags), "paddy snapshot must declare row_level_measurements_included")
    require(
        all(flag is False for flag in paddy_flags),
        "paddy snapshot must not include row-level measurements",
    )
    # 가명 필지 ID(UF-####/PF-####)가 공개 집계 본문에 절대 노출되지 않아야 한다.
    for label, artifact_body in (
        ("upland", request(base, "/observed-snapshot-public-v0.1.json").body),
        ("paddy", paddy_response.body),
    ):
        require(
            not re.search(rb"\b[UP]F-\d{4}\b", artifact_body),
            f"{label} snapshot leaked a pseudonymous field id",
        )

    shi = request(base, "/shi-provisional-v0.1.json").json()
    require(shi.get("schema_version") == "shi-provisional-v0.1", "SHI artifact schema mismatch")
    require(shi.get("claim_type") == "soil_health_index", "SHI artifact claim type mismatch")

    if live_json.get("qa_enabled") is False:
        # 키가 없으면 QA 라우터가 아예 마운트되지 않는다. 미등록 POST 경로는 405다.
        qa_disabled = request(base, "/api/v1/qa", method="POST", payload={"question": "토양 유기물"})
        require(
            qa_disabled.status == 405,
            f"QA without a key must fail closed, got {qa_disabled.status}",
        )
    oversized = request(base, "/api/v1/qa", method="POST", payload={"question": "가" * 17000})
    require(oversized.status == 413, f"oversized body must be rejected with 413, got {oversized.status}")

    # 무상태 계산 라우트: 서버 자료를 읽지 않고 받은 행렬만 계산한다. 본문 예외(4MB)가 이 접두사에만
    # 걸려 있어서, 예외가 풀리면 화면의 대표지표 선발이 16KB 벽에 막혀 죽는다.
    compute_matrix = [
        [round(float(row % (7 + index)) + index * 0.5 + row / 1000.0, 6) for row in range(600)]
        for index in range(6)
    ]
    compute = request(base, "/api/v1/compute/mds", method="POST", payload={"columns": compute_matrix})
    require(compute.status == 200, f"compute route expected 200, got {compute.status}")
    compute_json = compute.json()
    require(
        int(compute_json.get("retained", 0)) >= 1 and len(compute_json.get("loadings", [])) == 6,
        "compute route returned an unexpected shape",
    )
    bad_compute = request(
        base,
        "/api/v1/compute/mds",
        method="POST",
        payload={"columns": [[1.0, 2.0, 3.0], [1.0, 2.0]], "corr": "kendall"},
    )
    require(bad_compute.status == 422, f"compute route must fail closed, got {bad_compute.status}")
    compute_read = request(base, "/api/v1/compute/mds")
    require(
        compute_read.status == 404,
        f"compute route must stay write-only, got {compute_read.status}",
    )

    for route_path in (
        "/projects/observed-upland",
        "/projects/observed-paddy/data",
        "/projects/observed-paddy/regions",
        "/model-design/evidence",
    ):
        route = request(base, route_path)
        require(route.status == 200, f"SPA route {route_path}: expected 200, got {route.status}")
        require("text/html" in route.content_type.lower(), f"SPA route {route_path} must be HTML")
        require(route.headers.get("cache-control") == "no-store", "SPA HTML must be no-store")

    docs = request(base, "/docs")
    require(docs.status == 404, f"API docs must be disabled, got {docs.status}")

    for blocked_path in ("/backend/pyproject.toml", "/.git/config", "/docs/PRD.md"):
        blocked = request(base, blocked_path)
        require(
            blocked.status == 404,
            f"repository path must be blocked: {blocked_path} -> {blocked.status}",
        )

    print("PUBLIC_SURFACE_SMOKE_OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
