from io import BytesIO
from typing import Any, cast
from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient
from openpyxl import Workbook

from soil_health.domain.csv_contract import MAX_UPLOAD_BYTES
from soil_health.infrastructure.models import Project

CSV_BYTES = b"""row_id,sample_id,site_id,bulk_density_g_cm3,soil_ph_h2o
r1,s1,site-a,1.10,5.4
r2,s2,site-a,1.20,5.8
r3,s3,site-a,1.30,6.2
r4,s4,site-b,1.40,6.6
"""

MAPPING_COLUMNS = [
    {"source_column": "row_id", "role": "row_id"},
    {"source_column": "sample_id", "role": "sample_id"},
    {"source_column": "site_id", "role": "site_id"},
    {
        "source_column": "bulk_density_g_cm3",
        "role": "indicator",
        "indicator_id": "bulk_density_g_cm3",
        "unit": "g/cm3",
        "method_code": "synthetic_fixture_method",
    },
    {
        "source_column": "soil_ph_h2o",
        "role": "indicator",
        "indicator_id": "soil_ph_h2o",
        "unit": "1",
        "method_code": "synthetic_fixture_method",
    },
]

WORKSPACE_HEADERS = [
    "토지이용",
    "권역",
    "URE",
    "미생물체 질소",
    "치환성 칼슘",
    "총질소",
    "치환성 나트륨",
    "내수성입단율",
    "용적밀도",
    "β-Glu",
    "DHA",
    "EC",
    "pH",
    "유기물",
    "미생물체 탄소",
    "AP",
    "토양호흡",
    "치환성 마그네슘",
    "치환성 칼륨",
    "유효인산",
    "양이온교환용량",
    "경도",
    "수분보유력",
]


def workspace_xlsx_bytes(rows: int = 35) -> bytes:
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "업로드"
    sheet.append(WORKSPACE_HEADERS)
    for index in range(rows):
        sheet.append(
            [
                "밭",
                f"권역{index % 3}",
                *[round(10 + indicator + index * 0.13, 3) for indicator in range(21)],
            ]
        )
    stream = BytesIO()
    workbook.save(stream)
    return stream.getvalue()


def create_project_and_dataset(client: TestClient) -> tuple[dict[str, Any], dict[str, Any]]:
    project_response = client.post(
        "/api/v1/projects", json={"name": "Local synthetic project", "description": "test"}
    )
    assert project_response.status_code == 201
    project = project_response.json()
    dataset_response = client.post(
        f"/api/v1/projects/{project['id']}/datasets", json={"name": "Synthetic samples"}
    )
    assert dataset_response.status_code == 201
    return project, dataset_response.json()


def test_local_session_uses_fixed_actor_and_ready_database(local_client: TestClient) -> None:
    me = local_client.get("/api/v1/me")
    ready = local_client.get("/health/ready")

    assert me.status_code == 200
    assert me.json() == {
        "actor_id": "local-dev-actor",
        "authentication": "fixed_local_dev_actor",
        "mode": "local_dev",
    }
    assert ready.status_code == 200
    assert ready.json()["database"] == "ready"


def test_project_crud_and_extra_forbid(local_client: TestClient) -> None:
    assert local_client.post("/api/v1/projects", json={"name": "   "}).status_code == 422
    create = local_client.post("/api/v1/projects", json={"name": "Project A"})
    assert create.status_code == 201
    project_id = create.json()["id"]

    assert local_client.get("/api/v1/projects").json()["items"][0]["id"] == project_id
    assert local_client.get(f"/api/v1/projects/{project_id}").status_code == 200

    patch = local_client.patch(f"/api/v1/projects/{project_id}", json={"name": "Renamed project"})
    assert patch.status_code == 200
    assert patch.json()["name"] == "Renamed project"

    forbidden_extra = local_client.post(
        "/api/v1/projects", json={"name": "Bad", "owner_id": "attacker"}
    )
    assert forbidden_extra.status_code == 422

    assert local_client.delete(f"/api/v1/projects/{project_id}").status_code == 204
    assert local_client.get(f"/api/v1/projects/{project_id}").status_code == 404


