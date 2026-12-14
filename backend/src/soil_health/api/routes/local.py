"""Mode-gated owner-scoped local development routes."""

import hashlib
from typing import Annotated, cast
from uuid import UUID

from fastapi import APIRouter, File, Form, Request, Response, UploadFile, status

from soil_health.api.dependencies import ActorDependency
from soil_health.api.errors import ApiError
from soil_health.api.local_dependencies import SessionDependency
from soil_health.api.schemas.local import (
    ColumnMappingCreate,
    ColumnMappingResponse,
    DataClassification,
    DatasetCreate,
    DatasetImportForm,
    DatasetResponse,
    DatasetVersionResponse,
    FreezeCreate,
    FreezeResponse,
    MappingColumnRequest,
    ProjectCreate,
    ProjectListResponse,
    ProjectPatch,
    ProjectResponse,
    QcFindingResponse,
    QcRunCreate,
    QcRunResponse,
    WarningApprovalCreate,
    WarningApprovalResponse,
    WorkspaceUploadDatasetResponse,
    WorkspaceUploadForm,
    WorkspaceUploadPreviewResponse,
    WorkspaceUploadResponse,
)
from soil_health.application.local_workflow import LocalWorkflowService
from soil_health.domain.csv_contract import MAX_UPLOAD_BYTES
from soil_health.domain.workspace_upload import (
    ParsedWorkspaceUpload,
    SoilSystem,
    WorkspaceUploadError,
    parse_workspace_upload,
)
from soil_health.infrastructure.models import ColumnMappingRevision, QcRun

router = APIRouter(prefix="/api/v1", tags=["local development"])


def service(session: SessionDependency, actor: ActorDependency) -> LocalWorkflowService:
    return LocalWorkflowService(session, actor)


def mapping_response(mapping: ColumnMappingRevision) -> ColumnMappingResponse:
    return ColumnMappingResponse(
        id=mapping.id,
        dataset_version_id=mapping.dataset_version_id,
        revision=mapping.revision,
        dictionary_version=mapping.dictionary_version,
        columns=[MappingColumnRequest.model_validate(column) for column in mapping.columns],
        created_at=mapping.created_at,
    )


def qc_response(qc_run: QcRun) -> QcRunResponse:
    errors = [QcFindingResponse.model_validate(finding) for finding in qc_run.errors]
    warnings = [QcFindingResponse.model_validate(finding) for finding in qc_run.warnings]
    infos = [QcFindingResponse.model_validate(finding) for finding in qc_run.infos]
    return QcRunResponse(
        id=qc_run.id,
        dataset_version_id=qc_run.dataset_version_id,
        mapping_revision_id=qc_run.mapping_revision_id,
        dictionary_version=qc_run.dictionary_version,
        rule_version=qc_run.rule_version,
        status=qc_run.status,
        errors=errors,
        warnings=warnings,
        infos=infos,
        error_count=len(errors),
        warning_count=len(warnings),
        info_count=len(infos),
        created_at=qc_run.created_at,
    )


def _allowed_upload_type(filename: str, content_type: str | None) -> bool:
    extension = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if extension in {"csv", "tsv", "txt", "xlsx", "xlsm", "xls"}:
        return True
    return content_type in {
        "text/csv",
        "text/tab-separated-values",
        "application/csv",
        "application/octet-stream",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "application/vnd.ms-excel.sheet.macroEnabled.12",
        "application/vnd.ms-excel",
    }


def _workspace_dataset_response(parsed: ParsedWorkspaceUpload) -> WorkspaceUploadDatasetResponse:
    return WorkspaceUploadDatasetResponse(
        file_name=parsed.file_name,
        land_use=parsed.land_use,
        total_rows=parsed.total_rows,
        complete_rows=parsed.complete_rows,
        excluded_rows=parsed.excluded_rows,
        exact_duplicate_rows=parsed.exact_duplicate_rows,
        indicator_keys=list(parsed.indicator_keys),
        values=[list(row) for row in parsed.values],
        regions=list(parsed.regions),
        region_count=parsed.region_count,
        ignored_columns=list(parsed.ignored_columns),
    )


async def _read_upload(file: UploadFile, *, label: str = "파일") -> bytes:
    chunks: list[bytes] = []
    total = 0
    try:
        while chunk := await file.read(64 * 1024):
            total += len(chunk)
            if total > MAX_UPLOAD_BYTES:
                raise ApiError(413, "file_too_large", f"{label}은 최대 5 MB까지 허용됩니다.")
            chunks.append(chunk)
    finally:
        await file.close()
    return b"".join(chunks)


@router.post("/projects", status_code=status.HTTP_201_CREATED, response_model=ProjectResponse)
def create_project(
    payload: ProjectCreate,
    session: SessionDependency,
    actor: ActorDependency,
) -> ProjectResponse:
    return ProjectResponse.model_validate(
        LocalWorkflowService(session, actor).create_project(payload)
    )


