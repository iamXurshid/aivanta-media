# AIVANTA — Wave 4.6: Workstream B — Staging Backup & Isolated Restore Evidence

**Environment:** Staging Supabase (`avzwtwbwzbzsbaknpoxm`, `aivanta-media-test`, `ap-southeast-2`)
**Database Version:** PostgreSQL `17.12` (`17.12.0.010`, GA)
**Backup Timestamp:** `2026-12-28 18:47:10 UTC+5` (`2026-12-28T13:47:10Z`)
**Immutability Guarantee:** Strictly read-only `pg_dump` / `pg_dumpall` / `SELECT`. Zero writes to Staging or Production. Prior stale backup (`staging-avzwtwbwzbzsbaknpoxm-20261228-120823.dump`) preserved untouched.

---

## 1. Tool Versions

- `pg_dump`: `pg_dump (PostgreSQL) 17.12 (Debian 17.12-0+deb13u1)`
- `pg_restore`: `pg_restore (PostgreSQL) 17.12 (Debian 17.12-0+deb13u1)`
- `psql`: `psql (PostgreSQL) 17.12 (Debian 17.12-0+deb13u1)`
- `openssl`: `OpenSSL 3.5.10 1 Dec 2026`

---

## 2. Backup Artifacts & Encryption at Rest (Outside Git)

All backup files are stored exclusively in `/workspace/aivanta-staging-backups/` (`chmod 700`, files `chmod 600`) and NEVER committed to Git or uploaded to public storage. Encryption key stored separately at `/home/box/.aivanta-staging-backup-key` (`chmod 600`, 256-bit random key).

| Artifact | Format / Cipher | Size (bytes) | SHA-256 | Permissions |
|---|---|---:|---|---|
| `staging-avzwtwbwzbzsbaknpoxm-20261228-184710-full.dump` | PostgreSQL custom format (`--no-owner`, schemas: `public`, `auth`, `storage`, `supabase_migrations`) | `689,978` | `42833f076cb8f7df3276e84dad363a703b6addbb1fc8c8e7139d40de6b6ac95a` | `0600` |
| `staging-avzwtwbwzbzsbaknpoxm-20261228-184710-full.dump.enc` | OpenSSL `AES-256-CBC` + `PBKDF2` + random salt | `690,000` | `808223b41f546d27c1d63411d5e9e318fe35a333d22ca8163a000401eca9ec95` | `0600` |
| `staging-avzwtwbwzbzsbaknpoxm-20261228-184710-roles.sql` | `pg_dumpall --roles-only --no-role-passwords` | `6,116` | *(encrypted below)* | `0600` |
| `staging-avzwtwbwzbzsbaknpoxm-20261228-184710-roles.sql.enc` | OpenSSL `AES-256-CBC` + `PBKDF2` + random salt | *(encrypted)* | `2cecaec388dbe2914c3224ad66f056c038a7fcdbca75a0456cd71a50bf4c663b` | `0600` |

- **Dump duration:** `59,431 ms`
- **Decryption round-trip verification:** Decrypted `.dump.enc` SHA-256 = `42833f076cb8f7df3276e84dad363a703b6addbb1fc8c8e7139d40de6b6ac95a` -> **EXACT MATCH (PASS)**.

### Critical Distinction: Storage Metadata vs External Storage Binary Objects
- **Included in dump:** `storage.buckets` (3 buckets), `storage.objects` (0 object metadata rows in Staging at backup time), `storage.migrations`, `storage.s3_multipart_uploads*` (all 10 `storage` tables).
- **NOT included in `pg_dump`:** External S3/Supabase Storage binary object files are NEVER exported by `pg_dump`. Because Staging currently has `0` rows in `storage.objects`, there are `0` binary objects missing in Staging today, but any future environment with uploaded media MUST back up Storage buckets separately via Storage API sync.

---

## 3. Isolated Disposable PostgreSQL 17.12 Restore Dry-Run

- **Target:** Disposable local PostgreSQL `17.12` cluster in `/tmp/wave46-pg-restore` (Unix socket only, `listen_addresses = ''`, torn down automatically on exit).
- **Source:** Decrypted directly from `staging-avzwtwbwzbzsbaknpoxm-20261228-184710-full.dump.enc` (proving the encrypted at-rest artifact is restorable).
- **Compatibility stubs pre-created:** Supabase managed roles (`anon`, `authenticated`, `service_role` with `BYPASSRLS`, `authenticator`, `supabase_admin`, `supabase_auth_admin`, `supabase_storage_admin`, etc.) and `extensions` schema with `btree_gist`, `pgcrypto`, `uuid-ossp`.
- **Restore Duration:** `385 ms`
- **Restore Warnings/Errors:** `1` benign error (`ERROR: schema "public" already exists` from `CREATE SCHEMA public;` on a fresh PostgreSQL database). `0` table, constraint, RLS, policy, function, trigger, or data errors.

### BEFORE (Live Staging Read-Only) vs AFTER (Isolated Restored PG 17.12) Inventory

| Object Category | Live Staging (BEFORE) | Isolated Restored DB (AFTER) | Match |
|---|---:|---:|---|
| `public` tables | `66` | `66` | **EXACT MATCH** |
| `public` RLS-enabled tables | `66` | `66` | **EXACT MATCH** |
| `public` RLS policies | `62` | `62` | **EXACT MATCH** |
| `public` functions / RPCs | `44` | `44` | **EXACT MATCH** |
| `public` triggers (non-internal) | `19` | `19` | **EXACT MATCH** |
| `public` constraints | `383` | `383` | **EXACT MATCH** |
| `auth` tables | `27` | `27` | **EXACT MATCH** |
| `storage` tables | `10` | `10` | **EXACT MATCH** |
| `storage.buckets` rows | `3` | `3` | **EXACT MATCH** |
| `storage.objects` rows | `0` | `0` | **EXACT MATCH** |
| `supabase_migrations.schema_migrations` rows | `27` | `27` | **EXACT MATCH** |
| Installed extensions | `6` | `4` | **DOCUMENTED** (`plpgsql`, `btree_gist`, `pgcrypto`, `uuid-ossp` restored; `pg_stat_statements` requires `shared_preload_libraries` and `supabase_vault` is Supabase-proprietary) |

### Critical Tables & Storage Buckets Verified in Restored DB
- **Worker tables (all RLS enabled):** `video_render_jobs`, `video_render_job_events`, `video_worker_heartbeats` -> **PRESENT**
- **Billing & Cost Guard tables (all RLS enabled):** `workspace_subscriptions`, `payment_webhook_events`, `workspace_ai_cost_budgets`, `workspace_ai_cost_events`, `infrastructure_expense_ledger` -> **PRESENT**
- **Storage buckets restored:**
  - `aivanta-creative-assets` (`public: false`)
  - `aivanta-social` (`public: true` — matches known Staging drift vs Production `false`)
  - `video-renders` (`public: false`)
- **Wave 4.6 rate-limiter migration compatibility:** Applied `supabase/migrations/20261229082000_wave4_rate_limiter_hardening.sql` inside the isolated restored DB -> **PASS** (all 7 live SQL security & concurrency tests PASSED, Cost Guard tables intact).

**Workstream B Status:** **PASS** (Staging backup complete, encrypted at rest, round-trip verified, and isolated PG 17.12 restore 100% matched across all 66 public tables, 27 auth tables, 10 storage tables, 3 buckets, and 27 migration history records).
