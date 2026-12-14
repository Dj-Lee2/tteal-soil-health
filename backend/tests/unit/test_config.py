import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr, ValidationError

from soil_health.config import AppMode, Settings
from soil_health.main import create_app


def test_safest_default_is_public_demo() -> None:
    settings = Settings()

    assert settings.mode is AppMode.PUBLIC_DEMO
    assert settings.local_workflows_enabled is False
    assert settings.public_demo_enabled is True
    assert settings.real_data_enabled is False


def test_local_actor_identity_cannot_be_reconfigured() -> None:
    with pytest.raises(ValidationError, match="local-dev-actor"):
        Settings.model_validate(
            {
                "mode": AppMode.LOCAL_DEV,
                "database_url": "sqlite+pysqlite:///./test.db",
                "local_actor_id": "header-controlled-actor",
            }
        )


def test_production_requires_postgres_and_oidc_guard() -> None:
    with pytest.raises(ValidationError, match="production"):
        Settings(mode=AppMode.PRODUCTION)


def test_production_real_data_requires_storage_safety_gates() -> None:
    with pytest.raises(ValidationError, match="storage"):
        Settings(
            mode=AppMode.PRODUCTION,
            database_url="postgresql+psycopg://db.invalid/soil",
            oidc_issuer="https://accounts.google.com",
            oidc_client_id="example-client-id",
            oidc_client_secret=SecretStr("x" * 32),
            oidc_allowed_emails="researcher@example.invalid",
            session_secret="x" * 32,
            real_data_enabled=True,
        )


def test_production_never_mounts_demo_or_local_routes() -> None:
    settings = Settings(
        mode=AppMode.PRODUCTION,
        database_url="postgresql+psycopg://db.invalid/soil",
        oidc_issuer="https://accounts.google.com",
        oidc_client_id="example-client-id",
        oidc_client_secret=SecretStr("x" * 32),
        oidc_allowed_emails="researcher@example.invalid",
        session_secret="x" * 32,
    )
    with TestClient(create_app(settings)) as client:
        health = client.get("/health/live")
        assert health.status_code == 200
        assert health.headers["x-frame-options"] == "DENY"
        assert client.get("/api/v1/demo/bootstrap").status_code == 404
        assert client.get("/api/v1/projects").status_code == 404
        assert client.get("/docs").status_code == 404
        me = client.get("/api/v1/me")
        assert me.status_code == 401
        assert me.json()["error"]["code"] == "oidc_session_required"


def test_observed_artifacts_require_explicit_local_feature_gates(tmp_path: Path) -> None:
    base = {
        "mode": AppMode.LOCAL_DEV,
        "database_url": f"sqlite+pysqlite:///{tmp_path / 'local.db'}",
        "observed_research_snapshot_path": tmp_path / "snapshot.json",
        "observed_research_snapshot_sha256": "a" * 64,
    }
    with pytest.raises(ValidationError, match="observed_research_enabled requires"):
        Settings.model_validate(base)

    with pytest.raises(ValidationError, match="requires the observed snapshot"):
        Settings.model_validate(
            {
                **base,
                "observed_research_enabled": True,
                "observed_downloads_enabled": True,
            }
        )

    with pytest.raises(ValidationError, match="local_dev only"):
        Settings(
            mode=AppMode.PUBLIC_DEMO,
            observed_research_enabled=True,
        )


def test_observed_artifacts_require_absolute_paths_outside_spa_root(tmp_path: Path) -> None:
    with pytest.raises(ValidationError, match="must be absolute"):
        Settings(
            mode=AppMode.LOCAL_DEV,
            database_url=f"sqlite+pysqlite:///{tmp_path / 'local.db'}",
            observed_research_enabled=True,
            observed_research_snapshot_path=Path("relative/snapshot.json"),
            observed_research_snapshot_sha256="a" * 64,
        )

    with pytest.raises(ValidationError, match="cannot be inside spa_dist_dir"):
        Settings(
            mode=AppMode.LOCAL_DEV,
            database_url=f"sqlite+pysqlite:///{tmp_path / 'local.db'}",
            spa_dist_dir=tmp_path,
            observed_research_enabled=True,
            observed_research_snapshot_path=tmp_path / "snapshot.json",
            observed_research_snapshot_sha256="a" * 64,
        )


ENV_EXAMPLE = Path(__file__).resolve().parents[3] / ".env.example"
# Fixed literal, not an operator-facing setting.
ENV_EXAMPLE_EXEMPT = {"local_actor_id"}


def _env_example_names() -> set[str]:
    names: set[str] = set()
    for raw in ENV_EXAMPLE.read_text(encoding="utf-8").splitlines():
        line = raw.lstrip("# ").strip()
        if "=" not in line:
            continue
        name = line.split("=", 1)[0].strip()
        if re.fullmatch(r"SOIL_[A-Z0-9_]+", name):
            names.add(name)
    return names


def test_env_example_lists_every_setting_name() -> None:
    expected = {
        f"SOIL_{name.upper()}" for name in Settings.model_fields if name not in ENV_EXAMPLE_EXEMPT
    }
    documented = _env_example_names()

    # extra="forbid" means a stale documented name would refuse startup.
    assert documented - expected == set()
    assert expected - documented == set()
