# AI Agents review — 21 December 2026

Read-only review of production agent data (SELECT queries only). No agent run was started,
restarted or deleted. No Gemini call was made. No database, RLS or grant change was made.

## 1. Nine failed runs: "Unsupported social platform"

All 9 runs belong to the system agent social-distributor (provider platform-api),
created by automation/social-publish.mjs between 16 Dec 22:24 and 18 Dec 21:22 (Tashkent).
Each error is DISTRIBUTION_FAILED / Supabase 400 ... "Unsupported social platform".

Cause (confirmed from code and the live function definition):

- automation/social-publish.mjs adds Telegram to the per-job platform list when
  TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are configured.
- Before publishing, every platform is claimed through rpc/aivanta_claim_social_publication.
- In production that function rejects any platform outside
  youtube, instagram, tiktok, facebook, linkedin, threads, x. The
  social_publish_claims_platform_check constraint has the same list. telegram is missing
  from both, although video_publications allows telegram.
- The rejection is not PGRST202, so the insert fallback is not used. The exception leaves the
  platform loop, and the whole distribution run is recorded as failed.
- The oldest waiting job 92885a47 is partial_failed (YouTube already published on
  16 Dec 22:25 Tashkent). It is picked first on every run (order=rendered_at.asc), so each run
  failed at the Telegram claim. 24 jobs with status rendered are waiting behind it.
- The first failed run shows posts_published 1 (the YouTube upload); the other eight show 0.
  No Telegram row exists in video_publications.

This is a code bug: the publisher sends a platform that the claim registry does not accept.

Code fix on this branch (automation/social-publish.mjs):

- Platforms outside the claim registry (Telegram) are claimed atomically on the unique
  (job_id, platform) row of video_publications: insert as publishing; a concurrent runner
  hits the unique constraint and skips. A previously failed row is re-claimed with a
  conditional update, and rows that are published/publishing or have 5 attempts are skipped.
- The success path no longer PATCHes social_publish_claims for those platforms.

Not changed: the database. Adding telegram to the claim function and constraint would be a
migration and needs separate approval; it is not required for this code fix.

Not verified: the fix has not run in GitHub Actions or against production. Real Telegram
delivery after the fix is untested. Telegram credentials in GitHub Actions were not inspected.

## 2. Workspace members and admin_users

- netlify/functions/agent-manager.js calls authorize(), which requires a row in
  admin_users. agents.js also signs out any user without an admin_users row.
- So a signed-in workspace member who is not an admin is blocked by the admin check, before any
  workspace membership check. agent-manager never checks workspace_members.
- Production today: 2 auth users, 2 admin_users rows, and both workspaces (aivanta and one
  agency workspace) have one owner who is an admin. No ordinary non-admin member exists now, so
  nobody is blocked in practice today.
- Admin functions must stay admin-only. A safe workspace-scoped Agent Manager needs:
  token authentication, a workspace_members check for the requested workspace_id, role
  checks for writes (owner/admin), filtering every agent/run query by that workspace, checking
  the agent's workspace on update/enqueue, a separate non-admin UI, and tests with two users.
  That is a multi-file change, so it is documented here and not built.

## 3. Active agents using gemini-3.8-flash

Three active agents store gemini-3.8-flash: short-video-producer, x-news-publisher,
newsroom-scout-writer.

- Public Google Cloud model documentation lists model ID gemini-3.8-flash with the
  GenerateContent API and system instructions supported. The ID itself is valid.
- These are managed workflow agents (config.managed_workflow = true). Their runs are written
  directly by the scheduled automation with status running, and the automation calls Gemini
  itself (automation/newsroom.mjs, video-pipeline.mjs, x-news-publisher.mjs).
- netlify/functions/agent-worker.js only claims queued runs, so it does not execute these
  managed runs.
- UI bug found and fixed: the model list in agents.html only had Gemini 2.5 Flash, 2.5 Pro and
  2.0 Flash. Editing one of these agents set the select to no value, and saving would send an
  empty model. agents.js now keeps the stored model as an option, and gemini-3.8-flash was
  added to the list.
- Account access and quota for this model were not checked (no paid Gemini call).

## 4. Stuck run since 18 December

- Run 6d80ea92-b809-4935-8521-a6f067fef345 of newsroom-scout-writer was created
  18 Dec 21:19 Tashkent with status running, attempts 0, started_at null, no worker id,
  empty output and no finish time. It is still running.
- No newsroom agent run and no new article exist after that time (last article
  18 Dec 13:26 Tashkent).
- automation/newsroom.mjs has failure exits (process.exit(1) on DB read failure,
  non-transient Gemini error, all models failing, invalid JSON) that do not call
  finishAgentRun. A process kill or workflow timeout would also leave the row running.
  The exact cause cannot be confirmed without the workflow logs, which are not in this repo.
- Left untouched. Marking it failed, or adding finish tracking to those exit paths, needs a
  decision/approval.
