# RELAY AI local backend

FastAPI + SQLite persistence for the existing Next.js prototype. This service is deliberately local-only: it stores workflow JSON and local dry-run execution records. It does not plan workflows, execute business actions, send notifications, connect integrations, authenticate users, or provide production authorization.

## Requirements

- Python 3.11+
- Node.js 22.12+ and npm 10+ for the existing frontend

## Start the API (Windows PowerShell)

```powershell
cd backend
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Linux/macOS:

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

The database is created automatically at `backend/data/relay_ai.sqlite3`. Override it with `RELAY_DATABASE_PATH`. The server binds to loopback by default; do not expose this unauthenticated prototype to a public network.

Check `http://127.0.0.1:8000/health` and interactive API docs at `http://127.0.0.1:8000/docs`.

## API v1

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/health` | API and SQLite health |
| GET | `/api/v1/workflows` | Paginated workflow list |
| POST | `/api/v1/workflows` | Create workflow |
| GET | `/api/v1/workflows/{id}` | Read workflow |
| PUT | `/api/v1/workflows/{id}` | Update with optional optimistic version |
| DELETE | `/api/v1/workflows/{id}` | Delete workflow and its run records |
| GET | `/api/v1/runs` | Paginated run history, optional status filter |
| GET | `/api/v1/workflows/{id}/runs` | Workflow run history |
| POST | `/api/v1/workflows/{id}/runs` | Persist a local dry-run record |
| PUT | `/api/v1/workflows/{id}/runs/{runId}` | Update run state with optional concurrency check |

Write bodies wrap the existing frontend object: `{"workflow": {...}, "expected_version": 1}` or `{"run": {...}, "expected_updated_at": "..."}`. Create operations return HTTP 409 for duplicate IDs. Workflow updates support optimistic concurrency through `expected_version`; run updates support `expected_updated_at`. Only records with `dryRun: true` can be stored as execution runs.

Allowed CORS origins default to `http://localhost:3000,http://127.0.0.1:3000`; override with comma-separated `RELAY_CORS_ORIGINS`.

## Tests

```powershell
python -m pytest -q
```

Tests use temporary SQLite databases. No production database or network service is required.

## Phase 7 integration boundary

The Workflow Builder and Monitoring screens use this local API for workflow and dry-run persistence. On first connection to an empty database, valid existing browser drafts and their run histories are imported. The original `relay-ai.workflow-drafts.v1` browser data is retained as a recovery copy and is never automatically cleared. If the API is unavailable, the UI displays the local recovery copy read-only and blocks saves until SQLite is reachable.

Authentication, multi-user tenancy, real integrations, background workers, public deployment, and production-grade audit controls remain out of scope. Do not expose this unauthenticated prototype to a public network.
