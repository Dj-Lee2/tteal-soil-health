"""FastAPI application factory with fail-closed product-mode routing."""

from __future__ import annotations

import re
import uuid
from collections.abc import AsyncIterator, Mapping
from contextlib import asynccontextmanager
from ipaddress import ip_address
from pathlib import Path, PurePosixPath
from typing import TYPE_CHECKING
from urllib.parse import urlsplit

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from starlette.exceptions import HTTPException as StarletteHttpException
from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.responses import Response
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from soil_health.api.errors import ApiError
from soil_health.api.routes.compute import router as compute_router
from soil_health.api.routes.operations import health_router, version_router
from soil_health.api.routes.qa import build_qa_runtime
from soil_health.api.routes.qa import router as qa_router
from soil_health.config import AppMode, Settings
from soil_health.domain.actors import actor_provider_for

if TYPE_CHECKING:
    from soil_health.infrastructure.database import Database

_REQUEST_ID_PATTERN = re.compile(r"^[A-Za-z0-9._:-]{1,128}$")
_SPA_ROOT_FILES = {
    "favicon.ico",
    "favicon.svg",
    "apple-touch-icon.png",
    "icon-192.png",
    "icon-512.png",
    "manifest.webmanifest",
    "robots.txt",
    "model-design-framework-v0.1.json",
    "observed-snapshot-public-v0.1.json",
    "observed-snapshot-paddy-v0.1.json",
    "evidence-library-v0.1.json",
    "shi-provisional-v0.1.json",
    "shi-fields-v0.1.json",
    "distribution-fields-v0.1.json",
    "shi-fields-paddy-v0.1.json",
    "distribution-fields-paddy-v0.1.json",
}
_SPA_ASSET_SUFFIXES = {
    ".avif",
    ".css",
    ".gif",
    ".ico",
    ".jpeg",
    ".jpg",
    ".js",
    ".json",
    ".map",
    ".png",
    ".svg",
    ".ttf",
    ".webp",
    ".woff",
    ".woff2",
}
_FORBIDDEN_STATIC_PREFIXES = {
    ".git",
    "analysis_engine",
    "backend",
    "design",
    "docs",
    "frontend",
    "scripts",
    "shared",
    "storage",
}


def _is_loopback(value: str | None) -> bool:
    if not value:
        return False
    try:
        address = ip_address(value)
    except ValueError:
        return False
    if address.is_loopback:
        return True
    mapped = getattr(address, "ipv4_mapped", None)
    return bool(mapped and mapped.is_loopback)


def _localhost_host_header(value: str | None) -> bool:
    if not value or any(character.isspace() for character in value):
        return False
    if any(character in value for character in "/\\@?#"):
        return False
    try:
        parsed = urlsplit(f"//{value}")
        hostname = parsed.hostname
        _port = parsed.port  # reject missing brackets and non-numeric or out-of-range ports
    except ValueError:
        return False
    if parsed.username is not None or parsed.password is not None or parsed.path:
        return False
    return bool(
        hostname and (hostname.rstrip(".").lower() == "localhost" or _is_loopback(hostname))
    )


class LocalDevLoopbackMiddleware(BaseHTTPMiddleware):
    """Make local_dev a real loopback boundary without trusting proxy headers."""

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        peer = request.client.host if request.client is not None else None
        response: Response
        if not _is_loopback(peer) or not _localhost_host_header(request.headers.get("host")):
            response = _error_response(
                request,
                ApiError(
                    403,
                    "local_loopback_required",
                    "local_dev는 loopback 연결과 localhost Host에서만 사용할 수 있습니다.",
                ),
            )
        else:
            response = await call_next(request)
        response.headers["cache-control"] = "private, no-store"
        response.headers["pragma"] = "no-cache"
        response.headers["referrer-policy"] = "no-referrer"
        response.headers["x-content-type-options"] = "nosniff"
        response.headers["x-frame-options"] = "DENY"
        response.headers["x-robots-tag"] = "noindex, nofollow, noarchive"
        return response


class RequestContextMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        supplied_request_id = request.headers.get("x-request-id", "")
        request_id = (
            supplied_request_id
            if _REQUEST_ID_PATTERN.fullmatch(supplied_request_id)
            else str(uuid.uuid4())
        )
        request.state.request_id = request_id
        response = await call_next(request)
        response.headers["x-request-id"] = request_id
        return response


class ProductionSecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        response = await call_next(request)
        response.headers["content-security-policy"] = (
            "default-src 'self'; script-src 'self'; style-src 'self'; "
            "style-src-elem 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data:; "
            "font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; "
            "frame-ancestors 'none'; form-action 'self'; manifest-src 'self'"
        )
        response.headers["strict-transport-security"] = "max-age=31536000; includeSubDomains"
        response.headers["referrer-policy"] = "no-referrer"
        response.headers["x-content-type-options"] = "nosniff"
        response.headers["x-frame-options"] = "DENY"
        response.headers["permissions-policy"] = (
            "camera=(), microphone=(), geolocation=(), payment=(), usb=()"
        )
        response.headers["cross-origin-opener-policy"] = "same-origin"
        response.headers["x-robots-tag"] = "noindex, nofollow, noarchive"
        if request.url.path.startswith(("/api/", "/health/")):
            response.headers["cache-control"] = "no-store"
        return response


