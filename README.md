# RELAY AI

**From Instructions to Execution.**

RELAY AI is an AI-powered workflow orchestration platform in development. It aims to turn natural-language instructions into structured workflows that can be validated, reviewed by a human when needed, and executed with clear activity history.

> **Project status:** Local prototype. It uses a deterministic, rule-based planning engine, local structural and policy validation, and browser-stored human review records. Its dry-run simulation is local-only: it does not connect to integrations or perform real business actions.

## The problem

Teams often receive work as unstructured messages and then manually interpret requests, create tasks, assign owners, chase updates, and track outcomes. This creates delays and makes it difficult to understand what happened and why.

## The vision

RELAY AI is being designed around a transparent workflow lifecycle:

1. **Understand** — extract the intent, relevant details, and constraints from a request.
2. **Plan** — turn the request into explicit, ordered workflow steps.
3. **Validate** — check required information, business rules, and permissions.
4. **Approve** — request human review before sensitive or consequential actions.
5. **Execute** — run approved actions through controlled tools.
6. **Monitor** — record outcomes, handle failures safely, and maintain an auditable history.

The goal is not just to automate actions, but to make automation understandable and controllable.

## Planned capabilities

- Natural-language workflow intake
- Structured workflow plans with validation
- Human-in-the-loop approval
- Task assignment and follow-up scheduling
- Execution history and audit trail
- Failure handling and safe retries
- Workflow templates and operational insights

These are product goals, not claims that the features are already available.

## Current technology

| Area | Current / planned technology |
|---|---|
| Web application | Next.js, React, TypeScript |
| Styling | Tailwind CSS |
| Icons and charts | Lucide React, Recharts |
| Backend | Python, FastAPI (local API foundation) |
| Local persistence | Browser localStorage (current UI); SQLite (backend API) |
| Planning | Local deterministic rules; future provider interface is isolated |
| Cloud deployment | Not part of this local prototype |

The initial development workflow is local-first. No AWS resources are needed to run the current frontend prototype.

## Run locally

### Requirements

- Node.js 22.12 or later
- npm 10 or later
- Git

### Setup

