# Workspace isolation, cross-user access and security review

Read-only review, 2026-12-21 about 15:45-16:00 Tashkent. Code reviewed: main 407c203.
Database reviewed: production Supabase jmeiqyktdzbrcbbrbdtl, SELECT queries and the security advisor only.
Nothing was applied, no rows were written, no live endpoint was called.

## 1. Workspace isolation and cross-user access

Data shape today: 2 workspaces, 2 workspace_members rows, 2 distinct users, 1 workspace client.
No workspace is shared by two users, and no user belongs to more than one workspace.
A live cross-user test is therefore not possible without creating test users, which this work does not do.
The findings below come from policies, grants and code.

### Database (browser access with the anon or authenticated role)
- Every table in public has RLS enabled. No views or materialized views exist in public.
- anon, authenticated and service roles: anon and authenticated do not have BYPASSRLS. service_role does.
- Workspace tables (workspaces, workspace_members, workspace_clients) have SELECT-only policies:
  - workspaces: members can read their workspaces (aivanta_is_workspace_member(id)), authenticated.
  - workspace_members: users can read their memberships (user_id = auth.uid()), authenticated.
  - workspace_clients: workspace members read clients (aivanta_is_workspace_member(workspace_id)), authenticated.
  - No INSERT/UPDATE/DELETE policy exists, so browser writes are denied by RLS.
  - workspaces and workspace_members grant only SELECT to anon and authenticated (migration 202612200004, recorded live as 20261220153400).
- Client-scoped tables (brand_assets, brand_identity_versions, creative_generation_jobs, marketing_campaigns, marketing_posts,
  marketing_publications, marketing_publication_attempts, marketing_strategies, social_accounts, video_generation_batches)
  have one SELECT policy each, authenticated, using aivanta_is_client_member(client_id). No browser write policies.
- Workspace-scoped tables agent_runs, ai_agents, content_assets use aivanta_is_workspace_member(workspace_id), SELECT, authenticated.
- reward_ledger: SELECT where user_id = auth.uid() AND aivanta_is_workspace_member(workspace_id).
- social_accounts: authenticated has column SELECT on non-secret columns only. access_token_ciphertext and
  refresh_token_ciphertext are granted only to postgres and service_role.
- social_posts SELECT: published public posts, own posts, or published followers-only posts of followed authors.
- Messaging tables: SELECT only for conversation participants (aivanta_is_conversation_member).
- Per-user tables aivanta_user_preferences and social_creator_preferences: ALL for authenticated where user_id = auth.uid().
- Storage: aivanta-creative-assets is private and has no storage.objects policy, so browsers cannot read it directly;
  it currently holds 0 objects. aivanta-social is public by design (social media). aivanta-videos is public and holds
  25 objects, all under articles/ (news videos), so it is public by design.

### Server functions (service role, which bypasses RLS)
The service role bypasses RLS, so isolation depends on each function checking membership.
- Shared helpers in netlify/functions/_shared/aivanta.js: authenticate() validates the bearer token with /auth/v1/user;
  authorize() additionally requires a row in admin_users.
- Admin-only (authorize): agent-manager, media-admin, social-review, videos, youtube-analytics, youtube-oauth-*,
  youtube-private-test-list/publish/start/status/upload.
- Client-scoped functions check workspace_members for the client's workspace and, for writes, the role
  (owner/admin/editor): brand-os, brand-strategy, creative-studio, instagram-insights, marketing-analytics,
  marketing-campaigns, marketing-content, marketing-copilot, marketing-publisher, meta-oauth-start,
  newsroom-integration, social-account-manager, social-ai-crud, social-media-manager,
  social-oauth-start, social-oauth-status.
- Resource ids (post, draft, account, asset, publication, job, batch, plan) are loaded and then checked against
  the caller's client membership, or queried with client_id = the authorized client. Examples checked in code:
  marketing-publisher update/delete/submit draft, retry, approve/reject/cancel/schedule; social-account-manager
  update/refresh/verify/delete account; creative-studio asset approval, scene refresh, render retry, batch pause/resume.
- social-account-manager GET requires workspace membership for the requested workspace_id.
- social-earnings reads reward_ledger filtered by the authenticated user id.
- social-messages checks conversation participation before sending (isMember).
- marketing-readiness reads the caller's own workspace_members rows.

Result: no clear cross-user access bug was found in code or policies. No code fix was prepared.
Not verified: runtime behavior with two real users in a browser or through the API.

Minor notes, not bugs:
- creative-studio.js and brand-os.js sign preview URLs for any storage_path stored on the client's own brand_assets rows,
  without the client-prefix check (safeStoragePath) that social-media-manager.js applies. Only server code writes
  storage_path, and it writes "<client_id>/...", so this is defense in depth only.
- Some later PATCH/DELETE statements filter by id only after the row was checked (for example creative-studio dbPatch).
  They run with the service role right after the ownership check, so no cross-client path was found.

## 2. SECURITY DEFINER functions executable by anon (8)

