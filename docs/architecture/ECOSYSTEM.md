# AIVANTA Full Ecosystem Architecture

## Product direction

AIVANTA is a modular AI media and creator-services platform. The ecosystem is organized around one shared Core and independently deployable product modules:

- **Newsroom** — source discovery, editorial review, article generation and publication.
- **AI Studio** — reusable AI workflows for text, image, audio and short-form video.
- **Distribution** — channel-specific packaging, scheduling and publishing adapters.
- **Earn** — transparent contribution accounting and rewards. Rewards are liabilities only after a verified, funded event; no guaranteed income or token value is implied.
- **Analytics** — operational, editorial, audience and financial reporting.
- **Admin & Trust** — access control, moderation, audit history, policy and abuse prevention.

## Current repository baseline

The existing application is a static editorial site deployed on Netlify. It already contains Netlify Functions, Supabase schemas, RSS monitoring, Telegram moderation, a newsroom workflow and an early video pipeline. This architecture extends that baseline; it does not replace the current public site.

## Target architecture

```text
Public Web / Admin
       |
Netlify Functions (API boundary)
       |
AIVANTA Core
  |-- Identity & Workspace access
  |-- Agent registry and run orchestration
  |-- Content and asset metadata
  |-- Event / audit trail
  |-- Usage and reward ledger
       |
Supabase PostgreSQL (RLS) ---- Object Storage
       |
Adapters: Gemini / other LLMs / RSS / Telegram / social platforms
       |
GitHub Actions (scheduled and manual jobs)
```

### Architectural rules

1. Browser code may use only public/publishable credentials. Service-role keys and provider secrets stay in server-side environment variables.
2. Every privileged write is performed by a trusted Netlify Function or controlled job, never by an unauthenticated browser request.
3. Every agent run has a status, input/output metadata, provider/model identity, timestamps and failure information. Never store API secrets in run metadata.
4. Content generation and publication are separate states. AI output must pass validation and the configured editorial approval policy before public publication.
5. External publishing is adapter-based. A failed channel must not cause duplicate publication to channels that already succeeded; use idempotency keys and per-channel delivery records.
6. Rewards are recorded in an append-only ledger. Do not calculate user earnings from raw views alone; require anti-fraud checks, a funded revenue event and a published reward policy.
7. RLS is enabled on user/workspace data. Service-role-only operational tables intentionally have no browser policies.
8. Use UTC timestamps in storage and render in the user's locale.

## Core domain model

- `workspaces`: organization or project boundary.
- `workspace_members`: user membership and role.
- `ai_agents`: configured agent definitions and module ownership.
- `agent_runs`: execution history and outcome.
- `content_assets`: articles, scripts, images, videos and other generated assets.
- `revenue_events`: verified platform revenue events (trusted server writes).
- `reward_ledger`: append-only user reward credits/debits (trusted server writes).
- `audit_events`: security and administrative audit trail.

## Delivery phases

### Phase 1 — Core foundation (this branch)
- Additive database migration and access policies.
- Public health endpoint with no secret/config disclosure.
- Architecture and environment-variable documentation.
- Preserve existing editorial routes and functions.

### Phase 2 — Identity and workspace API
- Supabase Auth integration.
- Server-side workspace provisioning and membership management.
- Role-based admin routes and audit logging.

### Phase 3 — Agent orchestration
- Agent registry, queued runs, retry/backoff, idempotency and run logs.
- Provider adapters with quota/cost controls.
- Human approval gates for publication.

### Phase 4 — Unified newsroom and distribution
- Normalize article, script, media and channel delivery records.
- Per-platform publishing adapters and retry-safe delivery.
- Editorial calendar and campaign scheduling.

### Phase 5 — Earn and analytics
- Verified revenue ingestion, policy-based allocation, immutable ledger.
- Fraud/risk review, user statements and reconciliation.
- Operational and financial dashboards.

## Operational acceptance criteria

- Existing homepage, article pages and existing Netlify Functions remain unchanged.
- Migration can be applied more than once safely.
- Public health endpoint returns no environment values or credentials.
- RLS prevents cross-workspace reads.
- No reward can be created from client-side input.
- Publishing jobs are idempotent and leave an auditable result per destination.


## Agent orchestration and observability
The Agent Manager is the shared registry for both interactive and system-managed agents. System workflows keep their execution runtime in GitHub Actions where FFmpeg and long-running uploads are available; they write run summaries and content assets into the same Supabase workspace. This avoids forcing video rendering or long social-platform processing into short-lived Netlify Functions.

Current integrations:
- `automation/newsroom.mjs`: RSS discovery, Gemini article drafting and Supabase publication; records the `newsroom-scout-writer` agent and article assets.
- `automation/video-pipeline.mjs`: 15-second Gemini/TTS/FFmpeg video generation; records the `short-video-producer` agent and rendered video assets.
- `automation/social-publish.mjs`: social-platform distribution is supplied by PR #2 and must be merged/configured separately.

Manual Agent Manager prompts use the Netlify scheduled worker. Workflow-specific agents should continue using their dedicated GitHub Actions jobs for runtime-specific dependencies, credentials and timeouts.


Managed workflow pause semantics: the scheduled newsroom and video scripts read their managed agent status before processing. Setting a managed agent to `paused`, `draft` or `retired` skips the next run; queued video work is returned to the queue rather than marked failed. Reactivating the agent allows later scheduled runs to resume.
