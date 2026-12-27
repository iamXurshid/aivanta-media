# Production RLS Initplan Migration, Backup & Rollback Plan

**Date:** 2026-12-27  
**Target Production Project:** `jmeiqyktdzbrcbbrbdtl` (read-only audited; NO production changes applied)  
**Staging Project:** `avzwtwbwzbzsbaknpoxm`  
**Migration File:** `supabase/migrations/20261226150000_optimize_rls_auth_function_initplans.sql`  
**Rollback File:** `supabase/rollback/rollback_20261226150000_optimize_rls_auth_function_initplans.sql`  
**Regression Test:** `scripts/test-rls-25-policies-regression.sh`

---

## 1. Executive Summary (Prod vs Staging Read-Only Diff)

| Dimension | Production (`jmeiqyktdzbrcbbrbdtl`) | Staging (`avzwtwbwzbzsbaknpoxm`) | Status / Action |
|---|---|---|---|
| Public tables | 57 (all 57 RLS enabled) | 57 (all 57 RLS enabled) | 51 shared (0 column diffs); 6 billing/payment tables Prod-only; 6 AI cost tables Staging-only |
| Public RLS policies | 47 | 47 | Identical names; **25 differ** (Prod unwrapped `auth.uid()`, Staging wrapped `(SELECT auth.uid() AS uid)`) |
| `auth_rls_initplan` perf warnings | **25 WARN** | 0 | Resolved by `20261226150000` |
| `TRUNCATE` grants (`anon`/`authenticated`) | **0** (already hardened) | 32 (unhardened) | Staging needs grant hardening to mirror Prod |
| `pg_default_acl` (`postgres` / `supabase_admin`) | Permissive (`arwdDxtm` for `anon`/`authenticated`) | Permissive | Pending owner approval to apply `20261226100000_restrict_public_default_acls.sql` |
| `SECURITY DEFINER` functions executable by `authenticated` | 5 (all `search_path=""`, 0 `anon`, 0 `public`) | 5 (identical) | Intentional RLS helpers + self-scoped RPCs; do not revoke without replacing RLS helpers |
| Leaked Password Protection | Disabled (1 WARN) | Enabled (0 WARN) | Enable in Supabase Dashboard -> Authentication -> Providers/Security |
| Migration history (`supabase_migrations`) | 28 recorded (5 match repo; 23 timestamp-diverged) | 25 recorded (0 match repo) | **Blocker:** reconcile migration history before running `supabase db push` |

---

## 2. Pre-Migration Backup Procedure (Read-Only Snapshot)

Before applying `20261226150000_optimize_rls_auth_function_initplans.sql` to production (with explicit owner approval), take a logical backup / Supabase PITR checkpoint AND export exact policy definitions:

```sql
-- 2.1 Snapshot exact public RLS policies before migration
SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, policyname;

-- 2.2 Snapshot current migration history
SELECT version, name
FROM supabase_migrations.schema_migrations
ORDER BY version;

-- 2.3 Snapshot current default ACLs and client grants
SELECT pg_get_userbyid(d.defaclrole) AS role_name, n.nspname AS schema_name, d.defaclobjtype, d.defaclacl::text[]
FROM pg_default_acl d
LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace
WHERE n.nspname = 'public' OR d.defaclnamespace = 0;
```

---

## 3. Controlled Apply Steps (Owner Approval Required)

1. Confirm local PostgreSQL 17 regression suite passes:
   ```bash
   DATABASE_URL="postgresql://postgres:postgres@localhost:5432/aivanta_test" \
     bash scripts/test-rls-25-policies-regression.sh
   ```
2. Confirm Supabase Dashboard PITR / daily backup timestamp is fresh.
3. Reconcile `supabase_migrations.schema_migrations` mismatch (Issue #162 P0 item) OR apply `20261226150000_optimize_rls_auth_function_initplans.sql` inside a single transaction with explicit owner approval.
4. Immediately run Post-Migration Verification (§4).

---

## 4. Post-Migration Verification Queries

```sql
-- 4.1 Must return 25 wrapped policies
SELECT count(*) AS wrapped_policies
FROM pg_policies
WHERE schemaname = 'public'
  AND (coalesce(qual,'') ~* 'select\s+auth\.uid\(' OR coalesce(with_check,'') ~* 'select\s+auth\.uid\(');

-- 4.2 Must return 0 unwrapped auth.uid() policies
SELECT tablename, policyname, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND (
    regexp_replace(coalesce(qual,''), 'select\s+auth\.uid\(\)', '', 'gi') ~* 'auth\.uid\(\)'
    OR regexp_replace(coalesce(with_check,''), 'select\s+auth\.uid\(\)', '', 'gi') ~* 'auth\.uid\(\)'
  );

-- 4.3 Must return 0 nested scalar subqueries
SELECT tablename, policyname
FROM pg_policies
WHERE schemaname = 'public'
  AND (coalesce(qual,'') ~* 'select\s*\(\s*select\s+auth\.' OR coalesce(with_check,'') ~* 'select\s*\(\s*select\s+auth\.');
```

Then re-run Supabase Performance Advisor (`get_advisors(type="performance")`) and verify `auth_rls_initplan` count drops from **25** to **0**.

---

## 5. Rollback Procedure

If any regression is observed, execute `supabase/rollback/rollback_20261226150000_optimize_rls_auth_function_initplans.sql` inside a transaction (wrapped in `BEGIN; ... COMMIT;`). It deterministically restores all 25 policies on the 13 affected tables (`admin_users`, `aivanta_user_preferences`, `reward_ledger`, `social_bookmarks`, `social_comments`, `social_creator_preferences`, `social_follows`, `social_likes`, `social_notifications`, `social_posts`, `social_profiles`, `social_recommendation_events`, `workspace_members`) to their exact pre-migration `auth.uid()` expressions.

---

## 6. Remaining Production Blockers Requiring Owner Approval

1. **Migration-history reconciliation** (76 repo files vs 28 prod / 25 staging recorded versions).
2. **Apply `20261226150000_optimize_rls_auth_function_initplans.sql`** to production to clear the 25 `auth_rls_initplan` warnings.
3. **Apply `20261226100000_restrict_public_default_acls.sql`** to production (and staging) so newly created tables/functions do not inherit broad `anon`/`authenticated` privileges.
4. **Enable Leaked Password Protection** in Production Supabase Auth settings (Dashboard).
5. **Reconcile Staging grants** (32 remaining `TRUNCATE` grants and broad client writes) and schema drift (6 Prod-only billing tables vs 6 Staging-only AI cost tables) so Staging accurately mirrors Production.
