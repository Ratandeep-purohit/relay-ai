"""RELAY AI local-first API. It persists plans and dry-run records; it never executes external actions."""
from __future__ import annotations

import os
import sqlite3
from contextlib import asynccontextmanager, contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from fastapi import FastAPI, HTTPException, Query, Response
from fastapi.middleware.cors import CORSMiddleware

from .database import connect, decode_json, encode_json, initialize_database
from .schemas import RunWrite, WorkflowRecord, WorkflowWrite, RunRecord

RUN_STATUSES = {"queued", "running", "completed", "partially_completed", "failed", "cancelled", "blocked"}


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def validate_workflow(workflow: dict[str, Any]) -> None:
    required = ("id", "name", "instruction", "steps", "settings")
    missing = [key for key in required if key not in workflow]
    if missing:
        raise HTTPException(422, detail=f"Workflow is missing required fields: {', '.join(missing)}.")
    if not all(isinstance(workflow[key], str) and workflow[key].strip() for key in ("id", "name", "instruction")):
        raise HTTPException(422, detail="Workflow id, name, and instruction must be non-empty strings.")
    if not isinstance(workflow["steps"], list) or not workflow["steps"]:
        raise HTTPException(422, detail="Workflow must contain at least one step.")
    if not isinstance(workflow["settings"], dict):
        raise HTTPException(422, detail="Workflow settings must be an object.")
    step_ids: set[str] = set()
    for index, step in enumerate(workflow["steps"], start=1):
        if not isinstance(step, dict) or not isinstance(step.get("id"), str) or not step["id"].strip():
            raise HTTPException(422, detail=f"Step {index} must have a non-empty string id.")
        if step["id"] in step_ids:
            raise HTTPException(422, detail=f"Duplicate step id: {step['id']}.")
        step_ids.add(step["id"])
        if not isinstance(step.get("actionType"), str) or not isinstance(step.get("name"), str):
            raise HTTPException(422, detail=f"Step {index} must include name and actionType strings.")


def validate_run(run: dict[str, Any], workflow_id: str) -> None:
    for key in ("id", "workflowId", "status", "createdAt", "updatedAt"):
        if not isinstance(run.get(key), str) or not run[key].strip():
            raise HTTPException(422, detail=f"Execution run must include a non-empty {key} string.")
    if run["workflowId"] != workflow_id:
        raise HTTPException(422, detail="Run workflowId does not match the requested workflow.")
    if run.get("status") not in RUN_STATUSES:
        raise HTTPException(422, detail="Execution run has an unsupported status.")
    if run.get("dryRun") is not True:
        raise HTTPException(422, detail="Only explicitly labelled local dry-run records can be persisted by this backend.")
    if not isinstance(run.get("steps"), list) or not isinstance(run.get("events", []), list):
        raise HTTPException(422, detail="Execution run steps and events must be arrays.")
    step_ids = [step.get("stepId") for step in run["steps"] if isinstance(step, dict)]
    if len(step_ids) != len(run["steps"]) or any(not isinstance(item, str) or not item for item in step_ids):
        raise HTTPException(422, detail="Every run step must contain a stepId.")
    if len(step_ids) != len(set(step_ids)):
        raise HTTPException(422, detail="Execution run contains duplicate step IDs.")


