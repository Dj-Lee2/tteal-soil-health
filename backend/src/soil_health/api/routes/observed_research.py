"""Loopback-only aggregate observed-research routes."""

import hashlib

from fastapi import APIRouter, Response

from soil_health.api.dependencies import (
    ActorDependency,
    ObservedResearchArtifactsDependency,
)
from soil_health.api.errors import ApiError
from soil_health.api.schemas.observed_research import ObservedResearchSnapshot

router = APIRouter(prefix="/api/v1/research/observed-upland", tags=["local observed research"])
_PRIVATE_HEADERS = {
    "Cache-Control": "private, no-store",
    "Pragma": "no-cache",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
}


@router.get("", response_model=ObservedResearchSnapshot)
def get_observed_research(
    artifacts: ObservedResearchArtifactsDependency,
    actor: ActorDependency,
    response: Response,
) -> ObservedResearchSnapshot:
    del actor
    response.headers.update(_PRIVATE_HEADERS)
    return artifacts.snapshot


@router.get("/exports/reports", response_class=Response)
def download_observed_reports(
    artifacts: ObservedResearchArtifactsDependency,
    actor: ActorDependency,
) -> Response:
    del actor
    content = artifacts.report
    if content is None:
        raise ApiError(
            404, "observed_report_not_configured", "관측 연구 보고서가 구성되지 않았습니다."
        )
    return Response(
        content=content,
        media_type="application/zip",
        headers={
            **_PRIVATE_HEADERS,
            "Content-Disposition": (
                'attachment; filename="observed-upland-research-reports-v0.1.zip"'
            ),
            "X-Content-SHA256": hashlib.sha256(content).hexdigest(),
        },
    )


@router.get("/exports/management-template", response_class=Response)
def download_management_template(
    artifacts: ObservedResearchArtifactsDependency,
    actor: ActorDependency,
) -> Response:
    del actor
    content = artifacts.management_template
    if content is None:
        raise ApiError(
            404,
            "management_template_not_configured",
            "관리체계 입력 양식이 구성되지 않았습니다.",
        )
    return Response(
        content=content,
        media_type="text/csv",
        headers={
            **_PRIVATE_HEADERS,
            "Content-Disposition": 'attachment; filename="management-metadata-template-v0.1.csv"',
            "X-Content-SHA256": hashlib.sha256(content).hexdigest(),
        },
    )
