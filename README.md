# RELAY AI

**From Instructions to Execution.**

RELAY AI is an AI-powered workflow orchestration platform in development. It aims to turn natural-language instructions into structured workflows that can be validated, reviewed by a human when needed, and executed with clear activity history.

> **Project status:** Early development. The local prototype supports deterministic example-based workflow planning, structural validation, and browser-local draft storage. AI planning, approvals, and real workflow execution are not connected.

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
| Backend | Python, FastAPI (planned) |
| Local persistence | Browser localStorage (prototype); SQLite (planned) |
| AI orchestration | Agent-based workflow planner (planned) |
| Cloud deployment | AWS Amplify (planned; not required for local development) |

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

## Repository structure

```text
src/
  app/
    globals.css
    layout.tsx
    page.tsx
    WorkflowBuilder.tsx
  lib/
    workflow-storage.ts
    workflows.ts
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

This repository is actively being built. Interfaces and sample dashboard metrics may change as the workflow engine and backend are implemented.

## License

No open-source license has been added yet. Unless a license is added, the repository remains subject to the default copyright rules; reuse is not automatically permitted.