| function | returns | anon can execute | used by | assessment |
|---|---|---|---|---|
| aivanta_client_workspace(uuid) | uuid | yes | only aivanta_is_client_member (SECURITY DEFINER) | Maps any client id to its workspace id. No policy or app code calls it directly. Migration 202612180002 grants it to service_role only; live anon/authenticated EXECUTE comes from default privileges. Revoke anon and authenticated. |
| aivanta_is_client_member(uuid) | boolean | yes | 10 SELECT policies, all TO authenticated | Returns false for anon (auth.uid() is null). Keep authenticated: policies need EXECUTE. Revoke anon. |
| aivanta_is_workspace_member(uuid) | boolean | yes | 6 SELECT policies, all TO authenticated; aivanta_is_client_member | Same as above. Revoke anon, keep authenticated. |
| aivanta_social_comment_count() | trigger | yes (and PUBLIC) | 2 triggers | Trigger function; PostgREST does not expose trigger functions as RPC. Revoke PUBLIC, anon, authenticated. |
| aivanta_social_like_count() | trigger | yes (and PUBLIC) | 2 triggers | Same. |
| aivanta_social_notify() | trigger | yes (and PUBLIC) | 3 triggers | Same. |
| aivanta_social_profile_bootstrap() | trigger | yes (and PUBLIC) | 1 trigger on auth users | Same. |
| get_creator_analytics(integer) | jsonb | yes | social.js rpc, signed-in users | Raises "Authentication required" when auth.uid() is null. Revoke anon, keep authenticated. |

authenticated can also execute aivanta_create_personal_workspace and aivanta_is_conversation_member (advisor: 10 authenticated findings).
Both are intended for signed-in users and check auth.uid(); anon cannot execute them.

Proposal (not applied): supabase/proposals/security_definer_anon_execute_revoke.proposal.sql and its rollback.

## 3. Table GRANTs for anon/authenticated (22 tables) and RLS vs GRANT
Re-read live today. All 22 tables from the earlier audit still grant TRUNCATE (and mostly ALL) to anon and authenticated:
admin_users, agent_runs, ai_agents, articles, audit_events, content_assets, news_submissions, revenue_events, reward_ledger,
social_bookmarks, social_comments, social_follows, social_likes, social_notifications, social_posts, social_profiles,
social_recommendation_events, video_jobs, video_platform_tokens, video_publications, youtube_oauth_states, youtube_private_test_uploads.

RLS vs GRANT:
- A GRANT allows the statement type; RLS decides which rows. With RLS enabled and no permissive policy for the role,
  SELECT/INSERT/UPDATE/DELETE return no rows or fail the policy check, even when the GRANT exists.
- TRUNCATE is not filtered by RLS, but the Data API does not expose TRUNCATE, so it is not reachable from the browser.
- 16 tables have RLS enabled and no policy at all (advisor INFO): audit_events, meta_oauth_states, news_submissions,
  newsroom_social_imports, revenue_events, social_oauth_states, social_publish_claims, social_reports, social_user_blocks,
  telegram_article_publications, video_jobs, video_platform_tokens, video_publications, x_publications,
  youtube_oauth_states, youtube_private_test_uploads. For these, anon/authenticated get no rows through the Data API.
- video_platform_tokens: anon and authenticated hold SELECT on access_token and refresh_token columns. The table has
  RLS enabled and no policy, so the Data API returns no rows. It holds 1 YouTube row (values not read). Still excess privilege.
- Default privileges in public for postgres and supabase_admin still grant anon/authenticated ALL on new tables and
  sequences, and EXECUTE on new functions. New objects will repeat the problem unless defaults change.

Existing proposal, reused, not re-tested: the grant cleanup for the 22 tables and 3 sequences prepared earlier
(gb22-audit/grant_cleanup_22_tables_3_sequences_final.sql with rollback). Not applied.

## 4. Leaked password protection
Security advisor: WARN "Leaked Password Protection Disabled". This is an Auth setting (Dashboard > Authentication),
not SQL. Enabling it needs the user's decision. Nothing changed.

## 5. Migration drift
- supabase/migrations on main 407c203: 37 files.
- Live supabase_migrations.schema_migrations: 3 rows, re-read today:
  20261220152644 atomic_draft_submission, 20261220152812 meta_oauth_states, 20261220153400 restrict_workspace_table_grants.
- So 35 of the 37 main files are not recorded. Two file versions are duplicated: 202612150003 and 202612160001.
- Earlier read-only audit (gb22-audit/migration-history-audit.md) found all tables and functions created by the files exist live.
- Do not run supabase db push until history is reconciled. Reconciliation writes history rows and needs permission.

## 6. Creative Studio and video pipeline
- creative_generation_jobs: 5 rows, all image_generation, all failed, provider gemini, created 2026-12-20 10:07-10:08 Tashkent.
  Error: "You exceeded your current quota, please check your plan and billing details."
  brand_assets: 5 logo assets failed (gemini), 6 logo briefs (prompt_only). No video_render jobs exist.
- Video render worker (GitHub Actions, every 10 minutes): latest scheduled run 2026-12-21 11:24 Tashkent succeeded and logged
  "Video render worker finished. Jobs claimed: 0." In that run's environment, ELEVENLABS_API_KEY and AIVANTA_VOICE_ID are empty,
  while the Supabase secrets are masked, so those two GitHub secrets are not set. The worker raises an error when a job needs
  narration and the key is missing. Netlify environment values for creative-studio and video-batch-worker were not checked.
- video_jobs: 87 queued, all created 2026-12-16 09:30-09:31 Tashkent; 24 rendered; 1 partial_failed.
  The workflow that processed video_jobs (.github/workflows/video-automation.yml, twice daily) was deleted on
  2026-12-18 20:54 Tashkent by "Pause newsroom and article-driven publishing automation"; video-publisher.yml was deleted too.
  No workflow on main runs automation/video-pipeline.mjs now. The queue is idle because its scheduler was removed on purpose,
  not because of a code error. The pipeline also ignores queued jobs older than 7 days, so these rows leave its window on
  2026-12-23 about 09:30 Tashkent.
- agent_runs: 1 run still "running" since 2026-12-18 21:19 Tashkent. Not touched.
