# AIVANTA — Wave 4.5: Backup & Recovery Verification Evidence

**Audit Date:** 2026-12-28 (Asia/Tashkent, UTC+5)  
**Policy:** A dashboard label or listing is NEVER proof of restorability. No restore was attempted over Production or Staging. No Production data was copied anywhere.

---

## 1. Backup Inventory Table

| Field | Production (`jmeiqyktdzbrcbbrbdtl`) | Staging (`avzwtwbwzbzsbaknpoxm`) — Managed | Staging (`avzwtwbwzbzsbaknpoxm`) — Local Box |
|---|---|---|---|
| **Environment** | Production (`aivanta-media`) | Staging (`aivanta-media-test`) | Staging (`aivanta-media-test`) |
| **Supabase Plan** | `free` (`tier_free`) — verified via MCP `getOrganization` | `free` (`tier_free`) — verified via MCP `getOrganization` | N/A (local `pg_dump`) |
| **Backup Type** | None (Free tier excludes automated daily backups & PITR) | None (Free tier excludes automated daily backups & PITR) | PostgreSQL Custom (`-Fc`, gzip, `--schema=public`) |
| **File / Artifact** | None found on box or managed API | None | `/workspace/aivanta-staging-backups/staging-avzwtwbwzbzsbaknpoxm-20261228-120823.dump` |
| **Creation Timestamp** | N/A | N/A | `2026-12-28 12:08:23 +05` (`2026-12-28T07:08:23Z`) |
| **Database Version** | Postgres `17.12.0.000` | Postgres `17.12.0.010` | Dumped from `17.12` by `pg_dump 17.12` |
| **Backup Size** | N/A | N/A | `334,073` bytes (~326.2 KB), `678` TOC entries |
| **SHA-256** | N/A | N/A | `6169410523c5b885c24dfc56d40bef7683739d78a6f9d84a6f63ea52ce11813a` |
| **Retention Period** | 0 days (no managed backups on Free plan) | 0 days (no managed backups on Free plan) | Local box persistent storage (manual, mode `0600`) |
| **Downloadable** | **NO** | **NO** | **YES** (local file on box) |
| **Restore Tested** | **NO — BLOCKED** | **NO — BLOCKED** | **YES (Isolated Local PG 17.12)** — **STALE & INCOMPLETE** |
| **Status** | **BLOCKED** | **BLOCKED** | **PARTIAL / STALE (Cannot cover current Staging state)** |

---

## 2. Isolated Local PostgreSQL 17.12 Staging Restore Dry-Run

An ephemeral, Unix-socket-only PostgreSQL `17.12 (Debian 17.12-0+deb13u1)` cluster was initialized in `/tmp/wave45-staging-restore-dryrun` (no TCP listener, completely isolated from Production and Staging) and destroyed via `trap cleanup EXIT` immediately after verification.

### Test 1 — Raw `pg_restore --no-owner` into empty PG 17 database
- **Duration:** `209 ms`
- **Exit code:** `1` (`1,134` stderr lines)
- **Root causes of raw errors:**
  - `90x` `role "authenticated" does not exist`
  - `70x` `role "service_role" does not exist`
  - `44x` `schema "auth" does not exist`
  - `26x` `role "anon" does not exist`
  - `4x` `data type text has no default operator class for access method "gist"` (missing `btree_gist`)
  - `3x` `role "supabase_admin" does not exist`
  - `1x` `schema "public" already exists`

### Test 2 — `pg_restore --no-owner` into PG 17 with Supabase Role/Schema/Extension Stubs
Pre-created `anon`, `authenticated`, `service_role`, `supabase_admin` roles, `extensions` + `auth` stub schemas (`auth.users`, `auth.uid()`, `auth.role()`, `auth.jwt()`), and `pgcrypto`, `uuid-ossp`, `btree_gist`.
- **Duration:** `304 ms`
- **Exit code:** `1` (only `1` non-fatal error: `schema "public" already exists`)
- **Verified Restored Object Counts:**
  - `public_tables`: **`57`** (100% of dump's 57 tables)
  - `public_rls_enabled`: **`57 / 57`** (100%)
  - `public_functions`: **`38`** (100% of dump's 38 functions)
  - `public_policies`: **`47`** (100% of dump's 47 policies)
  - `public_triggers`: **`15`** (100% of dump's 15 triggers)
  - `has_schema_migrations`: **`false`**
  - `has_storage_schema`: **`false`**

---

## 3. Critical Recovery Gaps Discovered

1. **Staging Dump Is Stale (Missing Wave 3 / 4.1 / 4.2):**
   - Dump timestamp: `2026-12-28 12:08:23 +05` (`07:08:23Z`).
   - Current Staging has **`66` tables, `44` functions, `71` policies, `19` triggers**, and `video-renders` bucket (created `2026-12-28T10:16:42Z` / `15:16:42 +05`).
   - The dump contains only `57` tables and is **missing 9 tables** (including `payment_webhook_events`, `video_render_jobs`, `video_render_job_events`, `video_worker_heartbeats`, `infrastructure_expense_ledger`), **6 RPCs**, and **24 policies**.
2. **Staging Dump Excludes `supabase_migrations` and `storage` Metadata:**
   - Because it was taken with `--schema=public`, restoring it cannot restore `supabase_migrations.schema_migrations` or `storage.buckets` / `storage.objects` policies.
3. **Production Has ZERO Valid Backup:**
   - Supabase Free plan (`tier_free`) provides neither downloadable daily backups nor Point-in-Time Recovery (PITR).
   - No local Production `pg_dump` exists.

## 4. Mandatory Pre-Reconciliation Backup Standard (Before Any Write)

Before ANY migration is applied to Staging (and separately before Production):
1. Take a **fresh** `pg_dump -Fc` covering `--schema=public --schema=supabase_migrations` PLUS a read-only JSON export of `storage.buckets` and `pg_policies WHERE schemaname = 'storage'`.
2. Record SHA-256 and exact UTC+5 timestamp.
3. Execute an **isolated local PG 17.12 restore dry-run** proving **100% parity** with live table, RLS, function, trigger, and `schema_migrations` counts.
4. For Production: upgrade Supabase org to **Pro Plan (with PITR)** OR execute an approved private offline `pg_dump` + encrypted local isolated restore test (never in a public/insecure location) prior to any Production DDL.
