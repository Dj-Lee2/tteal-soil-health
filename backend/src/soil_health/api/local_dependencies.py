"""Database session dependencies used only by local development routes."""

from collections.abc import Iterator
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy.orm import Session

from soil_health.api.errors import ApiError
from soil_health.infrastructure.database import Database


def get_database(request: Request) -> Database:
    database: Database | None = request.app.state.database
    if database is None:
        raise ApiError(503, "database_unavailable", "이 제품 모드에는 데이터베이스가 없습니다.")
    return database


def get_session(database: Annotated[Database, Depends(get_database)]) -> Iterator[Session]:
    with database.session() as session:
        yield session


SessionDependency = Annotated[Session, Depends(get_session)]