class _RequestBodyTooLarge(Exception):
    pass


class RequestBodyLimitMiddleware:
    """Reject oversized public API bodies before FastAPI parses JSON."""

    def __init__(
        self,
        app: ASGIApp,
        *,
        max_bytes: int,
        large_body_paths: Mapping[str, int] | None = None,
    ) -> None:
        self.app = app
        self.max_bytes = max_bytes
        # 계산 라우트는 지표 행렬을 통째로 받아야 해서 공개 API 기본 상한(16KB)으로는 부족하다.
        # 대신 그 라우트 자체가 지표 64개·행 20,000개·반복 2,000회 상한을 따로 갖는다.
        self.large_body_paths = dict(large_body_paths or {})

    def _limit_for(self, path: str) -> int:
        for prefix, limit in self.large_body_paths.items():
            if path.startswith(prefix):
                return limit
        return self.max_bytes

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if (
            scope["type"] != "http"
            or scope.get("method") not in {"POST", "PUT", "PATCH"}
            or not str(scope.get("path", "")).startswith("/api/")
        ):
            await self.app(scope, receive, send)
            return

        limit = self._limit_for(str(scope.get("path", "")))
        headers = {key.lower(): value for key, value in scope.get("headers", [])}
        content_length = headers.get(b"content-length")
        if content_length is not None:
            try:
                if int(content_length) > limit:
                    await self._reject(scope, receive, send)
                    return
            except ValueError:
                await self._reject(scope, receive, send)
                return

        received = 0

        async def limited_receive() -> Message:
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > limit:
                    raise _RequestBodyTooLarge
            return message

        try:
            await self.app(scope, limited_receive, send)
        except _RequestBodyTooLarge:
            await self._reject(scope, receive, send)

    @staticmethod
    async def _reject(scope: Scope, receive: Receive, send: Send) -> None:
        response = JSONResponse(
            status_code=413,
            content={
                "error": {
                    "code": "request_body_too_large",
                    "message": "요청 본문이 허용 크기를 초과했습니다.",
                    "field": None,
                    "severity": "error",
                    "row": None,
                    "column": None,
                },
                "request_id": None,
            },
        )
        await response(scope, receive, send)


def _error_response(request: Request, error: ApiError) -> JSONResponse:
    return JSONResponse(
        status_code=error.status_code,
        headers=error.headers,
        content={
            "error": {
                "code": error.code,
                "message": error.message,
                "field": error.field,
                "severity": error.severity,
                "row": error.row,
                "column": error.column,
            },
            "request_id": getattr(request.state, "request_id", None),
        },
    )


def _safe_spa_candidate(root: Path, full_path: str) -> Path | None:
    candidate = (root / full_path).resolve()
    try:
        candidate.relative_to(root)
    except ValueError:
        return None
    return candidate


def _is_allowed_spa_asset(full_path: str) -> bool:
    path = PurePosixPath(full_path)
    if path.is_absolute() or ".." in path.parts or not path.parts:
        return False
    if path.parts[0] in _FORBIDDEN_STATIC_PREFIXES:
        return False
    if len(path.parts) == 1:
        return path.name in _SPA_ROOT_FILES
    return path.parts[0] == "assets" and path.suffix.lower() in _SPA_ASSET_SUFFIXES


