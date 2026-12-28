# AIVANTA — Wave 4.6: Workstream D — Rate Limiter SQL Security & Concurrency Review

**Migration Proposal:** `supabase/migrations/20261229082000_wave4_rate_limiter_hardening.sql`
**Status:** **NOT APPLIED** to Production or Staging (verified statically and tested ONLY in isolated disposable PostgreSQL `17.12` restored from Staging backup).

---

## 1. Resolution of All 10 Required Hardening Fixes

| # | Requirement | Implementation in `20261229082000_wave4_rate_limiter_hardening.sql` | Isolated PG 17.12 Verification | Status |
|---|---|---|---|---|
| 1 | Server-side `clock_timestamp()` (never trust `p_now_ms`) | `v_now_ms := pg_catalog.floor(pg_catalog.date_part('epoch', pg_catalog.clock_timestamp()) * 1000)::BIGINT;` Optional `p_now_ms BIGINT DEFAULT NULL` kept only for backwards signature compatibility with `rate-limiter.js` and **completely ignored**. | Spoofed `p_now_ms = 0` and `9999999999999` ignored; `reset_at_ms` anchored to server clock; counter incremented `1 -> 2`. | **PASS** |
| 2 | Prevent backwards window resets | `WHEN public.rate_limit_buckets.window_start_ms < v_bucket_start THEN ... ELSE ...` | Pre-seeded future window (`count = 4`) incremented to `5` then `6` (rejected), NEVER reset to `1`. | **PASS** |
| 3 | Strict input validation | Rejects `p_window_ms <= 0` or `> 86400000`, `p_limit <= 0` or `> 1000000`, `p_key` NULL/blank or `octet_length` outside `1..512`, and `p_batch_limit` outside `1..10000` with SQLSTATE `22023`. | `9/9` invalid input cases rejected with `22023`. | **PASS** |
| 4 | Expiry cleanup index | `CREATE INDEX IF NOT EXISTS rate_limit_buckets_reset_at_idx ON public.rate_limit_buckets (reset_at_ms);` | Verified present in `pg_indexes`. | **PASS** |
| 5 | Bounded cleanup RPC | `public.aivanta_prune_expired_rate_limits(p_batch_limit INTEGER DEFAULT 1000)` using `ORDER BY reset_at_ms ASC LIMIT p_batch_limit FOR UPDATE SKIP LOCKED`. | 15 expired + 3 active rows -> batch `10` deleted `10`, second batch deleted `5`, `3` active rows untouched. | **PASS** |
| 6 | Explicit `REVOKE ALL` | `REVOKE ALL ON TABLE public.rate_limit_buckets FROM PUBLIC, anon, authenticated;` and `REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon, authenticated;` | `6/6` `anon` and `authenticated` table/RPC calls failed with `insufficient_privilege`. | **PASS** |
| 7 | `service_role`-only EXECUTE | `GRANT EXECUTE ON FUNCTION ... TO service_role;` only. | `SET LOCAL ROLE service_role` succeeded on both RPCs. | **PASS** |
| 8 | `SECURITY DEFINER` + fixed `search_path` | Both functions declare `SECURITY DEFINER SET search_path = pg_catalog, public`. | `pg_proc`: `prosecdef = true`, `proconfig = {search_path=pg_catalog, public}` on both functions. | **PASS** |
| 9 | Prevent unbounded cleanup & table-lock abuse | `p_batch_limit` capped to `1..10000` + `FOR UPDATE SKIP LOCKED` prevents blocking concurrent writers. | Validated `p_batch_limit = 0` and `50000` rejected (`22023`). | **PASS** |
| 10 | Parallel concurrency & atomicity | Single-statement `INSERT ... ON CONFLICT (bucket_key) DO UPDATE ... RETURNING` with `LEAST(request_count + 1, 2147483647)` overflow guard. | **20 parallel `psql` sessions** vs `p_limit = 5` -> **exact `5` allowed, `15` denied, `final_count = 20`, `0` bypass**. | **PASS** |

---

## 2. RLS, SQL Injection & Cost Guard Compatibility

- **RLS:** `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` enabled on `public.rate_limit_buckets` (`pg_class`: `relrowsecurity = t`, `relforcerowsecurity = t`), zero permissive policies for `anon`/`authenticated`.
- **SQL Injection:** `0` dynamic `EXECUTE` statements; strictly parameterized PL/pgSQL.
- **Cost Guard Compatibility:** Zero foreign keys, triggers, or shared tables with `workspace_ai_cost_budgets` or `workspace_ai_cost_events` (both verified intact in the isolated restored Staging DB).

**Workstream D Status:** **PASS** (Ready for future approved Staging reconciliation; NOT applied in Wave 4.6).
