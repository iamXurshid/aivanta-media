# AIVANTA — Wave 4.7: Full Isolated Migration Simulation Report

**Environment:** Disposable Local PostgreSQL 17.12 (`/tmp/wave47-pg-sim-*`, Unix socket only, auto-destroyed on exit)  
**Source Backup:** Checkpoint B1 AES-256-GCM (`checkpoint-b1-20261228-staging-avzwtwbwzbzsbaknpoxm-full.dump.gcm`)  
**Live Staging / Production Touched:** **NO (0 writes)**

---

## 1. Restore & Execution Timings

- **AES-256-GCM Decryption:** `4 ms` (decrypted SHA-256 `42833f076cb8f7df3276e84dad363a703b6addbb1fc8c8e7139d40de6b6ac95a` — exact match)
- **Full Staging Restore (`pg_restore --no-owner --no-privileges`):** `431 ms`
- **Pass 1 (Ordered Application):**
  1. `20261229080000_reconcile_staging_social_private_storage.sql`: `32 ms` (**PASS**)
  2. `20261229081000_reconcile_staging_legacy_billing_baseline.sql`: `49 ms` (**PASS**)
  3. `20261229082000_wave4_rate_limiter_hardening.sql`: `33 ms` (**PASS**)
- **Pass 2 (Idempotency Re-Application):**
  1. `20261229080000`: `31 ms` (**PASS, 0 errors**)
  2. `20261229081000`: `38 ms` (**PASS, 0 errors**)
  3. `20261229082000`: `31 ms` (**PASS, 0 errors**)

---

## 2. BEFORE vs AFTER Inventory Comparison

| Metric | BEFORE (Restored Staging) | AFTER Pass 1 | AFTER Pass 2 (Idempotency) | Expected Delta |
|---|---:|---:|---:|---|
| `public` tables | 66 | **73** | **73** | `+7` (`+6` billing + `+1` rate limiter) |
| `public` tables with RLS enabled | 66 | **73** | **73** | `73/73` (100%) |
| `public` functions (excl. `extensions` schema) | 44 | **53** | **53** | `+9` (`+7` billing + `+2` rate limiter) |
| `public` triggers | 19 | **19** | **19** | `0` (preserved) |
| `schema_migrations` rows | 27 | **27** | **27** | `0` (untouched during SQL dry-run) |
| `storage.buckets['aivanta-social'].public` | `true` | **`false`** | **`false`** | Fixed to private |
| `storage.buckets['aivanta-creative-assets'].public` | `false` | **`false`** | **`false`** | Preserved |
| `storage.buckets['video-renders'].public` | `false` | **`false`** | **`false`** | Preserved |
| `storage.objects` policies | 9 (public read) | **9 (post visibility)** | **9 (post visibility)** | Only `aivanta-social` SELECT updated |
| Existing row counts (`workspaces`, `workspace_subscriptions`, `ai_provider_model_rates`) | `2 / 2 / 1` | **`2 / 2 / 1`** | **`2 / 2 / 1`** | **0 rows lost** |

---

## 3. Security, ACL & Concurrency Verification in Isolated PG 17.12

- **ACL / Privilege Denial (`anon` & `authenticated`):** **20/20 PASS** — every `SELECT` on the 6 legacy billing tables + `rate_limit_buckets` and every `EXECUTE` on `aivanta_consume_rate_limit`, `aivanta_prune_expired_rate_limits`, and `aivanta_complete_payment_order` failed with `permission denied`.
- **Invalid Input Rejection:** **9/9 PASS** (SQLSTATE `22023` for empty/whitespace/`513`-byte keys, `limit <= 0`, `window_ms <= 0`, `batch_limit` outside `1..10000`).
- **Clock Manipulation & Backwards Window Reset:** **PASS** — client `p_now_ms = 0` and `9999999999999` ignored (`1 -> 2`); future-shifted bucket (`count = 4`) incremented to `5` rather than resetting backwards to `1`.
- **Parallel Concurrency (20 simultaneous `psql` connections vs `p_limit = 5`):** **PASS** — exact **5 allowed, 15 denied** (0 race bypasses).
- **Bounded Pruning (`FOR UPDATE SKIP LOCKED`):** **PASS** — 15 expired + 3 active rows pruned in bounded batches of `10` -> `5`, leaving all `3` active buckets intact.
- **Cost Guard Preservation:** **PASS** — `workspace_ai_cost_budgets` and `workspace_ai_cost_events` intact (`2/2`).

---

## 4. Rollback & Forward-Recovery Procedures (For Future Phase B)

1. **Migration 1 (`20261229080000`):** Forward-reversible if an emergency arises by updating `storage.buckets SET public = true WHERE id = 'aivanta-social'` and restoring the prior SELECT policy (not recommended for security; prefer fixing any client signed-URL issue forward).
2. **Migration 2 (`20261229081000`):** Strictly additive (`CREATE TABLE IF NOT EXISTS` / `CREATE OR REPLACE FUNCTION`). If Phase B needs full rollback before traffic writes to the 6 new tables, restore from verified Checkpoint B1 (`checkpoint-b1-20261228-staging-avzwtwbwzbzsbaknpoxm-full.dump.gcm`) or drop only the newly added empty objects in a dedicated rollback script.
3. **Migration 3 (`20261229082000`):** Strictly additive (`rate_limit_buckets` + 2 RPCs). Application rate-limiter callers can be reverted independently; database objects can be cleanly dropped without affecting any existing table or Cost Guard.
