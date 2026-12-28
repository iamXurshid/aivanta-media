# AIVANTA — Wave 4.5: Forward-Only Database Reconciliation Plan

**Status:** PROPOSED DESIGN ONLY — **NOT EXECUTED, NO MIGRATIONS WRITTEN**  
**Strict Rule:** `supabase db push` is **EXPLICITLY FORBIDDEN** as a reconciliation strategy because both environments have `schema_migrations` server-timestamp version drift (22/28 Prod, 22/27 Staging) and 2 historical duplicate prefixes (`202612150003`, `202612160001`). All 83 historical migration files remain permanently frozen.

---

## 1. Mandatory Preconditions (Hard Gates)

1. **Explicit Founder Approval** for Staging execution first, and a separate explicit approval for Production later.
2. **Backup Checkpoint B1 (Staging):** Fresh `pg_dump -Fc --schema=public --schema=supabase_migrations` + Storage policy snapshot of Staging (`avzwtwbwzbzsbaknpoxm`), verified by an isolated local PG 17.12 restore dry-run matching live counts (`66` tables, `44` functions, `27` `schema_migrations` rows).
3. **Backup Checkpoint B2 (Production — required before Phase 2 only):** Supabase Pro PITR enabled and/or verified private encrypted Production `pg_dump` + isolated private restore test matching live counts (`57` tables, `31` functions, `28` `schema_migrations` rows).
4. **Preflight Gate:** `node scripts/test-wave4-5-migration-reconciliation.js` and Wave 4.3 SHA-256 checksum verification must pass `100%` before and after each migration file is authored.

---

## 2. Exact Ordered Sequence of Future Forward-Only Migrations

All new migrations MUST use **14-digit UTC prefixes (`YYYYMMDDHHMMSS_<slug>.sql`)**, be **strictly idempotent** (`IF NOT EXISTS`, `CREATE OR REPLACE`, inline `ENABLE ROW LEVEL SECURITY`), and update `docs/wave4-migration-checksums.json`.

### Phase 1 — Staging Convergence (Execute on Staging ONLY after Checkpoint B1)

| Order | Proposed Migration Filename | Dependencies | Expected Schema / RPC / Storage Changes | Risk |
|---:|---|---|---|---|
| **1** | `20261229080000_reconcile_staging_social_private_storage.sql` | None (Staging only) | Sets `storage.buckets.public = false` for `aivanta-social`; drops `social media is publicly readable`; creates `social media follows post visibility` policy matching Production `20261226050829`. | **LOW** |
| **2** | `20261229081000_reconcile_staging_legacy_billing_baseline.sql` | Order 1 | Idempotently provisions Production's 6 billing tables (`aivanta_billing_events`, `aivanta_payment_orders`, `aivanta_payment_provider_transactions`, `aivanta_payment_reconciliation_incidents`, `aivanta_payment_statement_lines`, `workspace_subscription_admin_events`) + RLS + 7 Click/Payme/Admin RPCs so Staging is a strict superset of Production. | **MEDIUM** |
| **3** | `20261229082000_wave4_hardened_distributed_rate_limiter.sql` | Order 2 + Wave 4.4 SQL fixes | Creates `public.rate_limit_buckets` (RLS ON, `REVOKE ALL FROM PUBLIC, anon, authenticated`, index on `reset_at_ms`), hardened `public.aivanta_consume_rate_limit` (server `clock_timestamp()`, monotonic window guard, `p_limit > 0` / `p_window_ms > 0` / `p_key` length checks, `SECURITY DEFINER SET search_path = public`, `GRANT EXECUTE TO service_role`), and `public.aivanta_prune_expired_rate_limits`. | **LOW** |

### Phase 2 — Production Release Package (ONLY after Phase 1 verified on Staging + Checkpoint B2 + Founder Approval)

