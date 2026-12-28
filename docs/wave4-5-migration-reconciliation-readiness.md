# AIVANTA — Wave 4.5: Migration Reconciliation & Recovery Readiness Audit

**Audit Date:** 2026-12-28 (Asia/Tashkent, UTC+5)  
**Branch:** `audit/wave4-migration-reconciliation-readiness`  
**Base Branch / Commit:** `fix/wave4-security-hardening-ui` (`4ac5803113710c5ce7092cf1038dd4d929a7a3ff`)  
**Mode:** 100% Strictly Read-Only Audit (Zero DDL/DML/Storage/Secret mutations on Production or Staging)  
**Overall Wave 4.5 Decision:** **`BLOCKED — BACKUP/RESTORE EVIDENCE MISSING`**  
**Production Release Decision:** **`NO-GO`** (Critical schema drift + missing Production backup/restore evidence)

---

## 1. Read-Only Integrity Confirmation

- **Production Supabase (`jmeiqyktdzbrcbbrbdtl`, `aivanta-media`, Postgres `17.12.0.000`, Free plan):** Inspected strictly via read-only `SELECT` catalog introspection. **0 writes, 0 migrations applied, 0 Storage changes.**
- **Staging Supabase (`avzwtwbwzbzsbaknpoxm`, `aivanta-media-test`, Postgres `17.12.0.010`, Free plan):** Inspected strictly via read-only `SELECT` catalog introspection. **0 writes, 0 migrations applied, 0 Storage changes.**
- **Git Repository:** `supabase/migrations/` has **0 modified, 0 renamed, 0 deleted, 0 added** files. Existing branches (`main`, Wave 1–4.4 branches) were preserved untouched.

---

## 2. Migration Inventory & Integrity (Baseline: Wave 4.3 Manifest)

### Verified Facts
- **Total migration files in `supabase/migrations/`:** `83`
- **Unique version prefixes:** `81` (55 legacy 12-digit + 28 modern 14-digit UTC)
- **SHA-256 diff vs Wave 4.3 baseline (`audit/wave4-migration-integrity:docs/wave4-migration-checksums.json`):**
  - Changed files: **`0`**
  - Missing files: **`0`**
  - New files: **`0`**
- **Known duplicate version prefixes preserved intact (2 pairs / 4 files):**

| Prefix | File | SHA-256 (prefix) | Creation Commit (UTC+5) | Key SQL Objects & Dependencies | Live DB Status |
|---|---|---|---|---|---|
| `202612150003` | `202612150003_social_publish_idempotency.sql` | `a3b5febe02c08592` | `e464bea` (2026-12-15 09:16 +05) | `social_publish_claims` table, RLS, `aivanta_claim_social_publication` RPC | Present in Prod & Staging |
| `202612150003` | `202612150003_youtube_oauth.sql` | `0ca00df0dc535262` | `a9c7e5d` (2026-12-15 11:54 +05) | `video_platform_tokens`, `youtube_oauth_states` tables | Present in Prod & Staging |
| `202612160001` | `202612160001_image_intelligence.sql` | `00acd83227bef5ef` | `e325f75` (2026-12-16 11:45 +05) | `ALTER TABLE articles` (+4 image columns + partial index) | Present in Prod & Staging |
| `202612160001` | `202612160001_social_platform_expansion.sql` | `77af8f01845acb36` | `7cc95b9` (2026-12-16 10:43 +05) | Expands CHECK constraints on `video_publications`, `video_platform_tokens`, `social_publish_claims`, updates `aivanta_claim_social_publication` | Present in Prod & Staging |

### Dependency Graph & Why Historical Renaming/Squashing Is Dangerous
- `202612160001_social_platform_expansion.sql` **strictly depends** on BOTH `202612150003_social_publish_idempotency.sql` (`social_publish_claims`) and `202612150003_youtube_oauth.sql` (`video_platform_tokens`), and later hardening migrations (`20261222092738`, `20261222092920`, `20261226050807`) reference those exact tables and RPCs.
- Renaming, deleting, or squashing these historical files would:
  1. Break SHA-256 audit traceability against Wave 4.3 (`docs/wave4-migration-checksums.json`) and Git history.
  2. Cause `supabase migration list` / `schema_migrations` reconciliation tools to misclassify already-applied DDL as pending, risking catastrophic re-execution or `PRIMARY KEY` collision on `supabase_migrations.schema_migrations(version)`.
- **Non-deterministic ordering risk:** Because `supabase_migrations.schema_migrations.version` is a PRIMARY KEY, any tool attempting to apply two files sharing `202612150003` or `202612160001` will fail on PK conflict. Therefore, **all 83 historical files MUST remain frozen** and reconciliation MUST be strictly **forward-only** starting at `>= 20261228080000` (14-digit UTC).

