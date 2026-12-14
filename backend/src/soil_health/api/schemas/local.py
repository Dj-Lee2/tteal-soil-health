"""Strict local-development resource DTOs."""

from datetime import datetime
from enum import StrEnum
from typing import Self
from uuid import UUID

from pydantic import Field, field_validator, model_validator

from soil_health.api.schemas.common import StrictApiModel
from soil_health.domain.mapping import ColumnRole


class ProjectCreate(StrictApiModel):
    name: str = Field(min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=4_000)

    @field_validator("name")
    @classmethod
    def name_must_not_be_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("project name must not be blank")
        return value.strip()


class ProjectPatch(StrictApiModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=4_000)

    @field_validator("name")
    @classmethod
    def name_must_not_be_blank(cls, value: str | None) -> str | None:
        if value is not None and not value.strip():
            raise ValueError("project name must not be blank")
        return value.strip() if value is not None else None

    @model_validator(mode="after")
    def require_change(self) -> Self:
        if not self.model_fields_set:
            raise ValueError("at least one project field is required")
        return self


class ProjectResponse(StrictApiModel):
    id: UUID
    name: str
    description: str | None
    created_at: datetime
    updated_at: datetime


class ProjectListResponse(StrictApiModel):
    items: list[ProjectResponse]


class DatasetCreate(StrictApiModel):
    name: str = Field(min_length=1, max_length=200)

    @field_validator("name")
    @classmethod
    def name_must_not_be_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("dataset name must not be blank")
        return value.strip()


class DatasetResponse(StrictApiModel):
    id: UUID
    project_id: UUID
    name: str
    created_at: datetime


class DataClassification(StrEnum):
    SYNTHETIC_FIXTURE = "synthetic_fixture"
    APPROVED_DEIDENTIFIED = "approved_deidentified"


class DatasetImportForm(StrictApiModel):
    data_classification: DataClassification
    approved_for_local_development: bool


class WorkspaceUploadForm(StrictApiModel):
    data_classification: DataClassification
    approved_for_local_development: bool
    dataset_name: str = Field(min_length=1, max_length=80)
    project_name: str = Field(min_length=1, max_length=100)
    land_use: str | None = Field(default=None, pattern="^(upland|paddy)$")

    @field_validator("dataset_name", "project_name")
    @classmethod
    def label_must_not_be_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("name must not be blank")
        return value.strip()


class DatasetVersionResponse(StrictApiModel):
    id: UUID
    dataset_id: UUID
    version_number: int
    state: str
    original_filename: str
    source_classification: DataClassification
    size_bytes: int
    sha256: str
    headers: list[str]
    row_count: int
    dictionary_version: str | None
    current_mapping_revision_id: UUID | None
    current_qc_run_id: UUID | None
    created_at: datetime
    frozen_at: datetime | None


class WorkspaceUploadDatasetResponse(StrictApiModel):
    file_name: str
    land_use: str
    total_rows: int
    complete_rows: int
    excluded_rows: int
    exact_duplicate_rows: int
    indicator_keys: list[str]
    values: list[list[float]]
    regions: list[str]
    region_count: int
    ignored_columns: list[str]


class WorkspaceUploadPreviewResponse(StrictApiModel):
    source_sha256: str
    parsed: WorkspaceUploadDatasetResponse


class WorkspaceUploadResponse(StrictApiModel):
    project: ProjectResponse
    dataset: DatasetResponse
    version: DatasetVersionResponse
    parsed: WorkspaceUploadDatasetResponse


class MappingColumnRequest(StrictApiModel):
    source_column: str = Field(min_length=1, max_length=255)
    role: ColumnRole
    indicator_id: str | None = Field(default=None, max_length=100)
    unit: str | None = Field(default=None, max_length=100)
    method_code: str | None = Field(default=None, max_length=100)


class ColumnMappingCreate(StrictApiModel):
    dictionary_version: str = Field(min_length=1, max_length=64)
    columns: list[MappingColumnRequest] = Field(min_length=3, max_length=512)


class ColumnMappingResponse(StrictApiModel):
    id: UUID
    dataset_version_id: UUID
    revision: int
    dictionary_version: str
    columns: list[MappingColumnRequest]
    created_at: datetime


class QcRunCreate(StrictApiModel):
    mapping_revision_id: UUID
    dictionary_version: str = Field(min_length=1, max_length=64)
    rule_version: str = Field(default="qc-v0.1", min_length=1, max_length=64)


class QcFindingResponse(StrictApiModel):
    id: str
    code: str
    severity: str
    message: str
    row: int | None
    column: str | None
    context: dict[str, object] | None


class QcRunResponse(StrictApiModel):
    id: UUID
    dataset_version_id: UUID
    mapping_revision_id: UUID
    dictionary_version: str
    rule_version: str
    status: str
    errors: list[QcFindingResponse]
    warnings: list[QcFindingResponse]
    infos: list[QcFindingResponse]
    error_count: int
    warning_count: int
    info_count: int
    created_at: datetime


class WarningApprovalCreate(StrictApiModel):
    warning_id: str = Field(min_length=1, max_length=64)
    reason: str = Field(min_length=10, max_length=2_000)

    @field_validator("reason")
    @classmethod
    def reason_must_be_substantive(cls, value: str) -> str:
        stripped = value.strip()
        if len(stripped) < 10:
            raise ValueError("approval reason must have at least 10 non-whitespace characters")
        return stripped


class WarningApprovalResponse(StrictApiModel):
    id: UUID
    dataset_version_id: UUID
    qc_run_id: UUID
    warning_id: str
    reason: str
    approved_at: datetime


class FreezeCreate(StrictApiModel):
    final_object_hash: str = Field(pattern=r"^[0-9a-f]{64}$")
    mapping_revision_id: UUID
    dictionary_version: str = Field(min_length=1, max_length=64)
    qc_run_id: UUID


class FreezeResponse(StrictApiModel):
    id: UUID
    dataset_version_id: UUID
    final_object_hash: str
    mapping_revision_id: UUID
    dictionary_version: str
    qc_run_id: UUID
    frozen_at: datetime
