"""Owner-scoped local-development vertical workflow service."""

import hashlib
from pathlib import PurePath
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from soil_health.api.errors import ApiError
from soil_health.api.schemas.local import (
    ColumnMappingCreate,
    DataClassification,
    DatasetCreate,
    FreezeCreate,
    ProjectCreate,
    ProjectPatch,
    QcRunCreate,
    WarningApprovalCreate,
)
from soil_health.domain.actors import Actor
from soil_health.domain.csv_contract import CsvContractError, parse_wide_csv
from soil_health.domain.mapping import (
    ColumnRole,
    MappingColumn,
    MappingContractError,
    validate_mapping,
)
from soil_health.domain.qc import QC_RULE_VERSION, evaluate_qc
from soil_health.domain.states import DatasetVersionState, StateTransitionError, transition_state
from soil_health.domain.workspace_upload import (
    ParsedWorkspaceUpload,
    SoilSystem,
    WorkspaceUploadError,
    parse_workspace_upload,
)
from soil_health.infrastructure.models import (
    ColumnMappingRevision,
    Dataset,
    DatasetFreeze,
    DatasetVersion,
    Project,
    QcRun,
    WarningApproval,
    utc_now,
)


class LocalWorkflowService:
    def __init__(self, session: Session, actor: Actor) -> None:
        self.session = session
        self.actor = actor

    def _not_found(self, resource: str) -> ApiError:
        return ApiError(404, "resource_not_found", f"{resource}을(를) 찾을 수 없습니다.")

    def _project(self, project_id: UUID) -> Project:
        project = self.session.scalar(
            select(Project).where(
                Project.id == project_id,
                Project.owner_id == self.actor.actor_id,
            )
        )
        if project is None:
            raise self._not_found("프로젝트")
        return project

    def _dataset(self, dataset_id: UUID) -> Dataset:
        dataset = self.session.scalar(
            select(Dataset).where(
                Dataset.id == dataset_id,
                Dataset.owner_id == self.actor.actor_id,
            )
        )
        if dataset is None:
            raise self._not_found("데이터셋")
        return dataset

    def _version(self, version_id: UUID) -> DatasetVersion:
        version = self.session.scalar(
            select(DatasetVersion).where(
                DatasetVersion.id == version_id,
                DatasetVersion.owner_id == self.actor.actor_id,
            )
        )
        if version is None:
            raise self._not_found("데이터 버전")
        return version

    def create_project(self, payload: ProjectCreate) -> Project:
        project = Project(
            owner_id=self.actor.actor_id,
            name=payload.name.strip(),
            description=payload.description,
        )
        self.session.add(project)
        self.session.commit()
        self.session.refresh(project)
        return project

    def list_projects(self) -> list[Project]:
        return list(
            self.session.scalars(
                select(Project)
                .where(Project.owner_id == self.actor.actor_id)
                .order_by(Project.created_at, Project.id)
            )
        )

    def get_project(self, project_id: UUID) -> Project:
        return self._project(project_id)

    def patch_project(self, project_id: UUID, payload: ProjectPatch) -> Project:
        project = self._project(project_id)
        if "name" in payload.model_fields_set and payload.name is not None:
            project.name = payload.name.strip()
        if "description" in payload.model_fields_set:
            project.description = payload.description
        project.updated_at = utc_now()
        self.session.commit()
        self.session.refresh(project)
        return project

    def delete_project(self, project_id: UUID) -> None:
        project = self._project(project_id)
        frozen_snapshot_id = self.session.scalar(
            select(DatasetFreeze.id)
            .join(
                DatasetVersion,
                DatasetFreeze.dataset_version_id == DatasetVersion.id,
            )
            .join(Dataset, DatasetVersion.dataset_id == Dataset.id)
            .where(
                Dataset.project_id == project.id,
                DatasetFreeze.owner_id == self.actor.actor_id,
            )
            .limit(1)
        )
        if frozen_snapshot_id is not None:
            raise ApiError(
                409,
                "project_contains_frozen_dataset",
                "동결 snapshot이 있는 프로젝트는 삭제할 수 없습니다.",
            )
        self.session.delete(project)
        self.session.commit()

    def create_dataset(self, project_id: UUID, payload: DatasetCreate) -> Dataset:
        self._project(project_id)
        dataset = Dataset(
            project_id=project_id,
            owner_id=self.actor.actor_id,
            name=payload.name.strip(),
        )
        self.session.add(dataset)
        self.session.commit()
        self.session.refresh(dataset)
        return dataset

    def import_dataset_version(
        self,
        dataset_id: UUID,
        *,
        filename: str,
        content: bytes,
        classification: DataClassification,
        approved_for_local_development: bool,
    ) -> DatasetVersion:
        dataset = self._dataset(dataset_id)
        if not approved_for_local_development:
            raise ApiError(
                422,
                "local_data_approval_required",
                "합성 fixture 또는 명시적으로 승인된 비식별 자료임을 확인해야 합니다.",
                field="approved_for_local_development",
            )
        try:
            parsed = parse_wide_csv(content, filename=filename)
        except CsvContractError as exc:
            raise ApiError(
                422,
                exc.code,
                exc.message,
                field="file",
                column=exc.column,
            ) from exc

        current_max = self.session.scalar(
            select(func.max(DatasetVersion.version_number)).where(
                DatasetVersion.dataset_id == dataset_id,
                DatasetVersion.owner_id == self.actor.actor_id,
            )
        )
        safe_filename = PurePath(filename.replace("\\", "/")).name[:255] or "upload.csv"
        version = DatasetVersion(
            dataset_id=dataset.id,
            owner_id=self.actor.actor_id,
            version_number=(current_max or 0) + 1,
            state=DatasetVersionState.VERIFIED.value,
            original_filename=safe_filename,
            source_classification=classification.value,
            size_bytes=len(content),
            sha256=hashlib.sha256(content).hexdigest(),
            content=content,
            headers=list(parsed.headers),
            row_count=parsed.row_count,
        )
        self.session.add(version)
        self.session.commit()
        self.session.refresh(version)
        return version

    def create_workspace_upload_project(
        self,
        *,
        filename: str,
        content: bytes,
        classification: DataClassification,
        approved_for_local_development: bool,
        dataset_name: str,
        project_name: str,
        land_use: SoilSystem | None,
    ) -> tuple[Project, Dataset, DatasetVersion, ParsedWorkspaceUpload]:
        if not approved_for_local_development:
            raise ApiError(
                422,
                "local_data_approval_required",
                "합성 fixture 또는 명시적으로 승인된 비식별 자료임을 확인해야 합니다.",
                field="approved_for_local_development",
            )
        try:
            parsed = parse_workspace_upload(content, filename=filename, land_use=land_use)
        except WorkspaceUploadError as exc:
            raise ApiError(422, exc.code, exc.message, field="file") from exc

        project = Project(
            owner_id=self.actor.actor_id,
            name=project_name.strip(),
            description="엑셀/CSV 서버 업로드로 생성한 분석입니다.",
        )
        self.session.add(project)
        self.session.flush()
        dataset = Dataset(
            project_id=project.id,
            owner_id=self.actor.actor_id,
            name=dataset_name.strip(),
        )
        self.session.add(dataset)
        self.session.flush()
        safe_filename = PurePath(filename.replace("\\", "/")).name[:255] or "upload.xlsx"
        version = DatasetVersion(
            dataset_id=dataset.id,
            owner_id=self.actor.actor_id,
            version_number=1,
            state=DatasetVersionState.VERIFIED.value,
            original_filename=safe_filename,
            source_classification=classification.value,
            size_bytes=len(content),
            sha256=hashlib.sha256(content).hexdigest(),
            content=content,
            headers=list(parsed.headers),
            row_count=parsed.total_rows,
        )
        self.session.add(version)
        self.session.commit()
        self.session.refresh(project)
        self.session.refresh(dataset)
        self.session.refresh(version)
        return project, dataset, version, parsed

    def get_dataset_version(self, version_id: UUID) -> DatasetVersion:
        return self._version(version_id)

    @staticmethod
    def _domain_columns(payload: ColumnMappingCreate) -> tuple[MappingColumn, ...]:
        return tuple(
            MappingColumn(
                source_column=column.source_column,
                role=column.role,
                indicator_id=column.indicator_id,
                unit=column.unit,
                method_code=column.method_code,
            )
            for column in payload.columns
        )

    @staticmethod
    def _stored_columns(record: ColumnMappingRevision) -> tuple[MappingColumn, ...]:
        return tuple(
            MappingColumn(
                source_column=str(column["source_column"]),
                role=ColumnRole(str(column["role"])),
                indicator_id=(
                    str(column["indicator_id"]) if column.get("indicator_id") is not None else None
                ),
                unit=str(column["unit"]) if column.get("unit") is not None else None,
                method_code=(
                    str(column["method_code"]) if column.get("method_code") is not None else None
                ),
            )
            for column in record.columns
        )

    def create_mapping(
        self, version_id: UUID, payload: ColumnMappingCreate
    ) -> ColumnMappingRevision:
        version = self._version(version_id)
        if version.state == DatasetVersionState.FROZEN.value:
            raise ApiError(409, "dataset_version_frozen", "동결된 데이터 버전은 바꿀 수 없습니다.")
        parsed = parse_wide_csv(version.content, filename=version.original_filename)
        domain_columns = self._domain_columns(payload)
        try:
            validate_mapping(
                parsed,
                dictionary_version=payload.dictionary_version,
                columns=domain_columns,
            )
        except MappingContractError as exc:
            raise ApiError(422, exc.code, exc.message, field=exc.field) from exc

        current_max = self.session.scalar(
            select(func.max(ColumnMappingRevision.revision)).where(
                ColumnMappingRevision.dataset_version_id == version.id,
                ColumnMappingRevision.owner_id == self.actor.actor_id,
            )
        )
        mapping = ColumnMappingRevision(
            dataset_version_id=version.id,
            owner_id=self.actor.actor_id,
            revision=(current_max or 0) + 1,
            dictionary_version=payload.dictionary_version,
            columns=[column.model_dump(mode="json") for column in payload.columns],
        )
        self.session.add(mapping)
        self.session.flush()
        if version.state != DatasetVersionState.MAPPED.value:
            try:
                version.state = transition_state(
                    DatasetVersionState(version.state), DatasetVersionState.MAPPED
                ).value
            except StateTransitionError as exc:
                raise ApiError(409, "state_transition_invalid", str(exc)) from exc
        version.current_mapping_revision_id = mapping.id
        version.current_qc_run_id = None
        version.dictionary_version = payload.dictionary_version
        self.session.commit()
        self.session.refresh(mapping)
        return mapping

    def run_qc(self, version_id: UUID, payload: QcRunCreate) -> QcRun:
        version = self._version(version_id)
        if payload.rule_version != QC_RULE_VERSION:
            raise ApiError(
                422,
                "qc_rule_version_unsupported",
                f"지원하지 않는 QC 규칙 버전입니다: {payload.rule_version}",
                field="rule_version",
            )
        if version.state != DatasetVersionState.MAPPED.value:
            raise ApiError(409, "dataset_not_mapped", "최신 mapping revision이 필요합니다.")
        if version.current_mapping_revision_id != payload.mapping_revision_id:
            raise ApiError(
                409,
                "mapping_revision_not_current",
                "QC에는 현재 mapping revision을 사용해야 합니다.",
            )
        mapping = self.session.scalar(
            select(ColumnMappingRevision).where(
                ColumnMappingRevision.id == payload.mapping_revision_id,
                ColumnMappingRevision.dataset_version_id == version.id,
                ColumnMappingRevision.owner_id == self.actor.actor_id,
            )
        )
        if mapping is None:
            raise self._not_found("열 매핑 revision")
        if mapping.dictionary_version != payload.dictionary_version:
            raise ApiError(409, "dictionary_version_mismatch", "지표 사전 버전이 다릅니다.")

        parsed = parse_wide_csv(version.content, filename=version.original_filename)
        evaluation = evaluate_qc(parsed, self._stored_columns(mapping))
        status = (
            "failed"
            if evaluation.errors
            else "passed_with_warnings"
            if evaluation.warnings
            else "passed"
        )
        qc_run = QcRun(
            dataset_version_id=version.id,
            mapping_revision_id=mapping.id,
            owner_id=self.actor.actor_id,
            dictionary_version=payload.dictionary_version,
            rule_version=payload.rule_version,
            status=status,
            errors=[finding.as_dict() for finding in evaluation.errors],
            warnings=[finding.as_dict() for finding in evaluation.warnings],
            infos=[finding.as_dict() for finding in evaluation.infos],
        )
        self.session.add(qc_run)
        self.session.flush()
        target = (
            DatasetVersionState.QC_FAILED if evaluation.errors else DatasetVersionState.QC_PASSED
        )
        version.state = transition_state(DatasetVersionState(version.state), target).value
        version.current_qc_run_id = qc_run.id
        self.session.commit()
        self.session.refresh(qc_run)
        return qc_run

    def approve_warning(
        self,
        version_id: UUID,
        qc_run_id: UUID,
        payload: WarningApprovalCreate,
    ) -> WarningApproval:
        version = self._version(version_id)
        if version.state == DatasetVersionState.FROZEN.value:
            raise ApiError(409, "dataset_version_frozen", "동결된 데이터 버전은 바꿀 수 없습니다.")
        if version.current_qc_run_id != qc_run_id:
            raise ApiError(409, "qc_run_not_current", "현재 QC run의 warning만 승인할 수 있습니다.")
        qc_run = self.session.scalar(
            select(QcRun).where(
                QcRun.id == qc_run_id,
                QcRun.dataset_version_id == version.id,
                QcRun.owner_id == self.actor.actor_id,
            )
        )
        if qc_run is None:
            raise self._not_found("QC run")
        warning_ids = {str(warning["id"]) for warning in qc_run.warnings}
        if payload.warning_id not in warning_ids:
            raise ApiError(422, "warning_not_found", "QC run에 해당 warning이 없습니다.")
        approval = WarningApproval(
            dataset_version_id=version.id,
            qc_run_id=qc_run.id,
            owner_id=self.actor.actor_id,
            warning_id=payload.warning_id,
            reason=payload.reason.strip(),
        )
        self.session.add(approval)
        try:
            self.session.commit()
        except IntegrityError as exc:
            self.session.rollback()
            raise ApiError(409, "warning_already_approved", "이미 승인된 warning입니다.") from exc
        self.session.refresh(approval)
        return approval

    def freeze(self, version_id: UUID, payload: FreezeCreate) -> DatasetFreeze:
        version = self._version(version_id)
        if version.state != DatasetVersionState.QC_PASSED.value:
            raise ApiError(
                409, "dataset_not_qc_passed", "QC error가 없는 데이터 버전만 동결합니다."
            )
        if payload.final_object_hash != version.sha256:
            raise ApiError(409, "object_hash_mismatch", "최종 object hash가 원본과 다릅니다.")
        if payload.mapping_revision_id != version.current_mapping_revision_id:
            raise ApiError(409, "mapping_revision_not_current", "현재 mapping revision이 아닙니다.")
        if payload.qc_run_id != version.current_qc_run_id:
            raise ApiError(409, "qc_run_not_current", "현재 QC run이 아닙니다.")
        if payload.dictionary_version != version.dictionary_version:
            raise ApiError(409, "dictionary_version_mismatch", "지표 사전 버전이 다릅니다.")

        qc_run = self.session.scalar(
            select(QcRun).where(
                QcRun.id == payload.qc_run_id,
                QcRun.dataset_version_id == version.id,
                QcRun.owner_id == self.actor.actor_id,
            )
        )
        if qc_run is None:
            raise self._not_found("QC run")
        if qc_run.errors:
            raise ApiError(409, "qc_errors_present", "QC error가 남아 있어 동결할 수 없습니다.")
        required_warning_ids = {str(warning["id"]) for warning in qc_run.warnings}
        approved_warning_ids = set(
            self.session.scalars(
                select(WarningApproval.warning_id).where(
                    WarningApproval.qc_run_id == qc_run.id,
                    WarningApproval.dataset_version_id == version.id,
                    WarningApproval.owner_id == self.actor.actor_id,
                )
            )
        )
        missing = sorted(required_warning_ids.difference(approved_warning_ids))
        if missing:
            raise ApiError(
                409,
                "warning_approvals_missing",
                f"승인되지 않은 QC warning이 {len(missing)}개 있습니다.",
            )

        frozen_at = utc_now()
        snapshot = DatasetFreeze(
            dataset_version_id=version.id,
            owner_id=self.actor.actor_id,
            final_object_hash=payload.final_object_hash,
            mapping_revision_id=payload.mapping_revision_id,
            dictionary_version=payload.dictionary_version,
            qc_run_id=payload.qc_run_id,
            frozen_at=frozen_at,
        )
        self.session.add(snapshot)
        version.state = transition_state(
            DatasetVersionState(version.state), DatasetVersionState.FROZEN
        ).value
        version.frozen_at = frozen_at
        self.session.commit()
        self.session.refresh(snapshot)
        return snapshot
