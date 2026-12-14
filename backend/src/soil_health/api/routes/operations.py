"""Health and version routes."""

import re
from functools import lru_cache
from pathlib import Path

from fastapi import APIRouter, Request

from soil_health import __version__
from soil_health.api.dependencies import SettingsDependency
from soil_health.api.errors import ApiError
from soil_health.api.schemas.operations import HealthResponse, ReadyResponse, VersionResponse

health_router = APIRouter(prefix="/health", tags=["operations"])
version_router = APIRouter(prefix="/api/v1", tags=["operations"])

_REVISION_RE = re.compile(r"^[0-9a-f]{40}$")
# git archive(export-subst)가 커밋 ID를 적은 파일.
# 설치본(site-packages)에 안 들어갈 수 있어 소스 경로도 본다.
_REVISION_FILES = (
    Path(__file__).resolve().parents[2] / "_source_revision.txt",
    Path("/app/backend/src/soil_health/_source_revision.txt"),
)


@lru_cache(maxsize=1)
def source_revision() -> str | None:
    """배포본의 커밋 ID(40자). 작업 폴더처럼 치환되지 않았으면 None.

    라이브에서 새 배포가 반영됐는지 판별하는 데 쓴다.
    """
    for path in _REVISION_FILES:
        try:
            value = path.read_text(encoding="ascii").strip()
        except (OSError, UnicodeDecodeError):
            continue
        if _REVISION_RE.fullmatch(value):
            return value
    return None


@health_router.get("/live", response_model=HealthResponse)
def live(settings: SettingsDependency) -> HealthResponse:
    return HealthResponse(
        status="ok",
        mode=settings.mode,
        observed_research_enabled=settings.observed_research_enabled,
        observed_evaluation_enabled=settings.observed_evaluation_enabled,
        qa_enabled=settings.qa_enabled,
    )


@health_router.get("/ready", response_model=ReadyResponse)
def ready(request: Request, settings: SettingsDependency) -> ReadyResponse:
    if not settings.database_required:
        return ReadyResponse(
            status="ready",
            mode=settings.mode,
            database="not_required",
            observed_research_enabled=settings.observed_research_enabled,
            observed_evaluation_enabled=settings.observed_evaluation_enabled,
            qa_enabled=settings.qa_enabled,
        )
    database = request.app.state.database
    if database is None:
        raise ApiError(503, "database_not_ready", "데이터베이스가 구성되지 않았습니다.")
    try:
        database.ping()
    except Exception as exc:
        raise ApiError(
            503, "database_not_ready", "데이터베이스 준비 상태를 확인할 수 없습니다."
        ) from exc
    return ReadyResponse(
        status="ready",
        mode=settings.mode,
        database="ready",
        observed_research_enabled=settings.observed_research_enabled,
        observed_evaluation_enabled=settings.observed_evaluation_enabled,
        qa_enabled=settings.qa_enabled,
    )


@version_router.get("/version", response_model=VersionResponse)
def version() -> VersionResponse:
    return VersionResponse(backend_version=__version__, source_revision=source_revision())
