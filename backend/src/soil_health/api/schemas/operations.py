"""Operational and API version response contracts."""

from typing import Literal

from soil_health.api.schemas.common import StrictApiModel
from soil_health.config import AppMode


class HealthResponse(StrictApiModel):
    status: Literal["ok"]
    mode: AppMode
    observed_research_enabled: bool
    observed_evaluation_enabled: bool
    qa_enabled: bool = False


class ReadyResponse(StrictApiModel):
    status: Literal["ready"]
    mode: AppMode
    database: Literal["ready", "not_required"]
    observed_research_enabled: bool
    observed_evaluation_enabled: bool
    qa_enabled: bool = False


class VersionResponse(StrictApiModel):
    api_version: Literal["v1"] = "v1"
    contract_version: Literal["0.1"] = "0.1"
    database_schema_version: Literal["0001"] = "0001"
    backend_version: str
    # 배포본 커밋 ID(git archive가 적음). 개발 실행에서는 None.
    source_revision: str | None = None