@router.get("/projects", response_model=ProjectListResponse)
def list_projects(
    session: SessionDependency,
    actor: ActorDependency,
) -> ProjectListResponse:
    projects = LocalWorkflowService(session, actor).list_projects()
    return ProjectListResponse(items=[ProjectResponse.model_validate(item) for item in projects])


@router.get("/projects/{project_id}", response_model=ProjectResponse)
def get_project(
    project_id: UUID,
    session: SessionDependency,
    actor: ActorDependency,
) -> ProjectResponse:
    return ProjectResponse.model_validate(
        LocalWorkflowService(session, actor).get_project(project_id)
    )


@router.patch("/projects/{project_id}", response_model=ProjectResponse)
def patch_project(
    project_id: UUID,
    payload: ProjectPatch,
    session: SessionDependency,
    actor: ActorDependency,
) -> ProjectResponse:
    return ProjectResponse.model_validate(
        LocalWorkflowService(session, actor).patch_project(project_id, payload)
    )


@router.delete("/projects/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project(
    project_id: UUID,
    session: SessionDependency,
    actor: ActorDependency,
) -> Response:
    LocalWorkflowService(session, actor).delete_project(project_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/projects/{project_id}/datasets",
    status_code=status.HTTP_201_CREATED,
    response_model=DatasetResponse,
)
def create_dataset(
    project_id: UUID,
    payload: DatasetCreate,
    session: SessionDependency,
    actor: ActorDependency,
) -> DatasetResponse:
    return DatasetResponse.model_validate(
        LocalWorkflowService(session, actor).create_dataset(project_id, payload)
    )


@router.post(
    "/datasets/{dataset_id}/versions/import",
    status_code=status.HTTP_201_CREATED,
    response_model=DatasetVersionResponse,
)
async def import_dataset_version(
    dataset_id: UUID,
    request: Request,
    session: SessionDependency,
    actor: ActorDependency,
    file: Annotated[UploadFile, File()],
    data_classification: Annotated[DataClassification, Form()],
    approved_for_local_development: Annotated[bool, Form()],
) -> DatasetVersionResponse:
    form = await request.form()
    unexpected_fields = set(form).difference(
        {"file", "data_classification", "approved_for_local_development"}
    )
    if unexpected_fields:
        raise ApiError(
            422,
            "request_validation_error",
            "요청이 API 계약과 일치하지 않습니다.",
            field=sorted(unexpected_fields)[0],
        )
    metadata = DatasetImportForm(
        data_classification=data_classification,
        approved_for_local_development=approved_for_local_development,
    )
    if not file.filename:
        raise ApiError(422, "filename_required", "CSV 파일 이름이 필요합니다.", field="file")
    allowed_content_types = {"text/csv", "application/csv", "application/octet-stream"}
    if file.content_type not in allowed_content_types:
        raise ApiError(422, "csv_content_type_invalid", "CSV content type만 허용됩니다.")
    content = await _read_upload(file, label="CSV 파일")
    version = LocalWorkflowService(session, actor).import_dataset_version(
        dataset_id,
        filename=file.filename,
        content=content,
        classification=metadata.data_classification,
        approved_for_local_development=metadata.approved_for_local_development,
    )
    return DatasetVersionResponse.model_validate(version)


@router.post(
    "/workspace/imports/preview",
    status_code=status.HTTP_200_OK,
    response_model=WorkspaceUploadPreviewResponse,
)
async def preview_workspace_dataset(
    request: Request,
    file: Annotated[UploadFile, File()],
    land_use: Annotated[str | None, Form()] = None,
) -> WorkspaceUploadPreviewResponse:
    form = await request.form()
    unexpected_fields = set(form).difference({"file", "land_use"})
    if unexpected_fields:
        raise ApiError(
            422,
            "request_validation_error",
            "요청이 API 계약과 일치하지 않습니다.",
            field=sorted(unexpected_fields)[0],
        )
    if not file.filename:
        raise ApiError(422, "filename_required", "파일 이름이 필요합니다.", field="file")
    if not _allowed_upload_type(file.filename, file.content_type):
        raise ApiError(422, "file_content_type_invalid", "엑셀 또는 CSV 파일만 허용됩니다.")
    if land_use not in {None, "upland", "paddy"}:
        raise ApiError(
            422, "request_validation_error", "논·밭 값이 올바르지 않습니다.", field="land_use"
        )
    content = await _read_upload(file)
    try:
        parsed = parse_workspace_upload(
            content,
            filename=file.filename,
            land_use=cast(SoilSystem | None, land_use),
        )
    except WorkspaceUploadError as exc:
        raise ApiError(422, exc.code, exc.message, field="file") from exc
    return WorkspaceUploadPreviewResponse(
        source_sha256=hashlib.sha256(content).hexdigest(),
        parsed=_workspace_dataset_response(parsed),
    )


