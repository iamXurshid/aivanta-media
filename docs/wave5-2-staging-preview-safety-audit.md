# Wave 5.2 — Staging safety audit for Deploy Preview connection

Date: 2026-12-29 (Asia/Tashkent). Mode: READ-ONLY.
Staging project: `avzwtwbwzbzsbaknpoxm`. Code baseline: `main` `3f91da71`.
Plan reviewed: `docs/wave5-1-preview-test-environment-plan.md` (branch `docs/wave5-1-integration-plan`, `a7db8c96`).

## Verdict: BLOCKED

It is not yet safe to add `AIVANTA_TEST_SUPABASE_URL` / `AIVANTA_TEST_SUPABASE_PUBLISHABLE_KEY` for Deploy Previews. The database RLS and grant posture is sound, preview functions currently resolve to Staging, and no real customer data was found. But the public `aivanta-social` bucket exposes any uploaded object (including followers-only and private posts) to anyone who has or can list the path, and Staging allows open email signup. A public Deploy Preview would hand the Staging anon key to anyone, so strangers could create accounts and upload media that becomes publicly readable and listable. No policy, bucket, grant, env var or data was changed.

## Method

- psql to Staging as `postgres`, every statement inside `BEGIN READ ONLY ... ROLLBACK`. Note: the pooler ignored `PGOPTIONS=-c default_transaction_read_only=on` (`show` returned `off`), so explicit `BEGIN READ ONLY` was used and `transaction_read_only` was confirmed `on`.
- Role simulation with `SET LOCAL ROLE anon` / `authenticated` (no JWT, so `auth.uid()` is null) inside read-only transactions.
- Public Auth settings and anonymous Storage listing read with the Staging publishable key (GET/list only). Key not recorded.
- Preview runtime checked with unauthenticated GET `/.netlify/functions/status` and the generated `supabase-preview-config.js` on existing Deploy Previews.
- No secret, key, password, DB URL or personal data is included here.

## Baseline reused / reconfirmed

| Item | Expected | Observed |
|---|---|---|
| public tables | 66, all RLS enabled | 66, 66 with RLS |
| bucket `aivanta-social` | public=true | public=true (also `aivanta-creative-assets` private, `video-renders` private) |
| storage.objects | 0 objects, 9 policies | 0 objects, 9 policies |
| schema_migrations | 27 | 27; `20261226050829_social_private_media_visibility` not applied |
| M1–M3 / Phase B | not applied | not applied; nothing applied by this audit |

## Findings

