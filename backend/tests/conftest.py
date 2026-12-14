from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from soil_health.config import AppMode, Settings
from soil_health.main import create_app


@pytest.fixture
def local_settings(tmp_path: Path) -> Settings:
    return Settings(
        mode=AppMode.LOCAL_DEV,
        database_url=f"sqlite+pysqlite:///{tmp_path / 'local.db'}",
        auto_create_schema=True,
    )


@pytest.fixture
def local_client(local_settings: Settings) -> Iterator[TestClient]:
    with TestClient(
        create_app(local_settings),
        base_url="http://localhost",
        client=("127.0.0.1", 50_000),
    ) as client:
        yield client


@pytest.fixture
def public_client() -> Iterator[TestClient]:
    settings = Settings(mode=AppMode.PUBLIC_DEMO)
    with TestClient(create_app(settings)) as client:
        yield client
