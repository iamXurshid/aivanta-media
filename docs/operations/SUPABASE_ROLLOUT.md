# AIVANTA Supabase Rollout Runbook

This runbook prepares the existing AIVANTA Supabase project for the Core, Agent Manager, video pipeline and social-publication idempotency features.

**Administrator email confirmed by the project owner:** `xurshid@aivanta.com`.

> This confirmation identifies the intended Auth account email. It does not prove that the account already exists in the target Supabase project's Auth users. Verify that before running the owner bootstrap.

## 1. Preflight — do not skip

- Confirm the Supabase project URL and that this is the intended environment (staging or production).
- Confirm a Supabase Auth user exists with email `xurshid@aivanta.com`. Do not create an account or reset credentials as part of this SQL rollout.
- Confirm the existing public `articles` table is present and its `id` type is UUID; `video_pipeline_schema.sql` references `articles(id)`.
- Take a database backup / confirm point-in-time recovery is available.
- Keep the Supabase service-role key only in server-side Netlify/GitHub Actions secret storage. Never paste it into chat, commit it, or put it in browser code.
- Review the target project's existing tables and policies before applying additive SQL.

## 2. Apply SQL in this order

Run each file once in the Supabase SQL Editor (or through the project's controlled migration workflow), reviewing the output before continuing.

1. Existing base schema: `supabase_schema.sql` (only if the target project does not already have the AIVANTA `articles` table).
2. Video pipeline tables: `video_pipeline_schema.sql`.
3. Private social token cache: `video_platform_tokens.sql`.
4. Core foundation: `supabase/migrations/202612150001_aivanta_core.sql`.
5. Agent Manager: `supabase/migrations/202612150002_agent_manager.sql`.
6. Owner bootstrap: `supabase/bootstrap_owner.sql`.
7. Social publication idempotency: `supabase/migrations/202612150003_social_publish_idempotency.sql`.

The owner bootstrap must run only after step 5 and after verifying the Auth user. Its current email literal is `xurshid@aivanta.com`, as confirmed by the project owner. It creates the `admin_users` row, the initial `aivanta` workspace and the owner's workspace membership.

The social idempotency migration depends on the video publication pipeline schema, so do not run step 7 before step 2.

## 3. Post-migration verification

Verify in the Supabase SQL Editor / Table Editor:

- Tables exist: `workspaces`, `workspace_members`, `ai_agents`, `agent_runs`, `content_assets`, `revenue_events`, `reward_ledger`, `audit_events`, `video_jobs`, `video_publications`, `video_platform_tokens`, `social_publish_claims`, and `admin_users`.
- Workspace `aivanta` exists and `xurshid@aivanta.com` has role `owner` in `workspace_members`.
- RLS is enabled on workspace, agent, reward, video and social-claim tables. Do not add public policies to private operational/token tables.
- Function `aivanta_claim_agent_run()` is executable by `service_role`, not browser roles.
- Function `aivanta_claim_social_publication(text,text)` is executable by `service_role`, not browser roles.
- No service-role key or OAuth token is exposed in frontend assets or logs.

## 4. Server-side configuration

Configure secrets only in the relevant Netlify site environment or GitHub Actions environment:

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `GEMINI_API_KEY`
- `GOOGLE_TTS_API_KEY` (video generation)
- Platform OAuth credentials only for the channels being enabled.

For the public article-read endpoint, use the anon/publishable key, never the service-role key. Follow `docs/operations/ENVIRONMENT.md` for the full variable list and platform-specific setup.

## 5. Controlled activation

1. Deploy the application/workflows only after SQL verification.
2. Check `/.netlify/functions/health` on the intended deployed site.
3. Verify Agent Manager can read the AIVANTA workspace and list managed agents.
4. Manually dispatch one video-generation workflow with a test article.
5. Confirm its `video_jobs` row and Storage object before enabling social publishing.
6. Enable one social platform at a time, first with a controlled test account/post.
7. Verify the corresponding `video_publications` and `social_publish_claims` rows. A successful GitHub Actions run alone is not proof that a post was published.

A social claim in `review_required` is intentionally blocked from automatic republishing. Reconcile the platform's actual post state before any manual recovery; do not delete a claim merely to force a retry.

## 6. Current rollout boundary

This document is a rollout plan, not evidence of a completed rollout. No Supabase SQL has been executed by this runbook, no target project has been inspected, and no production deployment or social post is confirmed by creating this document.
