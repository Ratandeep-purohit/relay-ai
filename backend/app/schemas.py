"""HTTP contracts for the local RELAY AI API."""
from __future__ import annotations

from typing import Any
from pydantic import BaseModel, ConfigDict, Field


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class WorkflowWrite(StrictModel):
    workflow: dict[str, Any]
    expected_version: int | None = Field(default=None, ge=1)


class RunWrite(StrictModel):
    run: dict[str, Any]
    expected_updated_at: str | None = None


class WorkflowRecord(BaseModel):
    id: str
    name: str
    version: int
    created_at: str
    updated_at: str
    workflow: dict[str, Any]


class RunRecord(BaseModel):
    id: str
    workflow_id: str
    workflow_name: str
    status: str
    created_at: str
    updated_at: str
    run: dict[str, Any]
