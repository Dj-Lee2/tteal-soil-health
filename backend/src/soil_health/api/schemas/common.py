"""Shared strict API model base."""

from pydantic import BaseModel, ConfigDict


class StrictApiModel(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)
