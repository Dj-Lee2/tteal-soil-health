"""Loopback-only aggregate route for the observed evaluation-design lab."""

from fastapi import APIRouter, Response

from soil_health.api.dependencies import (
    ActorDependency,
    ObservedEvaluationArtifactsDependency,
)
from soil_health.api.schemas.observed_evaluation import ObservedEvaluationFramework

router = APIRouter(
    prefix="/api/v1/research/observed-upland/evaluation-framework",
    tags=["local observed evaluation"],
)
_PRIVATE_HEADERS = {
    "Cache-Control": "private, no-store",
    "Pragma": "no-cache",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
}


@router.get("", response_model=ObservedEvaluationFramework)
def get_observed_evaluation_framework(
    artifacts: ObservedEvaluationArtifactsDependency,
    actor: ActorDependency,
    response: Response,
) -> ObservedEvaluationFramework:
    del actor
    response.headers.update(_PRIVATE_HEADERS)
    return artifacts.framework
