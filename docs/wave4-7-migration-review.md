# AIVANTA — Wave 4.7: Technical & Security Review of Proposed Staging Migrations

**Scope:** Phase A Static & Live-Introspection Review (NOT applied to Staging or Production)  
**Target Order:**
1. `supabase/migrations/20261229080000_reconcile_staging_social_private_storage.sql`
2. `supabase/migrations/20261229081000_reconcile_staging_legacy_billing_baseline.sql`
3. `supabase/migrations/20261229082000_wave4_rate_limiter_hardening.sql`

---

## 1. Migration 1 — Private Storage (`20261229080000_reconcile_staging_social_private_storage.sql`)

- **Scope Verification:** `UPDATE storage.buckets SET public = false WHERE id = 'aivanta-social' AND public IS DISTINCT FROM false;` — strictly scoped to `aivanta-social`. `aivanta-creative-assets` (`public=false`, 1 GB) and `video-renders` (`public=false`, 500 MB) are completely untouched.
- **Object & Policy Preservation:** Zero `DELETE` on `storage.objects`. Drops only the legacy overly-permissive `"social media is publicly readable"` policy and creates `"social media follows post visibility"` (exact parity with Production `20261226050829`). All 8 other `storage.objects` policies (3 social owner INSERT/UPDATE/DELETE, 4 `video-renders` member policies, 1 `aivanta-creative-assets` editor policy) remain untouched.
- **Frontend & Worker Public-URL Audit:**
  - Repository-wide grep for `getPublicUrl(` returned **0 production code matches** (only `scripts/test-social-media-security.js:23` asserting `assert.doesNotMatch(client, /getPublicUrl\(/)`).
  - `social.js` (lines 42–69, 135–145) uploads to `aivanta-social`, stores `storage://aivanta-social/<path>` references, and resolves both `media_path` and `media_thumbnail_url` (including legacy `/storage/v1/object/public/aivanta-social/` URLs) via `socialClient.storage.from('aivanta-social').createSignedUrl(path, 3600)`.
  - No Netlify Function or worker assumes public unauthenticated URLs for `aivanta-social`.
- **Access Control Expectations:**
  - **Author:** Can always mint signed URLs for their own posts (`p.author_id = (SELECT auth.uid())`), regardless of status/visibility.
  - **Non-member / `anon`:** Can mint signed URLs ONLY for `p.status = 'published' AND p.visibility = 'public'`. Draft/private/followers-only media is denied by RLS.
  - **Follower (`authenticated`):** Can mint signed URLs for `published` + `followers` posts only when a matching row exists in `public.social_follows`.
- **Verdict:** **PASS (SAFE, IDEMPOTENT)**

---

## 2. Migration 2 — Legacy Billing Baseline (`20261229081000_reconcile_staging_legacy_billing_baseline.sql`)

Every object was introspected directly from live Production (`jmeiqyktdzbrcbbrbdtl`, read-only `SELECT`) and cross-checked against historical repo migrations `202612220011`–`202612220017`:

- **Sequence:** `public.aivanta_click_prepare_seq` (`CREATE SEQUENCE IF NOT EXISTS`, `REVOKE ALL FROM PUBLIC, anon, authenticated`, `GRANT USAGE, SELECT TO service_role`).
- **6 Production-Only Billing Tables (0 naming conflicts in Staging):**
  1. `public.workspace_subscription_admin_events` (8 cols, PK, FK -> `workspaces(id) ON DELETE CASCADE`, UNIQUE(`workspace_id, payment_reference`), 3 CHECKs, RLS enabled, `service_role` only)
  2. `public.aivanta_payment_orders` (19 cols, PK, UNIQUE(`order_code`), FK -> `workspaces(id) ON DELETE CASCADE`, 5 CHECKs, 3 secondary indexes including partial unique `aivanta_one_pending_payment_per_workspace` and `aivanta_payment_orders_provider_tx_unique`, RLS enabled, `service_role` only)
  3. `public.aivanta_payment_provider_transactions` (12 cols, PK, FK -> `aivanta_payment_orders(id) ON DELETE CASCADE`, UNIQUE(`provider, provider_transaction_id`), 2 CHECKs, 1 index, RLS enabled, `service_role` only)
  4. `public.aivanta_billing_events` (11 cols, PK, FKs -> `workspaces(id)` and `aivanta_payment_orders(id)`, UNIQUE(`provider, provider_transaction_id`), RLS enabled, `service_role` only)
  5. `public.aivanta_payment_reconciliation_incidents` (15 cols, PK, FKs -> `aivanta_payment_orders(id)` and `workspaces(id)`, UNIQUE(`payment_order_id, issue_code`), 4 CHECKs, 2 indexes, RLS enabled, `service_role` only)
  6. `public.aivanta_payment_statement_lines` (14 cols, PK, FK -> `aivanta_payment_orders(id) ON DELETE SET NULL`, UNIQUE(`provider, external_transaction_id`), 5 CHECKs, 2 indexes, RLS enabled, `service_role` only)
