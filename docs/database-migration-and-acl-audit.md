# AIVANTA Database Migration History, `pg_default_acl`, and Staging `TRUNCATE` Audit

- **Audit date:** 2026-12-27 (Asia/Tashkent, UTC+5)
- **Baseline `main` commit:** `59fa53b6700908d24aa70396330455e9926f59de`
- **Production Supabase:** `jmeiqyktdzbrcbbrbdtl` (**read-only**; zero writes performed)
- **Staging Supabase:** `avzwtwbwzbzsbaknpoxm` (**read-only**; zero writes performed)
- **Evidence artifacts:** `/workspace/aivanta-finalization-2026-12-27/area-a2-evidence/`

---

## 1. Repository (78) vs Production (28) vs Staging (25) Migration History Discrepancy

> Note: `main` currently contains **78** SQL files in `supabase/migrations/` (earlier notes cited 76 before recent commits). Two version prefixes are duplicated in the repository: `202612150003_*` (2 files) and `202612160001_*` (2 files), which would collide under a naive `supabase db push`.

### Root Cause of Divergence
1. **Pre-history manual SQL Editor baseline (36 files):** Early migrations (`202612150001`–`202612200002` plus `202612220007_monthly_ai_request_quota.sql`) were executed directly in the Supabase SQL Editor without inserting rows into `supabase_migrations.schema_migrations`.
2. **Supabase MCP `apply_migration` UTC timestamps (22 files in Prod):** Applying SQL via MCP `apply_migration` records the **current UTC execution timestamp** as `version` instead of the repository filename prefix (for example, `202612220002_revoke_truncate_anon_authenticated.sql` was recorded in Production as `20261222072148`).
3. **Environment-specific drift (Prod billing vs Staging AI cost guard):**
   - **Production-only:** 7 billing/payment migrations (`202612220011`–`202612220017`) → 6 Prod-only tables (`aivanta_billing_events`, `aivanta_payment_orders`, `aivanta_payment_provider_transactions`, `aivanta_payment_reconciliation_incidents`, `aivanta_payment_statement_lines`, `workspace_subscription_admin_events`) and 7 Prod-only RPCs, plus 1 ad-hoc backup entry (`20261223092654_backup_social_tokens_before_encryption_recovery_20261223`).
   - **Staging-only:** 7 AI Cost Guard migrations (`20261225131000`–`20261225140300`) → 6 Staging-only tables (`ai_provider_model_rates`, `elevenlabs_tts_cost_rates`, `elevenlabs_video_cost_rates`, `video_render_cost_rates`, `workspace_ai_cost_budgets`, `workspace_ai_cost_events`) and 14 Staging-only RPCs, plus `20261226150000_optimize_rls_auth_function_initplans` (applied as `20261227135020`) and 5 iterative staging hotfix rows.

### Object-Verified Breakdown of All 78 Repository Migrations vs Production

| Category | Count | Verification |
|---|---:|---|
| **(a) Applied in Prod with matching version** | **5** | `20261222092738`, `20261222092920`, `20261225042744`, `20261226050807`, `20261226050829` |
| **(b1) Applied in Prod under different UTC timestamp** | **22** | Name-matched in `schema_migrations` (`202612200001`, `0003`, `0004`, `202612220001`–`0006`, `0011`–`0017`, `202612230001`–`0002`, `202612240001`, `20261225110000`–`130000`). (+1 Prod-only ad-hoc backup row = **28 total Prod history rows**.) |
| **(b2) Applied in Prod with NO history row (object-verified)** | **36** | 33 DDL migrations (100% of tables/columns/functions verified present in Prod) + 3 grant/constraint/bucket migrations (`202612170002`, `202612180009`, `202612180012`) verified directly against `colGrants`, `pg_constraint`, and `storage.buckets`. |
| **(c) NOT applied in Production (pending)** | **15** | See exact list below. |
| **Total** | **78** | **63 already live in Production; 15 pending.** |

### The 15 Migrations NOT Applied in Production