| # | Area | Finding | Severity | Status |
|---|---|---|---|---|
| F1 | Storage | `aivanta-social` is public. Any object can be downloaded without auth via the public object URL once its path is known. | High | Confirmed |
| F2 | Storage | Policy `social media is publicly readable` (SELECT, anon + authenticated, `bucket_id = 'aivanta-social'`) lets anon list every object in the bucket, so paths do not need to be guessed. An anonymous `POST /storage/v1/object/list/aivanta-social` succeeded (returned `[]`, bucket empty). | High | Confirmed |
| F3 | Storage / code | `social.js` (page `social.html`) uploads user photo/video media and reel covers to `aivanta-social` under `<user_id>/<uuid>`. The composer offers visibility Everyone / Followers / Only me, and the upload happens before the post row exists. Followers-only and private media would therefore sit in a publicly readable, listable bucket. This is private user media. | High | Confirmed from code; no objects exist today |
| F4 | Storage | The five blocked preview pages (marketing-studio, marketing-connections, creative-studio, brand-os, brand-strategy) upload to the private bucket `aivanta-creative-assets`, not `aivanta-social`. Server functions use `aivanta-creative-assets` / video storage. So planned preview QA of those pages would not write to `aivanta-social`, but `social.html` remains reachable on the same preview. | Medium | Confirmed from code |
| F5 | Storage | The fix migration `20261226050829_social_private_media_visibility.sql` (bucket private + post-visibility policy) is not applied on Staging. Wave 4.10 found M1's storage policy cannot be applied because `supabase_storage_admin` lacks USAGE on `auth`. Changing it needs separate approval. | High (blocker) | Reused |
| F6 | Storage writes | anon has table grants on `storage.objects` but no INSERT/UPDATE/DELETE policy for anon. Upload policy requires authenticated and folder = `auth.uid()`; update/delete require `owner = auth.uid()`. `aivanta-creative-assets` has only a member INSERT policy; `video-renders` is workspace-member scoped. | OK | Confirmed |
| F7 | RLS grants | anon has SELECT on exactly 6 tables: `articles`, `social_comments`, `social_follows`, `social_likes`, `social_posts`, `social_profiles`. anon has no INSERT/UPDATE/DELETE on any public table (table or column level). | OK / Low | Confirmed |
| F8 | RLS policies | No write policy uses `USING (true)` or `WITH CHECK (true)`. `USING (true)` appears only on SELECT policies for social discovery: `social_profiles`, `social_follows`, `social_likes` (anon + authenticated). Profiles expose username, display name, bio, avatar, city. The signup trigger builds `display_name` from the email local part when no display name is given, so profile display names can reveal part of an email. | Medium | Confirmed |
| F9 | Tenant isolation | Workspace/client tables are scoped by `aivanta_is_workspace_member` / `aivanta_is_client_member` (both check `workspace_members.user_id = auth.uid()`) or direct `auth.uid()` ownership. User tables (`aivanta_user_preferences`, bookmarks, notifications, conversations, messages) use `auth.uid()`. `social_accounts`: authenticated has column SELECT that excludes `access_token_ciphertext` and `refresh_token_ciphertext`; no anon access. As `authenticated` without a JWT: 0 workspaces, 0 memberships, 0 clients visible. As `anon`: `workspaces` permission denied; 1 social profile visible. | OK | Confirmed |
| F10 | SECURITY DEFINER | No SECURITY DEFINER function in `public` is executable by anon. Executable by authenticated: `aivanta_create_personal_workspace` (creates only for `auth.uid()`), the three membership helpers, `get_creator_analytics` (scoped to `auth.uid()`). All other definer functions are service_role/postgres only. The only anon-executable function is the non-definer trigger `aivanta_social_touch_updated_at`. No public views or materialized views. anon/authenticated have no SELECT on `auth` tables and no USAGE on `aivanta_acl_migration_backup`. | OK | Confirmed |
| F11 | QA isolation | A dedicated QA user cannot read other users' workspace data through the anon key, because of F9. It can read public social discovery data (profiles, follows, likes, public published posts). Today there are no other users. | OK | Confirmed by policy review and no-JWT simulation; not tested with a logged-in QA session |
| F12 | Data on Staging | Row counts: `auth.users` 1 (email identity, created 2026-12-28, name matches QA/test pattern); `social_profiles` 1 (same user, test-like name); `workspaces` 2 (both test-like names; one from 2026-12-22 has 0 members); `workspace_members` 1; `workspace_subscriptions` 2; `aivanta_user_preferences` 1; `social_creator_preferences` 1; `ai_provider_model_rates` 1. All other 58 public tables have 0 rows. `storage.objects` 0. No real customer data or PII found. | OK | Confirmed (counts only) |
| F13 | Auth settings | `GET /auth/v1/settings`: `disable_signup = false` (open signup), `mailer_autoconfirm = false` (email confirmation required), external providers enabled: email only. Anyone with the public preview and the anon key can start a signup; confirmation limits but does not prevent account creation. Combined with F1–F3 this lets strangers place publicly readable files in Staging storage. | Medium | Confirmed |
| F14 | Preview functions | `/.netlify/functions/status` on Deploy Previews 321, 323 and 324 returned `runtime_context: deploy-preview`, `expected_project_ref: avzwtwbwzbzsbaknpoxm`, `host: avzwtwbwzbzsbaknpoxm.supabase.co`, reachable, HTTP 200. Production host returned `runtime_context: production` and the production ref. So preview functions currently resolve to Staging, not Production. Unauthenticated calls to `social-oauth-status`, `marketing-readiness`, `brand-os`, `social-account-manager` on preview 321 returned 401 "Sign in is required" (guard passed, auth required). | OK | Confirmed for these previews |
| F15 | Preview browser config | Preview 321 `supabase-preview-config.js` sets only `AIVANTA_BUILD_CONTEXT = "deploy-preview"` and no override, so the browser stays fail closed (matches the earlier BLOCKED overlay). | OK | Confirmed |
| F16 | Service key on preview | Functions use `SUPABASE_SERVICE_ROLE_KEY` server-side against the guarded `SUPABASE_URL`. Whether the preview context holds the Staging service key (rather than none or a mismatched one) was not verified. The status endpoint probes with `SUPABASE_ANON_KEY` only. The Netlify connector's team env listing returned an empty list, so env var names and contexts are NOT TESTED. A service key is server-side only; no browser file references it. | Unknown | NOT TESTED |
| F17 | Guard coverage | 56 functions use the runtime guard. The 8 that do not (`rss-monitor`, `sitemap`, `telegram-moderation`, `health`, `article-view`, `robots`, `submit-news`, `articles`) are paused Newsroom endpoints returning 410 or static responses and do not reference Supabase. Scheduled functions run only on published deploys. | OK | Confirmed from code |

## Detail: anon-readable tables

| Table | anon SELECT | Policy |
|---|---|---|
| articles | yes | `status = 'published'` |
| social_posts | yes | public published, own, or followers-visible |
| social_comments | yes | published comments on visible posts, or own |
| social_profiles | yes | `true` |
| social_follows | yes | `true` |
| social_likes | yes | `true` |

No anon writes anywhere in `public`.

## Conditions to unblock

1. `aivanta-social` on Staging must stop being publicly readable and listable by anon: bucket `public = false` and the `social media is publicly readable` policy replaced by a post-visibility policy (or removed). This is a Storage policy/bucket change and part of the reconciliation work, so it needs the user's separate explicit approval. The Wave 4.10 blocker (M1 storage policy, `supabase_storage_admin` lacks USAGE on `auth`) must be resolved first, or an approved alternative applied.
2. Until then, an accepted alternative only if the user approves it: keep `aivanta-social` unused on Staging and make `social.html` uploads impossible on previews, plus restrict who can reach Deploy Previews. Not implemented; would need a code change and review.
3. Close open signup on Staging (`disable_signup = true`) and provision only the dedicated QA user, or protect Deploy Previews with a password/access control. Either change needs the user's approval.
4. Verify, by name and context only, that Deploy Preview functions have the Staging `SUPABASE_SERVICE_ROLE_KEY` (or none) and never the Production key, and that `AIVANTA_RUNTIME_CONTEXT`, `SUPABASE_URL` are scoped so Production is untouched. Currently NOT TESTED.
5. Re-run this read-only audit after the approved changes and confirm: bucket private, anon listing denied, signup closed or preview protected, preview status still reports `deploy-preview` and the Staging host.
6. Keep preview QA on the dedicated QA user, non-sensitive test files only, no OAuth, publishing, payments or paid AI calls. Cleanup of QA data only with approval.

## Not done / limits

- No logged-in QA browser session was run against Staging.
- Netlify env var names and contexts: NOT TESTED (connector returned an empty list).
- No DB writes, migrations, GRANT/REVOKE, storage, env, deploy, PR or merge actions were performed.
