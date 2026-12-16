from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import create_app


def workflow_payload(workflow_id: str = "workflow-1") -> dict:
    return {
        "id": workflow_id,
        "name": "Support workflow",
        "instruction": "Review a support request",
        "status": "draft",
        "steps": [{"id": "step-1", "name": "Review request", "actionType": "extract_data"}],
        "settings": {"priority": "normal", "approvalRequired": False, "retryLimit": 0},
        "createdAt": "2026-12-16T10:00:00.000Z",
        "updatedAt": "2026-12-16T10:00:00.000Z",
    }


def run_payload(workflow_id: str = "workflow-1", run_id: str = "run-1") -> dict:
    return {
        "id": run_id,
        "workflowId": workflow_id,
        "workflowName": "Support workflow",
        "status": "queued",
        "dryRun": True,
        "createdAt": "2026-12-16T10:01:00.000Z",
        "updatedAt": "2026-12-16T10:01:00.000Z",
        "steps": [{"stepId": "step-1", "status": "queued"}],
        "events": [],
    }


def test_workflow_crud_and_optimistic_versioning(tmp_path):
    app = create_app(tmp_path / "test.sqlite3")
    with TestClient(app) as client:
        created = client.post("/api/v1/workflows", json={"workflow": workflow_payload()})
        assert created.status_code == 201
        assert created.json()["version"] == 1

        fetched = client.get("/api/v1/workflows/workflow-1")
        assert fetched.status_code == 200
        assert fetched.json()["workflow"]["name"] == "Support workflow"

        updated_payload = workflow_payload()
        updated_payload["name"] = "Updated support workflow"
        updated = client.put("/api/v1/workflows/workflow-1", json={"workflow": updated_payload, "expected_version": 1})
        assert updated.status_code == 200
        assert updated.json()["version"] == 2

        conflict = client.put("/api/v1/workflows/workflow-1", json={"workflow": updated_payload, "expected_version": 1})
        assert conflict.status_code == 409
        assert client.get("/api/v1/workflows").json()[0]["version"] == 2

        deleted = client.delete("/api/v1/workflows/workflow-1")
        assert deleted.status_code == 204
        assert deleted.content == b""
        assert client.get("/api/v1/workflows/workflow-1").status_code == 404


def test_run_persistence_rejects_non_dry_run_and_cascades(tmp_path):
    app = create_app(tmp_path / "test.sqlite3")
    with TestClient(app) as client:
        assert client.post("/api/v1/workflows", json={"workflow": workflow_payload()}).status_code == 201
        run = run_payload()
        created = client.post("/api/v1/workflows/workflow-1/runs", json={"run": run})
        assert created.status_code == 201
        assert client.get("/api/v1/runs").json()[0]["run"]["id"] == "run-1"

        unsafe = run_payload(run_id="run-2")
        unsafe["dryRun"] = False
        assert client.post("/api/v1/workflows/workflow-1/runs", json={"run": unsafe}).status_code == 422

        assert client.delete("/api/v1/workflows/workflow-1").status_code == 204
        assert client.get("/api/v1/runs").json() == []


def test_rejects_duplicate_step_ids(tmp_path):
    app = create_app(tmp_path / "test.sqlite3")
    with TestClient(app) as client:
        invalid = workflow_payload()
        invalid["steps"].append(dict(invalid["steps"][0]))
        response = client.post("/api/v1/workflows", json={"workflow": invalid})
        assert response.status_code == 422


def test_run_updates_use_optimistic_timestamp_and_keep_creation_time_immutable(tmp_path):
    app = create_app(tmp_path / "test.sqlite3")
    with TestClient(app) as client:
        assert client.post("/api/v1/workflows", json={"workflow": workflow_payload()}).status_code == 201
        run = run_payload()
        assert client.post("/api/v1/workflows/workflow-1/runs", json={"run": run}).status_code == 201

        updated_run = {**run, "status": "completed", "updatedAt": "2026-12-16T10:02:00.000Z"}
        updated = client.put(
            "/api/v1/workflows/workflow-1/runs/run-1",
            json={"run": updated_run, "expected_updated_at": run["updatedAt"]},
        )
        assert updated.status_code == 200
        assert updated.json()["status"] == "completed"

        stale = client.put(
            "/api/v1/workflows/workflow-1/runs/run-1",
            json={"run": updated_run, "expected_updated_at": run["updatedAt"]},
        )
        assert stale.status_code == 409

        invalid_created_at = {**updated_run, "createdAt": "2026-12-16T10:03:00.000Z"}
        immutable = client.put(
            "/api/v1/workflows/workflow-1/runs/run-1",
            json={"run": invalid_created_at},
        )
        assert immutable.status_code == 422


def test_workflow_creation_timestamp_is_immutable(tmp_path):
    app = create_app(tmp_path / "test.sqlite3")
    with TestClient(app) as client:
        original = workflow_payload()
        assert client.post("/api/v1/workflows", json={"workflow": original}).status_code == 201
        changed = {**original, "createdAt": "2026-12-16T11:00:00.000Z"}
        response = client.put(
            "/api/v1/workflows/workflow-1",
            json={"workflow": changed, "expected_version": 1},
        )
        assert response.status_code == 422
        assert client.get("/api/v1/workflows/workflow-1").json()["workflow"]["createdAt"] == original["createdAt"]