| Order | Proposed Migration Filename | Dependencies | Expected Schema / RPC / Storage Changes | Risk |
|---:|---|---|---|---|
| **4** | `20261229090000_prod_enable_btree_gist_and_cost_guard.sql` | Checkpoint B2 | `CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;` + idempotent creation of Cost Guard & rate-catalog tables (`ai_provider_model_rates`, `elevenlabs_tts_cost_rates`, `elevenlabs_video_cost_rates`, `video_render_cost_rates`, `workspace_ai_cost_budgets`, `workspace_ai_cost_events`), immutable-rate triggers, RLS, and Cost Guard RPCs. | **MEDIUM** |
| **5** | `20261229091000_prod_wave3_and_wave4_1_billing_lifecycle.sql` | Order 4 | Adds Wave 3 tables (`ai_agent_runs`, `ai_agent_tasks`, `ai_agent_audit_logs`, `community_inbox_items`) + Wave 4.1 `payment_webhook_events`, adds 4 columns to `workspace_subscriptions`, expands `workspace_subscriptions_status_check` (9 statuses), creates `aivanta_apply_billing_webhook` RPC. | **HIGH** |
| **6** | `20261229092000_prod_wave4_2_video_worker_and_storage.sql` | Order 5 | Creates `video_render_jobs`, `video_render_job_events`, `video_worker_heartbeats`, `infrastructure_expense_ledger`, private `video-renders` bucket (`public: false`, 500MB limit) + member policies, and 3 worker lease/heartbeat/reaper RPCs. | **MEDIUM** |
| **7** | `20261229093000_prod_rls_initplan_and_rate_limiter.sql` | Order 6 | Applies `20261226150000` initplan `(SELECT auth.uid())` optimization on Production's 25 shared policies + deploys hardened `rate_limit_buckets` and `aivanta_consume_rate_limit` from Order 3. | **LOW** |

---

## 3. Rollback & Forward-Recovery Strategy

- **No destructive blind rollbacks:** Never `DROP TABLE` on tables containing live billing or user data.
- **Non-destructive additive migrations (Orders 1, 3, 4, 6, 7):** Forward-recovery hotfix SQL preferred; Storage visibility change (Order 1) is trivially reversible via `UPDATE storage.buckets SET public = true WHERE id = 'aivanta-social'` if needed on Staging.
- **Constraint/column alterations (Order 5 — `workspace_subscriptions`):** All 4 added columns are nullable/defaulted and the expanded `CHECK` constraint is strictly a superset of Production's existing 6 statuses (zero existing rows invalidated). If an application regression occurs, roll back the application deploy while keeping the backward-compatible schema; only restore from Backup Checkpoint B2 on catastrophic DB corruption.

---

## 4. Post-Migration Read-Only Verification Queries

Run these read-only `SELECT` checks after each phase:

```sql
-- 1. Verify 100% RLS coverage across public tables
SELECT count(*) AS total_tables,
       count(*) FILTER (WHERE relrowsecurity) AS rls_enabled
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r';

-- 2. Verify Storage bucket visibility (aivanta-social & video-renders MUST be public = false)
SELECT id, public, file_size_limit FROM storage.buckets ORDER BY id;

-- 3. Verify zero TRUNCATE or unexpected anon/authenticated grants on sensitive tables
SELECT table_name, grantee, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND (privilege_type = 'TRUNCATE'
       OR (table_name IN ('rate_limit_buckets', 'payment_webhook_events', 'workspace_ai_cost_budgets', 'workspace_ai_cost_events', 'infrastructure_expense_ledger')
           AND grantee IN ('anon', 'authenticated', 'PUBLIC')));

-- 4. Verify hardened rate limiter RPC signature & ACL
SELECT p.proname, pg_get_function_identity_arguments(p.oid), p.prosecdef, p.proconfig, p.proacl
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'aivanta_consume_rate_limit';
```

---

## 5. Stop Conditions (Abort Immediately)

1. Any pre-change backup fails its isolated local PG 17.12 restore verification.
2. Any migration produces a non-zero error, unexpected lock timeout (`> 5s`), or `rls_enabled < total_tables`.
3. `aivanta-social` or `video-renders` reports `public = true` after Phase 1 or Phase 2.
4. Any unexpected `anon`/`authenticated` grant appears on `rate_limit_buckets`, `payment_webhook_events`, or Cost Guard tables.
5. Any smoke test or security hardening regression (`test-wave4-security-hardening-ui.js`) fails.

---

## 6. Estimated Operational Risk

- **Phase 1 (Staging Convergence):** **LOW–MEDIUM** (reversible, no customer traffic, gated by fresh verified Staging backup B1).
- **Phase 2 (Production Release):** **HIGH** until Backup Checkpoint B2 (Pro PITR / verified private dump) and full Staging end-to-end verification pass. Production remains **NO-GO** today.
