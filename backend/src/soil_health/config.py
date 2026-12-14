"""Validated runtime settings and mutually exclusive product modes."""

from enum import StrEnum
from pathlib import Path
from typing import Literal, Self

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class AppMode(StrEnum):
    PUBLIC_DEMO = "public_demo"
    LOCAL_DEV = "local_dev"
    PRODUCTION = "production"


class Settings(BaseSettings):
    """Environment-backed settings with fail-closed production gates."""

    model_config = SettingsConfigDict(
        env_prefix="SOIL_",
        case_sensitive=False,
        extra="forbid",
    )

    mode: AppMode = AppMode.PUBLIC_DEMO
    database_url: str | None = None
    auto_create_schema: bool = False
    spa_dist_dir: Path | None = None
    local_actor_id: Literal["local-dev-actor"] = "local-dev-actor"

    observed_research_enabled: bool = False
    observed_downloads_enabled: bool = False
    observed_research_snapshot_path: Path | None = None
    observed_research_snapshot_sha256: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")
    observed_research_report_path: Path | None = None
    observed_research_report_sha256: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")
    observed_management_template_path: Path | None = None
    observed_management_template_sha256: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")

    observed_evaluation_enabled: bool = False
    observed_evaluation_snapshot_path: Path | None = None
    observed_evaluation_snapshot_sha256: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")

    # Literature Q&A (LLM). Enabled only when an API key is present. Grounded in the public
    # evidence library; the endpoint is rate-limited to bound cost/abuse on the public site.
    openai_api_key: str | None = None
    llm_model: str = "gpt-4o-mini"
    qa_per_ip_hourly_limit: int = 8
    qa_global_daily_limit: int = 300

    @property
    def qa_enabled(self) -> bool:
        return bool(self.openai_api_key)

    oidc_issuer: str | None = None
    oidc_client_id: str | None = None
    oidc_client_secret: SecretStr | None = None
    oidc_allowed_emails: tuple[str, ...] = ()
    session_secret: SecretStr | None = None

    real_data_enabled: bool = False
    storage_endpoint: str | None = None
    storage_bucket: str | None = None
    storage_access_key_id: str | None = None
    storage_secret_access_key: SecretStr | None = None
    storage_server_side_encryption: bool = False
    storage_versioning_enabled: bool = False
    storage_independent_backup_enabled: bool = False

    @field_validator("oidc_allowed_emails", mode="before")
    @classmethod
    def parse_allowed_emails(cls, value: object) -> object:
        if isinstance(value, str):
            return tuple(part.strip().lower() for part in value.split(",") if part.strip())
        if isinstance(value, (list, tuple, set)):
            return tuple(str(part).strip().lower() for part in value if str(part).strip())
        return value

    @model_validator(mode="after")
    def validate_mode_boundaries(self) -> Self:
        observed_pairs = (
            (
                self.observed_research_snapshot_path,
                self.observed_research_snapshot_sha256,
                "observed research snapshot",
            ),
            (
                self.observed_research_report_path,
                self.observed_research_report_sha256,
                "observed research report",
            ),
            (
                self.observed_management_template_path,
                self.observed_management_template_sha256,
                "observed management template",
            ),
            (
                self.observed_evaluation_snapshot_path,
                self.observed_evaluation_snapshot_sha256,
                "observed evaluation framework",
            ),
        )
        observed_configured = (
            self.observed_research_enabled
            or self.observed_downloads_enabled
            or self.observed_evaluation_enabled
            or any(path is not None or digest is not None for path, digest, _ in observed_pairs)
        )
        if observed_configured and self.mode is not AppMode.LOCAL_DEV:
            raise ValueError("observed research artifacts are local_dev only")
        for path, digest, label in observed_pairs:
            if (path is None) != (digest is None):
                raise ValueError(f"{label} requires both path and sha256")
            if path is not None and not path.expanduser().is_absolute():
                raise ValueError(f"{label} path must be absolute")

        snapshot_configured = self.observed_research_snapshot_path is not None
        downloads_configured = (
            self.observed_research_report_path is not None
            or self.observed_management_template_path is not None
        )
        if self.observed_research_enabled != snapshot_configured:
            raise ValueError(
                "observed_research_enabled requires exactly one configured "
                "snapshot path/sha256 pair"
            )
        if self.observed_downloads_enabled:
            if not self.observed_research_enabled or not downloads_configured:
                raise ValueError(
                    "observed_downloads_enabled requires the observed snapshot "
                    "and at least one download"
                )
        elif downloads_configured:
            raise ValueError("observed download artifacts require observed_downloads_enabled")

        evaluation_configured = self.observed_evaluation_snapshot_path is not None
        if self.observed_evaluation_enabled != evaluation_configured:
            raise ValueError(
                "observed_evaluation_enabled requires exactly one configured "
                "evaluation snapshot path/sha256 pair"
            )
        if self.observed_evaluation_enabled and not self.observed_research_enabled:
            raise ValueError("observed_evaluation_enabled requires observed_research_enabled")

        if self.spa_dist_dir is not None:
            spa_root = self.spa_dist_dir.expanduser().resolve()
            for path, _, label in observed_pairs:
                if path is None:
                    continue
                artifact = path.expanduser().resolve()
                if artifact == spa_root or spa_root in artifact.parents:
                    raise ValueError(f"{label} cannot be inside spa_dist_dir")

        if self.mode is not AppMode.PRODUCTION and self.real_data_enabled:
            raise ValueError("real_data_enabled is only valid in production")

        if self.mode is AppMode.LOCAL_DEV and not self.database_url:
            raise ValueError("local_dev requires a database_url")

        if self.mode is AppMode.PRODUCTION:
            problems: list[str] = []
            if not self.database_url or not self.database_url.startswith(
                ("postgresql://", "postgresql+psycopg://")
            ):
                problems.append("production requires a PostgreSQL database_url")
            if self.auto_create_schema:
                problems.append("production schema must be managed by Alembic")
            if self.oidc_issuer != "https://accounts.google.com":
                problems.append("production requires the Google OIDC issuer")
            if not self.oidc_client_id or not self.oidc_client_id.strip():
                problems.append("production requires an OIDC client ID")
            if (
                self.oidc_client_secret is None
                or len(self.oidc_client_secret.get_secret_value().strip()) < 16
            ):
                problems.append("production requires an OIDC client secret")
            if not self.oidc_allowed_emails or any(
                email.count("@") != 1
                or email.startswith("@")
                or email.endswith("@")
                or any(character.isspace() for character in email)
                for email in self.oidc_allowed_emails
            ):
                problems.append("production requires an approved OIDC email allowlist")
            if (
                self.session_secret is None
                or len(self.session_secret.get_secret_value().strip()) < 32
            ):
                problems.append("production requires a session secret of at least 32 characters")
            if self.real_data_enabled:
                required_storage_values = (
                    self.storage_endpoint,
                    self.storage_bucket,
                    self.storage_access_key_id,
                    self.storage_secret_access_key,
                )
                if not all(required_storage_values) or not all(
                    value.get_secret_value().strip()
                    if isinstance(value, SecretStr)
                    else str(value).strip()
                    for value in required_storage_values
                ):
                    problems.append(
                        "production real data requires complete object storage settings"
                    )
                if not (
                    self.storage_server_side_encryption
                    and self.storage_versioning_enabled
                    and self.storage_independent_backup_enabled
                ):
                    problems.append(
                        "production real data requires storage encryption, versioning, and "
                        "independent backup safety gates"
                    )
            if problems:
                raise ValueError("; ".join(problems))

        return self

    @property
    def public_demo_enabled(self) -> bool:
        return self.mode is AppMode.PUBLIC_DEMO

    @property
    def local_workflows_enabled(self) -> bool:
        return self.mode is AppMode.LOCAL_DEV

    @property
    def database_required(self) -> bool:
        return self.mode in {AppMode.LOCAL_DEV, AppMode.PRODUCTION}