- **Triggers:** Live Production has **0 triggers** on these 6 tables; Staging's 19 existing triggers are untouched.
- **7 Production-Only Billing RPCs (exact `pg_get_functiondef` parity, `SECURITY DEFINER`, `SET search_path = ''`, `service_role` only):**
  1. `aivanta_admin_activate_subscription`
  2. `aivanta_click_cancel_transaction`
  3. `aivanta_click_prepare_transaction`
  4. `aivanta_complete_payment_order`
  5. `aivanta_payme_cancel_transaction`
  6. `aivanta_payme_create_transaction`
  7. `aivanta_payme_perform_transaction`
- **Compatibility with Staging `workspace_subscriptions` (19 cols / 9 statuses):** Verified that `aivanta_admin_activate_subscription` and `aivanta_complete_payment_order` only update the 8 shared core columns (`plan_id`, `status = 'active'`, `current_period_start`, `current_period_end`, `provider`, `provider_subscription_id`, `activated_at`, `updated_at`), all of which have identical types and compatible CHECK constraints in Staging.
- **Data Preservation:** Zero `DROP`, `TRUNCATE`, `DELETE`, or `UPDATE` against existing Staging tables.
- **Verdict:** **PASS (SAFE, IDEMPOTENT)**

---

## 3. Migration 3 — Distributed Rate Limiter (`20261229082000_wave4_rate_limiter_hardening.sql`)

Reviewed all 14 Wave 4.7 security & operational criteria against the Wave 4.6 SQL:

| # | Criterion | Status | Evidence |
|---:|---|---|---|
| 1 | Server-side clock | **PASS** | Uses `pg_catalog.clock_timestamp()`; ignores client `p_now_ms` |
| 2 | No backwards window reset | **PASS** | `WHEN public.rate_limit_buckets.window_start_ms < v_bucket_start` |
| 3 | Input validation | **PASS** | Rejects null/empty key, `p_limit <= 0` or `> 1000000`, `p_window_ms <= 0` or `> 86400000` (`ERRCODE '22023'`) |
| 4 | 512-byte key maximum | **PASS** | Checked in both table CHECK constraint and RPC via `pg_catalog.octet_length(p_key)` |
| 5 | Atomic increments | **PASS** | Single-statement `INSERT ... ON CONFLICT (bucket_key) DO UPDATE` with `LEAST(..., 2147483647)` |
| 6 | Bounded pruning | **PASS** | `aivanta_prune_expired_rate_limits(p_batch_limit)` enforces `1..10000` |
| 7 | `FOR UPDATE SKIP LOCKED` | **PASS** | Victim CTE uses `ORDER BY reset_at_ms ASC LIMIT p_batch_limit FOR UPDATE SKIP LOCKED` |
| 8 | Reset index | **PASS** | `CREATE INDEX IF NOT EXISTS rate_limit_buckets_reset_at_idx ON public.rate_limit_buckets (reset_at_ms)` |
| 9 | RLS enabled and forced | **PASS** | Both `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY` |
| 10 | Explicit revocations | **PASS** | `REVOKE ALL ... FROM PUBLIC, anon, authenticated` on table and both RPCs |
| 11 | `service_role`-only execution | **PASS** | `GRANT ... TO service_role` only; 20/20 `anon`/`authenticated` calls denied |
| 12 | `SECURITY DEFINER` fixed `search_path` | **PASS** | Both RPCs use `SECURITY DEFINER SET search_path = pg_catalog, public` |
| 13 | Zero conflict with Cost Guard | **PASS** | `workspace_ai_cost_budgets` and `workspace_ai_cost_events` completely untouched |
| 14 | No unbounded table scan/cleanup | **PASS** | Index-backed `reset_at_ms <= v_now_ms` with strict `LIMIT p_batch_limit` |

- **Verdict:** **PASS (SAFE, IDEMPOTENT)**