def create_app(database_file: str | Path | None = None) -> FastAPI:
    db_path = Path(database_file).expanduser().resolve() if database_file else None

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        initialize_database(db_path)
        yield

    application = FastAPI(
        title="RELAY AI API",
        version="0.1.0",
        description="Local-first persistence API. It does not connect to external systems or perform business actions.",
        lifespan=lifespan,
    )
    origins = [item.strip() for item in os.getenv("RELAY_CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000").split(",") if item.strip()]
    application.add_middleware(CORSMiddleware, allow_origins=origins, allow_credentials=False, allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"], allow_headers=["Content-Type", "If-Match"])

    @contextmanager
    def db() -> Iterator[sqlite3.Connection]:
        connection = connect(db_path)
        try:
            yield connection
            connection.commit()
        except Exception:
            connection.rollback()
            raise
        finally:
            connection.close()

    @application.get("/health")
    def health() -> dict[str, str]:
        try:
            with db() as connection:
                connection.execute("SELECT 1").fetchone()
            return {"status": "ok", "storage": "sqlite", "mode": "local-only"}
        except sqlite3.Error as error:
            raise HTTPException(503, detail="SQLite storage is unavailable.") from error

    @application.get("/api/v1/workflows", response_model=list[WorkflowRecord])
    def list_workflows(limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0)) -> list[dict[str, Any]]:
        with db() as connection:
            rows = connection.execute("SELECT * FROM workflows ORDER BY updated_at DESC LIMIT ? OFFSET ?", (limit, offset)).fetchall()
        return [{"id": row["id"], "name": row["name"], "version": row["version"], "created_at": row["created_at"], "updated_at": row["updated_at"], "workflow": decode_json(row["payload_json"])} for row in rows]

    @application.post("/api/v1/workflows", response_model=WorkflowRecord, status_code=201)
    def create_workflow(body: WorkflowWrite) -> dict[str, Any]:
        workflow = body.workflow
        validate_workflow(workflow)
        timestamp = now_iso()
        try:
            with db() as connection:
                connection.execute("INSERT INTO workflows(id,name,payload_json,version,created_at,updated_at) VALUES(?,?,?,?,?,?)", (workflow["id"], workflow["name"], encode_json(workflow), 1, workflow.get("createdAt", timestamp), timestamp))
        except sqlite3.IntegrityError as error:
            raise HTTPException(409, detail="A workflow with this ID already exists.") from error
        return {"id": workflow["id"], "name": workflow["name"], "version": 1, "created_at": workflow.get("createdAt", timestamp), "updated_at": timestamp, "workflow": workflow}

    @application.get("/api/v1/workflows/{workflow_id}", response_model=WorkflowRecord)
    def get_workflow(workflow_id: str) -> dict[str, Any]:
        with db() as connection:
            row = connection.execute("SELECT * FROM workflows WHERE id=?", (workflow_id,)).fetchone()
        if row is None:
            raise HTTPException(404, detail="Workflow not found.")
        return {"id": row["id"], "name": row["name"], "version": row["version"], "created_at": row["created_at"], "updated_at": row["updated_at"], "workflow": decode_json(row["payload_json"])}

    @application.put("/api/v1/workflows/{workflow_id}", response_model=WorkflowRecord)
    def update_workflow(workflow_id: str, body: WorkflowWrite) -> dict[str, Any]:
        workflow = body.workflow
        validate_workflow(workflow)
        if workflow["id"] != workflow_id:
            raise HTTPException(422, detail="Workflow ID in the payload must match the URL.")
        timestamp = now_iso()
        with db() as connection:
            row = connection.execute("SELECT * FROM workflows WHERE id=?", (workflow_id,)).fetchone()
            if row is None:
                raise HTTPException(404, detail="Workflow not found.")
            if body.expected_version is not None and body.expected_version != row["version"]:
                raise HTTPException(409, detail="Workflow version changed. Reload before saving to avoid overwriting newer edits.")
            stored_workflow = decode_json(row["payload_json"])
            if workflow.get("createdAt") != stored_workflow.get("createdAt"):
                raise HTTPException(422, detail="Workflow creation time is immutable.")
            version = row["version"] + 1
            connection.execute("UPDATE workflows SET name=?,payload_json=?,version=?,updated_at=? WHERE id=?", (workflow["name"], encode_json(workflow), version, timestamp, workflow_id))
        return {"id": workflow_id, "name": workflow["name"], "version": version, "created_at": row["created_at"], "updated_at": timestamp, "workflow": workflow}

    @application.delete("/api/v1/workflows/{workflow_id}", status_code=204, response_class=Response)
    def delete_workflow(workflow_id: str) -> Response:
        with db() as connection:
            cursor = connection.execute("DELETE FROM workflows WHERE id=?", (workflow_id,))
            if cursor.rowcount == 0:
                raise HTTPException(404, detail="Workflow not found.")
        return Response(status_code=204)

    @application.get("/api/v1/workflows/{workflow_id}/runs", response_model=list[RunRecord])
    def list_workflow_runs(workflow_id: str, limit: int = Query(100, ge=1, le=500), offset: int = Query(0, ge=0)) -> list[dict[str, Any]]:
        with db() as connection:
            exists = connection.execute("SELECT 1 FROM workflows WHERE id=?", (workflow_id,)).fetchone()
            if exists is None:
                raise HTTPException(404, detail="Workflow not found.")
            rows = connection.execute("SELECT * FROM execution_runs WHERE workflow_id=? ORDER BY created_at DESC LIMIT ? OFFSET ?", (workflow_id, limit, offset)).fetchall()
        return [{"id": row["id"], "workflow_id": row["workflow_id"], "workflow_name": row["workflow_name"], "status": row["status"], "created_at": row["created_at"], "updated_at": row["updated_at"], "run": decode_json(row["payload_json"])} for row in rows]

    @application.post("/api/v1/workflows/{workflow_id}/runs", response_model=RunRecord, status_code=201)
    def create_run(workflow_id: str, body: RunWrite) -> dict[str, Any]:
        run = body.run
        validate_run(run, workflow_id)
        timestamp = now_iso()
        with db() as connection:
            workflow = connection.execute("SELECT name FROM workflows WHERE id=?", (workflow_id,)).fetchone()
            if workflow is None:
                raise HTTPException(404, detail="Workflow not found.")
            try:
                connection.execute("INSERT INTO execution_runs(id,workflow_id,workflow_name,status,payload_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?)", (run["id"], workflow_id, run.get("workflowName", workflow["name"]), run["status"], encode_json(run), run["createdAt"], run["updatedAt"]))
            except sqlite3.IntegrityError as error:
                raise HTTPException(409, detail="An execution run with this ID already exists.") from error
        return {"id": run["id"], "workflow_id": workflow_id, "workflow_name": run.get("workflowName", workflow["name"]), "status": run["status"], "created_at": run["createdAt"], "updated_at": run["updatedAt"], "run": run}

    @application.put("/api/v1/workflows/{workflow_id}/runs/{run_id}", response_model=RunRecord)
    def update_run(workflow_id: str, run_id: str, body: RunWrite) -> dict[str, Any]:
        run = body.run
        validate_run(run, workflow_id)
        if run["id"] != run_id:
            raise HTTPException(422, detail="Run ID in the payload must match the URL.")
        with db() as connection:
            row = connection.execute("SELECT * FROM execution_runs WHERE id=? AND workflow_id=?", (run_id, workflow_id)).fetchone()
            if row is None:
                raise HTTPException(404, detail="Execution run not found.")
            if body.expected_updated_at is not None and body.expected_updated_at != row["updated_at"]:
                raise HTTPException(409, detail="Execution run changed since it was loaded. Refresh before retrying the update.")
            if run["createdAt"] != row["created_at"]:
                raise HTTPException(422, detail="Execution run creation time is immutable.")
            timestamp = run["updatedAt"]
            connection.execute("UPDATE execution_runs SET status=?,payload_json=?,updated_at=? WHERE id=? AND workflow_id=?", (run["status"], encode_json(run), timestamp, run_id, workflow_id))
            workflow_name = row["workflow_name"]
        return {"id": run_id, "workflow_id": workflow_id, "workflow_name": workflow_name, "status": run["status"], "created_at": row["created_at"], "updated_at": timestamp, "run": run}

    @application.get("/api/v1/runs", response_model=list[RunRecord])
    def list_runs(limit: int = Query(100, ge=1, le=500), offset: int = Query(0, ge=0), status: str | None = None) -> list[dict[str, Any]]:
        if status is not None and status not in RUN_STATUSES:
            raise HTTPException(422, detail="Unsupported run status filter.")
        query = "SELECT * FROM execution_runs"
        parameters: list[Any] = []
        if status:
            query += " WHERE status=?"
            parameters.append(status)
        query += " ORDER BY created_at DESC LIMIT ? OFFSET ?"
        parameters.extend((limit, offset))
        with db() as connection:
            rows = connection.execute(query, parameters).fetchall()
        return [{"id": row["id"], "workflow_id": row["workflow_id"], "workflow_name": row["workflow_name"], "status": row["status"], "created_at": row["created_at"], "updated_at": row["updated_at"], "run": decode_json(row["payload_json"])} for row in rows]

    return application


app = create_app()