def create_app(settings: Settings | None = None) -> FastAPI:
    resolved_settings = settings or Settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        database: Database | None = None
        if resolved_settings.observed_research_enabled:
            from soil_health.application.observed_research import load_observed_research_artifacts

            app.state.observed_research_artifacts = load_observed_research_artifacts(
                resolved_settings
            )
        if resolved_settings.observed_evaluation_enabled:
            from soil_health.application.observed_evaluation import (
                load_observed_evaluation_framework,
            )

            base_artifacts = app.state.observed_research_artifacts
            if base_artifacts is None:  # guarded by Settings; defensive only
                raise RuntimeError("observed evaluation requires the observed research snapshot")
            app.state.observed_evaluation_artifacts = load_observed_evaluation_framework(
                resolved_settings, base_artifacts
            )
        if resolved_settings.database_required:
            from soil_health.infrastructure.database import Database as DatabaseFactory

            if resolved_settings.database_url is None:  # guarded by Settings; defensive only
                raise RuntimeError("database URL is required for this mode")
            database = DatabaseFactory(resolved_settings.database_url)
            if resolved_settings.mode is AppMode.LOCAL_DEV and resolved_settings.auto_create_schema:
                database.create_schema()
        app.state.database = database
        try:
            yield
        finally:
            if database is not None:
                database.dispose()

    secure_mode = resolved_settings.mode in {AppMode.PUBLIC_DEMO, AppMode.PRODUCTION}
    application = FastAPI(
        title="Soil Health Model Builder API",
        version="0.3.0",
        docs_url=None if secure_mode else "/docs",
        redoc_url=None if secure_mode else "/redoc",
        openapi_url=None if secure_mode else "/openapi.json",
        lifespan=lifespan,
    )
    application.state.settings = resolved_settings
    application.state.database = None
    application.state.observed_research_artifacts = None
    application.state.observed_evaluation_artifacts = None
    application.state.actor_provider = actor_provider_for(resolved_settings)
    application.state.qa_runtime = build_qa_runtime(resolved_settings)
    application.add_middleware(RequestContextMiddleware)
    if resolved_settings.mode is AppMode.LOCAL_DEV:
        application.add_middleware(LocalDevLoopbackMiddleware)
    if resolved_settings.mode is AppMode.PUBLIC_DEMO:
        application.add_middleware(
            RequestBodyLimitMiddleware,
            max_bytes=16 * 1024,
            large_body_paths={"/api/v1/compute/": 4 * 1024 * 1024},
        )
    if secure_mode:
        application.add_middleware(ProductionSecurityHeadersMiddleware)

    @application.exception_handler(ApiError)
    async def api_error_handler(request: Request, exc: ApiError) -> JSONResponse:
        return _error_response(request, exc)

    @application.exception_handler(RequestValidationError)
    async def validation_error_handler(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        first_error = exc.errors()[0] if exc.errors() else {}
        location = first_error.get("loc", ())
        field = ".".join(str(part) for part in location if part not in {"body", "query", "path"})
        return _error_response(
            request,
            ApiError(
                422,
                "request_validation_error",
                "요청이 API 계약과 일치하지 않습니다.",
                field=field or None,
            ),
        )

    @application.exception_handler(StarletteHttpException)
    async def http_error_handler(request: Request, exc: StarletteHttpException) -> JSONResponse:
        code = "route_not_found" if exc.status_code == 404 else "http_error"
        message = (
            "요청한 경로를 찾을 수 없습니다."
            if exc.status_code == 404
            else "요청 본문을 해석하지 못했습니다."
            if exc.status_code == 400
            else str(exc.detail)
        )
        return _error_response(request, ApiError(exc.status_code, code, message))

    application.include_router(health_router)
    application.include_router(version_router)
    # 무상태 계산 라우트 — 서버 자료를 읽지 않고 받은 행렬만 계산한다.
    # `/api/v1/research/*`(비공개 자료 제공)와 성격이 달라 모드와 무관하게 연다.
    application.include_router(compute_router)
    if resolved_settings.qa_enabled:
        application.include_router(qa_router)
    if resolved_settings.mode in {AppMode.LOCAL_DEV, AppMode.PRODUCTION}:
        from soil_health.api.routes.auth import router as auth_router

        application.include_router(auth_router)
    if resolved_settings.mode is AppMode.LOCAL_DEV:
        from soil_health.api.routes.local import router as local_router

        application.include_router(local_router)
        if resolved_settings.observed_research_enabled:
            from soil_health.api.routes.observed_research import router as observed_research_router

            application.include_router(observed_research_router)
            if resolved_settings.observed_evaluation_enabled:
                from soil_health.api.routes.observed_evaluation import (
                    router as observed_evaluation_router,
                )

                application.include_router(observed_evaluation_router)

    @application.api_route("/{full_path:path}", methods=["GET", "HEAD"], include_in_schema=False)
    async def spa_fallback(full_path: str) -> Response:
        if full_path in {"docs", "redoc", "openapi.json"}:
            raise ApiError(404, "route_not_found", "요청한 API 문서 경로를 찾을 수 없습니다.")
        if full_path == "api" or full_path.startswith("api/"):
            raise ApiError(404, "route_not_found", "요청한 API 경로를 찾을 수 없습니다.")
        if full_path == "health" or full_path.startswith("health/"):
            raise ApiError(404, "route_not_found", "요청한 health 경로를 찾을 수 없습니다.")

        spa_root_value = resolved_settings.spa_dist_dir
        if spa_root_value is None:
            raise ApiError(404, "route_not_found", "요청한 경로를 찾을 수 없습니다.")
        spa_root = spa_root_value.resolve()
        index_file = spa_root / "index.html"
        candidate = _safe_spa_candidate(spa_root, full_path)
        if candidate is None:
            raise ApiError(404, "route_not_found", "요청한 경로를 찾을 수 없습니다.")
        if full_path and _is_allowed_spa_asset(full_path) and candidate.is_file():
            cache_control = (
                "public, max-age=31536000, immutable"
                if full_path.startswith("assets/")
                else "no-cache"
            )
            return FileResponse(candidate, headers={"cache-control": cache_control})
        path_parts = PurePosixPath(full_path).parts
        if full_path and (
            Path(full_path).suffix or (path_parts and path_parts[0] in _FORBIDDEN_STATIC_PREFIXES)
        ):
            raise ApiError(404, "asset_not_found", "정적 asset을 찾을 수 없습니다.")
        if not index_file.is_file():
            raise ApiError(404, "spa_not_configured", "SPA index를 찾을 수 없습니다.")
        return FileResponse(
            index_file,
            media_type="text/html",
            headers={"cache-control": "no-store"},
        )

    return application


app = create_app()
