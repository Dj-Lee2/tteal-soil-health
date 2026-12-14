"""FastAPI dependencies for mode, actor, and observed artifacts."""

from typing import Annotated

from fastapi import Depends, Request

from soil_health.api.errors import ApiError
from soil_health.application.observed_evaluation import ObservedEvaluationArtifacts
from soil_health.application.observed_research import ObservedResearchArtifacts
from soil_health.config import Settings
from soil_health.domain.actors import Actor, ActorProvider


def get_settings(request: Request) -> Settings:
    settings: Settings = request.app.state.settings
    return settings


def get_actor(request: Request) -> Actor:
    provider: ActorProvider = request.app.state.actor_provider
    return provider.actor_for(request)


def get_observed_research_artifacts(request: Request) -> ObservedResearchArtifacts:
    artifacts: ObservedResearchArtifacts | None = request.app.state.observed_research_artifacts
    if artifacts is None:
        raise ApiError(
            503,
            "observed_research_not_ready",
            "검증된 관측 연구 artifact가 준비되지 않았습니다.",
        )
    return artifacts


def get_observed_evaluation_artifacts(request: Request) -> ObservedEvaluationArtifacts:
    artifacts: ObservedEvaluationArtifacts | None = request.app.state.observed_evaluation_artifacts
    if artifacts is None:
        raise ApiError(
            503,
            "observed_evaluation_not_ready",
            "검증된 평가 설계 framework가 준비되지 않았습니다.",
        )
    return artifacts


SettingsDependency = Annotated[Settings, Depends(get_settings)]
ActorDependency = Annotated[Actor, Depends(get_actor)]
ObservedResearchArtifactsDependency = Annotated[
    ObservedResearchArtifacts,
    Depends(get_observed_research_artifacts),
]
ObservedEvaluationArtifactsDependency = Annotated[
    ObservedEvaluationArtifacts,
    Depends(get_observed_evaluation_artifacts),
]