def test_project_owner_scope_returns_not_found(local_client: TestClient) -> None:
    foreign_id = uuid4()
    app = cast(FastAPI, local_client.app)
    database = app.state.database
    with database.session() as session:
        session.add(Project(id=foreign_id, owner_id="different-owner", name="Foreign"))
        session.commit()

    response = local_client.get(f"/api/v1/projects/{foreign_id}")

    assert response.status_code == 404


def test_local_vertical_slice_import_mapping_qc_approval_freeze(
    local_client: TestClient,
) -> None:
    project, dataset = create_project_and_dataset(local_client)

    imported_response = local_client.post(
        f"/api/v1/datasets/{dataset['id']}/versions/import",
        files={"file": ("synthetic.csv", CSV_BYTES, "text/csv")},
        data={
            "data_classification": "synthetic_fixture",
            "approved_for_local_development": "true",
        },
    )
    assert imported_response.status_code == 201, imported_response.text
    imported = imported_response.json()
    assert imported["state"] == "verified"
    assert imported["size_bytes"] == len(CSV_BYTES)

    mapping_response = local_client.post(
        f"/api/v1/dataset-versions/{imported['id']}/column-mappings",
        json={
            "dictionary_version": "indicator-dictionary-v0.1",
            "columns": MAPPING_COLUMNS,
        },
    )
    assert mapping_response.status_code == 201, mapping_response.text
    mapping = mapping_response.json()
    assert mapping["revision"] == 1

    qc_response = local_client.post(
        f"/api/v1/dataset-versions/{imported['id']}/qc-runs",
        json={
            "mapping_revision_id": mapping["id"],
            "dictionary_version": "indicator-dictionary-v0.1",
            "rule_version": "qc-v0.1",
        },
    )
    assert qc_response.status_code == 201, qc_response.text
    qc_run = qc_response.json()
    assert qc_run["error_count"] == 0
    assert qc_run["warning_count"] >= 1

    for warning in qc_run["warnings"]:
        approval = local_client.post(
            f"/api/v1/dataset-versions/{imported['id']}/qc-runs/{qc_run['id']}/warning-approvals",
            json={"warning_id": warning["id"], "reason": "Synthetic fixture reviewed."},
        )
        assert approval.status_code == 201, approval.text

    freeze_response = local_client.post(
        f"/api/v1/dataset-versions/{imported['id']}/freeze",
        json={
            "final_object_hash": imported["sha256"],
            "mapping_revision_id": mapping["id"],
            "dictionary_version": "indicator-dictionary-v0.1",
            "qc_run_id": qc_run["id"],
        },
    )
    assert freeze_response.status_code == 201, freeze_response.text
    frozen = freeze_response.json()
    assert frozen["final_object_hash"] == imported["sha256"]

    version = local_client.get(f"/api/v1/dataset-versions/{imported['id']}")
    assert version.json()["state"] == "frozen"

    remap = local_client.post(
        f"/api/v1/dataset-versions/{imported['id']}/column-mappings",
        json={
            "dictionary_version": "indicator-dictionary-v0.1",
            "columns": MAPPING_COLUMNS,
        },
    )
    assert remap.status_code == 409

    post_freeze_approval = local_client.post(
        f"/api/v1/dataset-versions/{imported['id']}/qc-runs/{qc_run['id']}/warning-approvals",
        json={
            "warning_id": qc_run["warnings"][0]["id"],
            "reason": "A later approval must not mutate a frozen version.",
        },
    )
    assert post_freeze_approval.status_code == 409
    assert post_freeze_approval.json()["error"]["code"] == "dataset_version_frozen"

    project_delete = local_client.delete(f"/api/v1/projects/{project['id']}")
    assert project_delete.status_code == 409
    assert project_delete.json()["error"]["code"] == "project_contains_frozen_dataset"


def test_import_requires_explicit_local_data_approval(local_client: TestClient) -> None:
    _, dataset = create_project_and_dataset(local_client)

    response = local_client.post(
        f"/api/v1/datasets/{dataset['id']}/versions/import",
        files={"file": ("samples.csv", CSV_BYTES, "text/csv")},
        data={
            "data_classification": "approved_deidentified",
            "approved_for_local_development": "false",
        },
    )

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "local_data_approval_required"