1. **Security & Performance Hardening (3 migrations — highest priority, owner approval required):**
   - `20261226100000_restrict_public_default_acls.sql` (Not in Prod, Not in Staging)
   - `20261226120000_restrict_existing_public_column_grants.sql` (Not in Prod, Not in Staging; `aivanta_acl_migration_backup` schema absent)
   - `20261226150000_optimize_rls_auth_function_initplans.sql` (Not in Prod; applied in Staging as `20261227135020`)
2. **AI Cost Guard Suite (7 migrations — applied in Staging, NOT in Production):**
   - `20261225131000_workspace_ai_cost_guard.sql`
   - `20261225131100_ai_cost_settlement_serialization.sql`
   - `20261225131200_elevenlabs_video_cost_rates.sql`
   - `20261225131300_video_render_cost_rates.sql`
   - `20261225140000_effective_dated_ai_cost_rates.sql`
   - `20261225140200_enforce_immutable_rate_history.sql`
   - `20261225140300_link_cost_events_to_rate_versions.sql`
3. **Video Worker Lease Fencing (5 migrations — Not in Prod, Not in Staging):**
   - `20261227100000_video_render_asset_lease_fencing.sql`
   - `20261227110000_video_batch_asset_lease_fencing.sql`
   - `20261227120000_video_batch_job_lease_fencing.sql`
   - `20261227130000_video_batch_transition_lease_guard.sql`
   - `20261227140000_video_batch_scene_create_atomic.sql`

### Safe Reconciliation Strategy (No Fabrication, No Blind Replay)
1. **Never run `supabase db push` directly** against Production today — it would attempt to replay the 58 unmatched files and collide on the 2 duplicate version prefixes.
2. **Do not fabricate history rows** by blindly marking unverified files as applied. Only mark a migration as applied after object-level verification (as done above for the 63 live migrations) and after taking a full Production backup (`pg_dump` / Supabase PITR checkpoint).
3. **Adopt a clean forward-only baseline cutover (owner-approved):**
   - Capture an authoritative Production schema dump + `schema_migrations` export.
   - Apply the **3 security/performance migrations** individually with pre-flight checks and verified rollback SQL (`20261226100000`, `20261226120000`, `20261226150000`).
   - Standardize future deployments to use one canonical mechanism (Supabase CLI with immutable 14-digit UTC timestamps generated by `supabase migration new`) rather than mixing MCP `apply_migration` and manual SQL Editor runs.
   - Sync Staging with the 7 Prod billing migrations and the 2 grant-revocation migrations (`202612220002`, `20261226050807`) so Staging accurately mirrors Production before promoting the AI Cost Guard (7) and Video Lease Fencing (5) suites.

---

## 2. `pg_default_acl` Audit Matrix (Production & Staging — Identical 24 Rows)

Queried read-only from `pg_default_acl` on both `jmeiqyktdzbrcbbrbdtl` and `avzwtwbwzbzsbaknpoxm`. Both environments currently have **identical** default ACL rows:

| Schema | Owner Role | Object Type | Inherited Privileges (`defaclacl`) | Risk / Action |
|---|---|---|---|---|
| `public` | `postgres` | `TABLES` | `postgres=arwdDxtm`, `anon=arwdDxtm`, `authenticated=arwdDxtm`, `service_role=arwdDxtm` | **HIGH** — New tables inherit `TRUNCATE`/`DELETE`/`INSERT`/`UPDATE` for `anon` & `authenticated`. **Fixed by `20261226100000`.** |
| `public` | `postgres` | `SEQUENCES` | `postgres=rwU`, `anon=rwU`, `authenticated=rwU`, `service_role=rwU` | **HIGH** — New sequences inherit `USAGE`/`UPDATE` for `anon` & `authenticated`. **Fixed by `20261226100000`.** |
| `public` | `postgres` | `FUNCTIONS` | `postgres=X`, `anon=X`, `authenticated=X`, `service_role=X` (+ implicit global `PUBLIC=X`) | **HIGH** — New functions (including `SECURITY DEFINER`) inherit `EXECUTE` for `anon`/`authenticated`/`PUBLIC`. **Fixed by `20261226100000`.** |
| `public` | `supabase_admin` | `TABLES` / `SEQUENCES` / `FUNCTIONS` | `postgres`, `anon`, `authenticated`, `service_role` | **Supabase-reserved role** (`postgres` cannot alter `FOR ROLE supabase_admin`). Mitigated by running all app migrations as `postgres` and keeping extensions outside `public`. |
| `storage` | `postgres` | `TABLES` / `SEQUENCES` / `FUNCTIONS` | `postgres`, `anon`, `authenticated`, `service_role` | Supabase Storage managed — intentionally preserved. |
| `graphql` / `graphql_public` | `supabase_admin` | `TABLES` / `SEQUENCES` / `FUNCTIONS` | `postgres`, `anon`, `authenticated`, `service_role` | Supabase `pg_graphql` managed — intentionally preserved. |
| `auth` | `supabase_auth_admin` | `TABLES` / `SEQUENCES` / `FUNCTIONS` | `postgres`, `dashboard_user` | Internal — no `anon`/`authenticated`. |
| `extensions` | `supabase_admin` | `TABLES` / `SEQUENCES` / `FUNCTIONS` | `postgres` (with grant option) | Internal — no `anon`/`authenticated`. |
| `realtime` | `supabase_admin` | `TABLES` / `SEQUENCES` / `FUNCTIONS` | `postgres`, `dashboard_user` | Internal — no `anon`/`authenticated`. |

### Verification of `20261226100000_restrict_public_default_acls.sql`
- Migration file: `supabase/migrations/20261226100000_restrict_public_default_acls.sql`
- Rollback file: `supabase/rollback/rollback_20261226100000_restrict_public_default_acls.sql`
- Regression test: `scripts/test-pg-default-acl-hardening.sh` (wired into `.github/workflows/default-acl-owner-context.yml` on `postgres:17`)
- Verified locally on **PostgreSQL 17.12**:
  1. Pre-migration: new `public` table/sequence/function inherits `anon`/`authenticated`/`PUBLIC` grants (including `TRUNCATE` and `EXECUTE`).
  2. Post-migration: new `public` table/sequence/function grants **ZERO** privileges to `anon`, `authenticated`, and `PUBLIC`.
  3. Existing table/column grants, `service_role` defaults, and `storage` defaults remain intact.
  4. Idempotency: 2× apply succeeds cleanly.
  5. Rollback: cleanly restores pre-migration default ACLs.

---

## 3. Root Cause of the 32 Staging `TRUNCATE` Grants (vs 0 in Production)

Querying `information_schema.role_table_grants` on Staging (`avzwtwbwzbzsbaknpoxm`) returns **32** `TRUNCATE` grants across **16 `public` tables × 2 roles (`anon`, `authenticated`)**, compared to **0** in Production (`jmeiqyktdzbrcbbrbdtl`):

`admin_users`, `agent_runs`, `ai_agents`, `aivanta_user_preferences`, `articles`, `content_assets`, `reward_ledger`, `social_bookmarks`, `social_comments`, `social_creator_preferences`, `social_follows`, `social_likes`, `social_notifications`, `social_posts`, `social_profiles`, `social_recommendation_events`.

**Why Staging differs from Production:**
- Production received both `202612220002_revoke_truncate_anon_authenticated.sql` (recorded as `20261222072148`) and `20261226050807_restrict_existing_public_client_grants.sql` (exact version match), eliminating all `TRUNCATE` grants on existing tables.
- Staging **never received** either `202612220002_revoke_truncate_anon_authenticated.sql` or `20261226050807_restrict_existing_public_client_grants.sql`. Only the tables covered by `20261222092738_harden_server_only_access_and_definer_grants` (applied in Staging as `20261222092710`) and explicit per-table revokes lost `TRUNCATE`, leaving these 16 public/social/newsroom tables with their inherited `pg_default_acl` `TRUNCATE` grants intact.