---

## 3. Production vs Staging Schema Drift Summary

Full machine-readable evidence is stored in `docs/wave4-5-schema-drift-report.json`.

| Metric | Production (`jmeiqyktdzbrcbbrbdtl`) | Staging (`avzwtwbwzbzsbaknpoxm`) | Drift / Risk |
|---|---:|---:|---|
| `public` tables | `57` | `66` | **CRITICAL** (6 Prod-only, 15 Staging-only, 51 shared) |
| RLS enabled / forced | `57 / 57` (`0` forced) | `66 / 66` (`0` forced) | PASS (100% RLS enabled) |
| Shared-table column diffs | — | +4 cols on `workspace_subscriptions` | **CRITICAL** (Wave 4.1 billing columns) |
| Shared-table constraint diffs | 6 statuses | 9 statuses (`workspace_subscriptions_status_check`) | **HIGH** |
| Shared-table index diffs | — | — | `0` diffs (PASS) |
| Shared-table grant diffs | — | — | `0` diffs (PASS) |
| Shared-table RLS policy diffs | 25 policies (`auth.uid()`) | 25 policies (`(SELECT auth.uid())`) | **LOW** (initplan perf optimization `20261226150000` on Staging only) |
| `public` functions / RPCs | `31` | `44` | **CRITICAL** (7 Prod-only Click/Payme RPCs, 20 Staging-only Wave 3/4.1/4.2 RPCs; `0` shared def/ACL diffs) |
| `public` triggers | `11` | `19` | **HIGH** (8 Staging-only triggers on Staging-only tables) |
| Extensions | `5` | `6` (`+btree_gist` in `extensions`) | **MEDIUM** |
| Storage buckets | `3` (`aivanta-social` **private**, `aivanta-videos` public) | `3` (`aivanta-social` **PUBLIC**, `video-renders` private) | **HIGH / CRITICAL** |
| `schema_migrations` rows | `28` | `27` | **CRITICAL** (server-timestamp version drift) |

### Spotlight on 10 Focus Objects
1. **`workspace_subscriptions`**: Exists in both (RLS ON), but Staging has **4 extra Wave 4.1 columns** (`last_webhook_event_at`, `last_webhook_idempotency_key`, `refunded_at`, `total_refunded_minor`) and an expanded `workspace_subscriptions_status_check` constraint (9 statuses vs 6 in Prod).
2. **`payment_webhook_events`**: **Missing in Prod**, exists in Staging (RLS ON, Wave 4.1).
3. **`workspace_ai_cost_budgets`**: **Missing in Prod**, exists in Staging (RLS ON, Cost Guard).
4. **`workspace_ai_cost_events`**: **Missing in Prod**, exists in Staging (RLS ON, Cost Guard).
5. **`video_render_jobs`**: **Missing in Prod**, exists in Staging (RLS ON, Wave 3 + Wave 4.2).
6. **`video_render_job_events`**: **Missing in Prod**, exists in Staging (RLS ON, Wave 4.2).
7. **`video_worker_heartbeats`**: **Missing in Prod**, exists in Staging (RLS ON, Wave 4.2).
8. **`infrastructure_expense_ledger`**: **Missing in Prod**, exists in Staging (RLS ON, Wave 4.2).
9. **`rate_limit_buckets`**: **Missing in both Prod and Staging** (proposed in Wave 4.4, not yet migrated).
10. **`aivanta_consume_rate_limit`**: **Missing in both Prod and Staging** (proposed in Wave 4.4, not yet migrated).

### Root Cause of `aivanta-social` Visibility Discrepancy (HIGH)
- **Production:** `aivanta-social` has `public: false` and policy `storage.objects::social media follows post visibility`.
- **Staging:** `aivanta-social` has `public: true` and policy `storage.objects::social media is publicly readable`.
- **Verified Root Cause:** Migration `20261226050829_social_private_media_visibility.sql` was applied to Production on 2026-12-26, but was **never applied to Staging**.

---

## 4. Wave 4.4 Rate Limiter SQL Static Security Review (NOT EXECUTED)

Reviewed proposed SQL for `public.rate_limit_buckets` and `public.aivanta_consume_rate_limit` in `docs/wave4-security-hardening.md`:

| # | Dimension | Verdict | Evidence & Required Hardening Before Migration |
|---|---|---|---|
| 1 | **Atomicity** | **PASS** | Single `INSERT ... ON CONFLICT (bucket_key) DO UPDATE ... RETURNING request_count` executes atomically under PG row lock. |
| 2 | **Concurrency safety** | **PARTIAL** | Row-level lock prevents parallel bypasses, **but** `v_bucket_start := (p_now_ms / p_window_ms) * p_window_ms` trusts caller-supplied `p_now_ms` and resets `request_count = 1` whenever `existing.window_start_ms != v_bucket_start`. Clock skew across serverless nodes (older `p_now_ms` arriving after a newer window started) can **overwrite and reset** an active window! **Fix:** Use server `clock_timestamp()` by default and guard `WHEN existing.window_start_ms < v_bucket_start` (never regress backward). |
| 3 | **Expiry cleanup** | **PARTIAL** | No index on `reset_at_ms` and no TTL prune RPC/schedule. Expired rows accumulate indefinitely, risking disk/index bloat. **Fix:** Add `CREATE INDEX IF NOT EXISTS rate_limit_buckets_reset_at_idx ON public.rate_limit_buckets (reset_at_ms);` and a bounded cleanup RPC `aivanta_prune_expired_rate_limits(p_batch_size INTEGER DEFAULT 1000)`. |
| 4 | **Workspace/user/IP isolation** | **PARTIAL** | Relies on caller key formatting (`endpoint:scope:id`). **Fix:** Add SQL guard `p_key IS NOT NULL AND octet_length(p_key) BETWEEN 1 AND 512` and ensure `rate-limiter.js` sanitizes/hashes untrusted IP/key segments. |
| 5 | **Endpoint-level limits** | **PASS** | Per-endpoint `p_limit` and `p_window_ms` passed cleanly from `RATE_LIMIT_POLICIES`. |
| 6 | **RLS & `service_role` access** | **PASS** | `ENABLE ROW LEVEL SECURITY`, `REVOKE ALL` from `anon, authenticated` (add explicit `PUBLIC` revoke on table too for defense-in-depth), `REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon, authenticated`, `GRANT EXECUTE ... TO service_role`, `SECURITY DEFINER SET search_path = public`. |
| 7 | **Privilege escalation / input guards** | **PARTIAL** | Function is locked to `service_role`, **but** lacks parameter validation: `p_window_ms <= 0` causes **division-by-zero (`22012`)** or negative windows; `p_limit <= 0` is accepted without error. **Fix:** `IF p_limit <= 0 OR p_window_ms <= 0 THEN RAISE EXCEPTION 'invalid_rate_limit_params'; END IF;`. |
| 8 | **SQL injection risks** | **PASS** | 100% parameterized PL/pgSQL; zero dynamic `EXECUTE` or string interpolation. |
| 9 | **Abuse scenarios** | **PARTIAL** | Spoofed-IP cardinality flood can bloat `rate_limit_buckets` without `reset_at_ms` index + periodic pruning; clock-skew window regression resets counters. |
| 10 | **Failure behavior** | **PASS** | Production sensitive endpoints in `_shared/rate-limiter.js` fail closed with `503 RATE_LIMIT_STORE_UNAVAILABLE`. |
| 11 | **Cost Guard compatibility** | **PASS** | Zero table/FK/trigger/RPC overlap with `workspace_ai_cost_budgets` or `workspace_ai_cost_events`. |

**Overall SQL Review Verdict:** **`PARTIAL`** — Do NOT create/apply the migration until the 4 hardening fixes above (server clock + monotonic window guard, `p_limit > 0` / `p_window_ms > 0` / `p_key` length validation, `reset_at_ms` index + bounded TTL prune RPC, explicit `REVOKE ALL ON TABLE ... FROM PUBLIC`) are incorporated.

---

## 5. Evidence Separation

- **Verified Facts:** Live Production & Staging catalog snapshots (57 vs 66 tables, 31 vs 44 functions, 100% RLS enabled, Storage bucket visibility, Free plan org tier, 83/83 SHA-256 checksum parity vs Wave 4.3, real isolated PG 17.12 restore dry-run of the 12:08:23 +05 Staging dump completing in 304 ms with 57/57 tables but missing Wave 3/4.1/4.2 objects, `schema_migrations`, and `storage`).
- **Inferences:** The 25 shared-table RLS policy text diffs (`auth.uid()` vs `(SELECT auth.uid())`) are performance-only initplan optimizations from `20261226150000` and do not alter row authorization semantics.
- **Missing Evidence:** (1) Fresh post-Wave-4.2 Staging backup including `supabase_migrations` and `storage` metadata; (2) Any downloadable Production `pg_dump` backup; (3) Tested Production restore dry-run in an isolated private environment.
- **Blocked Checks:** Production backup verification (**BLOCKED** — Free plan has no downloadable automated backups/PITR and no local dump exists); Current-state Staging restore dry-run (**BLOCKED** — existing local dump is stale by 9 tables / 6 RPCs and lacks `schema_migrations` + `storage`).