def test_import_form_forbids_extra_fields(local_client: TestClient) -> None:
    _, dataset = create_project_and_dataset(local_client)

    response = local_client.post(
        f"/api/v1/datasets/{dataset['id']}/versions/import",
        files={"file": ("synthetic.csv", CSV_BYTES, "text/csv")},
        data={
            "data_classification": "synthetic_fixture",
            "approved_for_local_development": "true",
            "url": "https://example.invalid/not-allowed.csv",
        },
    )

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "request_validation_error"
    assert response.json()["error"]["field"] == "url"


def test_import_stream_enforces_five_megabyte_limit(local_client: TestClient) -> None:
    _, dataset = create_project_and_dataset(local_client)
    oversized = b"row_id,sample_id,value\n" + b"x" * MAX_UPLOAD_BYTES

    response = local_client.post(
        f"/api/v1/datasets/{dataset['id']}/versions/import",
        files={"file": ("too-large.csv", oversized, "text/csv")},
        data={
            "data_classification": "synthetic_fixture",
            "approved_for_local_development": "true",
        },
    )

    assert response.status_code == 413
    assert response.json()["error"]["code"] == "file_too_large"


def test_workspace_xlsx_preview_and_server_save(local_client: TestClient) -> None:
    content = workspace_xlsx_bytes()

    preview = local_client.post(
        "/api/v1/workspace/imports/preview",
        files={
            "file": (
                "연구자-토양자료.xlsx",
                content,
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    assert preview.status_code == 200, preview.text
    preview_payload = preview.json()
    assert preview_payload["parsed"]["land_use"] == "upland"
    assert preview_payload["parsed"]["complete_rows"] == 35
    assert preview_payload["parsed"]["indicator_keys"][0] == "urease_activity"
    assert preview_payload["source_sha256"]

    saved = local_client.post(
        "/api/v1/workspace/imports",
        files={
            "file": (
                "연구자-토양자료.xlsx",
                content,
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
        data={
            "data_classification": "approved_deidentified",
            "approved_for_local_development": "true",
            "dataset_name": "연구자 토양자료",
            "project_name": "연구자 토양자료 분석",
        },
    )
    assert saved.status_code == 201, saved.text
    saved_payload = saved.json()
    assert saved_payload["project"]["name"] == "연구자 토양자료 분석"
    assert saved_payload["dataset"]["name"] == "연구자 토양자료"
    assert saved_payload["version"]["original_filename"] == "연구자-토양자료.xlsx"
    assert saved_payload["version"]["size_bytes"] == len(content)
    assert saved_payload["parsed"]["complete_rows"] == 35


def test_workspace_upload_rejects_legacy_xls(local_client: TestClient) -> None:
    response = local_client.post(
        "/api/v1/workspace/imports/preview",
        files={"file": ("old.xls", b"not really excel", "application/vnd.ms-excel")},
    )

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "legacy_xls_unsupported"


def test_freeze_requires_all_warning_approvals(local_client: TestClient) -> None:
    _, dataset = create_project_and_dataset(local_client)
    imported = local_client.post(
        f"/api/v1/datasets/{dataset['id']}/versions/import",
        files={"file": ("synthetic.csv", CSV_BYTES, "text/csv")},
        data={
            "data_classification": "synthetic_fixture",
            "approved_for_local_development": "true",
        },
    ).json()
    mapping = local_client.post(
        f"/api/v1/dataset-versions/{imported['id']}/column-mappings",
        json={
            "dictionary_version": "indicator-dictionary-v0.1",
            "columns": MAPPING_COLUMNS,
        },
    ).json()
    qc_run = local_client.post(
        f"/api/v1/dataset-versions/{imported['id']}/qc-runs",
        json={
            "mapping_revision_id": mapping["id"],
            "dictionary_version": "indicator-dictionary-v0.1",
            "rule_version": "qc-v0.1",
        },
    ).json()

    response = local_client.post(
        f"/api/v1/dataset-versions/{imported['id']}/freeze",
        json={
            "final_object_hash": imported["sha256"],
            "mapping_revision_id": mapping["id"],
            "dictionary_version": "indicator-dictionary-v0.1",
            "qc_run_id": qc_run["id"],
        },
    )

    assert response.status_code == 409
    assert response.json()["error"]["code"] == "warning_approvals_missing"
