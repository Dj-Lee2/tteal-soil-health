"""Mutually exclusive owner identity providers for each application mode."""

from dataclasses import dataclass
from typing import Literal, Protocol

from fastapi import Request

from soil_health.api.errors import ApiError
from soil_health.config import AppMode, Settings

AuthenticationMethod = Literal["fixed_local_dev_actor", "oidc_session"]


@dataclass(frozen=True, slots=True)
class Actor:
    actor_id: str
    authentication: AuthenticationMethod


class ActorProvider(Protocol):
    def actor_for(self, request: Request) -> Actor: ...


class LocalDevActorProvider:
    def __init__(self, actor_id: str) -> None:
        self._actor = Actor(actor_id, "fixed_local_dev_actor")

    def actor_for(self, request: Request) -> Actor:
        del request
        return self._actor


class ProductionOidcActorProvider:
    """Accept only an actor set by a future verified server-side OIDC session layer."""

    def actor_for(self, request: Request) -> Actor:
        actor = getattr(request.state, "verified_oidc_actor", None)
        if isinstance(actor, Actor) and actor.authentication == "oidc_session":
            return actor
        raise ApiError(
            401,
            "oidc_session_required",
            "검증된 Google OIDC 서버 세션이 필요합니다.",
        )


class PublicDemoActorProvider:
    def actor_for(self, request: Request) -> Actor:
        del request
        raise ApiError(403, "actor_not_available", "공개 데모에는 사용자 리소스가 없습니다.")


def actor_provider_for(settings: Settings) -> ActorProvider:
    if settings.mode is AppMode.LOCAL_DEV:
        return LocalDevActorProvider(settings.local_actor_id)
    if settings.mode is AppMode.PRODUCTION:
        return ProductionOidcActorProvider()
    return PublicDemoActorProvider()