@router.post(
    "/workspace/imports",
    status_code=status.HTTP_201_CREATED,
    response_model=WorkspaceUploadResponse,
)
async def import_workspace_dataset(
    request: Request,
    session: SessionDependency,
    actor: ActorDependency,
    file: Annotated[UploadFile, File()],
    data_classification: Annotated[DataClassification, Form()],
    approved_for_local_development: Annotated[bool, Form()],
    dataset_name: Annotated[str, Form()],
    project_name: Annotated[str, Form()],
    land_use: Annotated[str | None, Form()] = None,
) -> WorkspaceUploadResponse:
    form = await request.form()
    unexpected_fields = set(form).difference(
        {
            "file",
            "data_classification",
            "approved_for_local_development",
            "dataset_name",
            "project_name",
            "land_use",
        }
    )
    if unexpected_fields:
        raise ApiError(
            422,
            "request_validation_error",
            "요청이 API 계약과 일치하지 않습니다.",
            field=sorted(unexpected_fields)[0],
        )
    metadata = WorkspaceUploadForm(
        data_classification=data_classification,
        approved_for_local_development=approved_for_local_development,
        dataset_name=dataset_name,
        project_name=project_name,
        land_use=land_use,
    )
    if not file.filename:
        raise ApiError(422, "filename_required", "파일 이름이 필요합니다.", field="file")
    if not _allowed_upload_type(file.filename, file.content_type):
        raise ApiError(422, "file_content_type_invalid", "엑셀 또는 CSV 파일만 허용됩니다.")
    project, dataset, version, parsed = LocalWorkflowService(
        session, actor
    ).create_workspace_upload_project(
        filename=file.filename,
        content=await _read_upload(file),
        classification=metadata.data_classification,
        approved_for_local_development=metadata.approved_for_local_development,
        dataset_name=metadata.dataset_name,
        project_name=metadata.project_name,
        land_use=cast(SoilSystem | None, metadata.land_use),
    )
    return WorkspaceUploadResponse(
        project=ProjectResponse.model_validate(project),
        dataset=DatasetResponse.model_validate(dataset),
        version=DatasetVersionResponse.model_validate(version),
        parsed=_workspace_dataset_response(parsed),
    )


@router.get("/dataset-versions/{version_id}", response_model=DatasetVersionResponse)
def get_dataset_version(
    version_id: UUID,
    session: SessionDependency,
    actor: ActorDependency,
) -> DatasetVersionResponse:
    version = LocalWorkflowService(session, actor).get_dataset_version(version_id)
    return DatasetVersionResponse.model_validate(version)


@router.post(
    "/dataset-versions/{version_id}/column-mappings",
    status_code=status.HTTP_201_CREATED,
    response_model=ColumnMappingResponse,
)
def create_mapping(
    version_id: UUID,
    payload: ColumnMappingCreate,
    session: SessionDependency,
    actor: ActorDependency,
) -> ColumnMappingResponse:
    mapping = LocalWorkflowService(session, actor).create_mapping(version_id, payload)
    return mapping_response(mapping)


@router.post(
    "/dataset-versions/{version_id}/qc-runs",
    status_code=status.HTTP_201_CREATED,
    response_model=QcRunResponse,
)
def run_qc(
    version_id: UUID,
    payload: QcRunCreate,
    session: SessionDependency,
    actor: ActorDependency,
) -> QcRunResponse:
    qc_run = LocalWorkflowService(session, actor).run_qc(version_id, payload)
    return qc_response(qc_run)


@router.post(
    "/dataset-versions/{version_id}/qc-runs/{qc_run_id}/warning-approvals",
    status_code=status.HTTP_201_CREATED,
    response_model=WarningApprovalResponse,
)
def approve_warning(
    version_id: UUID,
    qc_run_id: UUID,
    payload: WarningApprovalCreate,
    session: SessionDependency,
    actor: ActorDependency,
) -> WarningApprovalResponse:
    approval = LocalWorkflowService(session, actor).approve_warning(version_id, qc_run_id, payload)
    return WarningApprovalResponse.model_validate(approval)


@router.post(
    "/dataset-versions/{version_id}/freeze",
    status_code=status.HTTP_201_CREATED,
    response_model=FreezeResponse,
)
def freeze(
    version_id: UUID,
    payload: FreezeCreate,
    session: SessionDependency,
    actor: ActorDependency,
) -> FreezeResponse:
    snapshot = LocalWorkflowService(session, actor).freeze(version_id, payload)
    return FreezeResponse.model_validate(snapshot)