```bash
git clone https://github.com/Ratandeep-purohit/relay-ai.git
cd relay-ai
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

To create a production build locally:

```bash
npm run build
```

Run the local planner tests with:

```bash
npm test
```

## Local planning prototype

The Workflow Builder recognizes common requests to capture or extract information, create tasks, assign owners, request approvals, send notifications, schedule follow-ups, and update records. It uses transparent phrase and action rules, then records identified roles and entities, required inputs, explanations, assumptions, missing information, and clarification questions in the workflow draft. Steps include explicit dependencies and can be edited before saving.

Supported phrases are not a general language model. If the planner cannot map an instruction to a known operation, it creates an unresolved step and asks for clarification. It may identify a role only when the instruction or a local rule provides a reasonable basis. The planner never verifies integrations or executes planned operations. Drafts remain in browser localStorage under the existing v1 key.

## Phase 3: local validation and policy checks

Workflow drafts are checked by a deterministic validation engine in `src/lib/validation/`. It reports structural and dependency issues, missing action-specific inputs, unresolved ownership, unanswered blocking clarifications, configured threshold policy results, and approval requirements. The Workflow Builder revalidates the current draft when it changes and links findings to affected steps.

The default policy does not define company-specific thresholds. In the Builder, users can add workflow-scoped numeric threshold rules that compare a supported action's input field and either require a preceding approval step in the draft or block readiness. Rules can be edited, enabled, disabled, and removed. Enabled rules are evaluated immediately; custom rules are saved with the workflow in the existing localStorage v1 format. Older drafts without a policy list remain valid. Malformed policy entries are preserved and reported rather than overwritten.

Potentially sensitive record changes may receive an explicitly labelled safety recommendation. Role labels are descriptive and are not authenticated identities or verified permissions. Validation does not execute workflows. These checks are local structural and policy checks, not security, compliance, or business-policy enforcement.

## Phase 4: local human review

Users can explicitly request review after blocking validation errors are resolved. Each approval requirement becomes an individual review item; a reviewer enters a display name and records an approval or a rejection with a reason. Requests retain a canonical workflow snapshot and local audit history. Material changes to the workflow or configured policies mark previous requests stale while retaining their recorded decisions. Drafts predating this phase remain compatible, and duplicated drafts start without copied approval history.

Reviewer names are not authenticated identities, approval does not verify organizational permissions, and this browser-stored history is not tamper-proof. No notifications are sent and no workflow actions are executed. When no required approval applies, the Builder labels review as optional.

Run `npm test` for planner, validation, and approval tests.

## Phase 5: safe local workflow simulation

The Builder can create an explicitly confirmed dry-run preview and simulate a workflow one step at a time. The independent modules under `src/lib/execution/` recheck structural and policy validation, dependency integrity, unresolved blocking clarifications, supported action types, retry settings, and any current required approval before a run can be queued. Required review must match the canonical snapshot of the current workflow; optional-only review does not gate simulation.

Built-in adapters for the supported action types only produce deterministic illustrative outputs. They do not send notifications, create tasks, update records, schedule work, contact integrations, or call a network service. Run records include frozen inputs, dependency references, individual attempts, idempotency keys, simulated output or error, timestamps, and an event history. Failed steps block their dependents; retries are limited by the workflow's 0–3 retry setting and retryable local adapter errors. A user can cancel queued or active local simulation; this does not cancel any outside action because none is invoked.

Execution history is stored as an optional field alongside a workflow in the existing `relay-ai.workflow-drafts.v1` localStorage format. Older drafts load without that field, malformed run history is preserved as a partially invalid item, and duplicated workflows start with no inherited run history. Save or update the workflow draft to persist newly created runs. Browser-local approval and run history are editable by the local user and are not tamper-proof, authenticated, or suitable as a production audit record. This phase does not implement a production executor, backend, authentication/RBAC, or integrations.

### Phase 5.1: immutable run snapshots and recovery

New runs capture a versioned snapshot of the workflow name and identity, instruction, objective, settings, ordered actions, roles, inputs, expected outputs, dependencies and conditions, configured policies, clarification context, and the approval record context used for eligibility. A deterministic fingerprint detects snapshot corruption; it is a local integrity identifier, not a cryptographic signature. Run completion and retry behavior use frozen step data and the captured retry limit, so edits to the current draft do not rewrite a run. Older Phase 5 run records remain loadable without synthesized snapshots.

Retryable local failures can be explicitly retried by a user. Automatic retries use the workflow's captured 0–3 retry limit; manual retries have a separate maximum of three per step and require a confirmation prompt. Each attempt retains its own status, local output or error, timestamp, retry type, and unique idempotency key. A failed prerequisite keeps downstream work blocked; successful manual recovery requeues its skipped dependents for dependency-safe continuation. Non-retryable failures cannot be overridden. These remain local simulations only.

Run `npm test` for planner, validation, approval, and execution-engine tests.

### Phase 6: local execution monitoring

The Monitoring section reads valid, unique execution runs from the existing `relay-ai.workflow-drafts.v1` browser storage. It derives outcome and retry counts, daily or weekly trends, workflow performance, a filterable history, event timelines, and recovery eligibility from saved run records. Run state changes for an already-saved workflow are persisted as run history without writing unrelated unsaved workflow edits. Success rate is completed runs divided by all terminal runs; queued and running runs are excluded. Durations require valid nonnegative creation and completion timestamps. Invalid and duplicate run records are excluded from calculations, and legacy runs are shown without invented events or snapshots. No sample activity or external telemetry is generated.


### Phase 7: local FastAPI + SQLite persistence and frontend integration

The Workflow Builder now loads and saves workflow drafts through the local FastAPI service. Monitoring reads persisted execution runs from SQLite. Workflow updates use backend optimistic-version checks, and execution-run records are synchronized through the dedicated run endpoints.

On the first connection to an empty backend, valid existing browser drafts and their local dry-run histories are imported automatically. The original `relay-ai.workflow-drafts.v1` browser data is not cleared or removed; it remains a recovery copy. If the API is unavailable, the UI can show that untouched local copy in read-only mode and clearly reports that the backend must be reconnected before saving.

The API base defaults to `http://127.0.0.1:8000`; optionally configure `NEXT_PUBLIC_RELAY_API_URL`. Start the backend and frontend in separate terminals. See [backend setup and API documentation](backend/README.md).

Authentication, multi-user tenancy, real integrations, background workers, public deployment, and production-grade audit/security controls remain out of scope. This remains a local-only prototype; do not expose the unauthenticated API to a public network.

## Repository structure

```text
src/
  app/
    globals.css
    layout.tsx
    page.tsx
    WorkflowBuilder.tsx
  lib/
    dependencies.ts
    execution/
      adapters.ts
      engine.ts
      guards.ts
      types.ts
    planning/
      extraction.ts
      local-engine.ts
      normalize.ts
    workflow-storage.ts
    workflows.ts
tests/
  planning.test.cjs
```

## Product principles

- **Human control:** sensitive actions should require explicit approval.
- **Transparency:** show what the system plans to do and why.
- **Safety:** validate inputs and permissions before execution.
- **Reliability:** make failures visible and recover safely.
- **Honest status:** distinguish prototype data from real execution data.

## Security

- Never commit API keys, passwords, cloud credentials, or other secrets.
- Keep local environment files out of version control.
- Use synthetic data in demos until appropriate data protections are implemented.

## Development status

This repository is actively being built. Monitoring metrics come from valid saved local execution records; no sample execution history is generated.

## License

No open-source license has been added yet. Unless a license is added, the repository remains subject to the default copyright rules; reuse is not automatically permitted.
