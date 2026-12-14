from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect


def test_initial_migration_applies_to_empty_database(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("SOIL_DATABASE_URL", raising=False)
    backend_dir = Path(__file__).parents[2]
    database_path = tmp_path / "migration.db"
    config = Config(str(backend_dir / "alembic.ini"))
    config.set_main_option("script_location", str(backend_dir / "migrations"))
    config.set_main_option("sqlalchemy.url", f"sqlite+pysqlite:///{database_path}")

    command.upgrade(config, "head")

    tables = set(inspect(create_engine(f"sqlite+pysqlite:///{database_path}")).get_table_names())
    assert {
        "projects",
        "datasets",
        "dataset_versions",
        "column_mapping_revisions",
        "qc_runs",
        "warning_approvals",
        "dataset_freezes",
        "analysis_runs",
        "alembic_version",
    } <= tables
