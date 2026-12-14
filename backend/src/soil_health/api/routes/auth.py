"""Mode-specific actor/session guard route."""

from fastapi import APIRouter

from soil_health.api.dependencies import ActorDependency, SettingsDependency
from soil_health.api.schemas.common import StrictApiModel
from soil_health.config import AppMode
from soil_health.domain.actors import AuthenticationMethod

router = APIRouter(prefix="/api/v1", tags=["authentication"])


class ActorResponse(StrictApiModel):
    actor_id: str
    authentication: AuthenticationMethod
    mode: AppMode


@router.get("/me", response_model=ActorResponse)
def me(actor: ActorDependency, settings: SettingsDependency) -> ActorResponse:
    return ActorResponse(
        actor_id=actor.actor_id,
        authentication=actor.authentication,
        mode=settings.mode,
    )
