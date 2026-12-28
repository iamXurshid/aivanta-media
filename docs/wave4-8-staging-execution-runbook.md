# AIVANTA — Wave 4.8: Staging Migration Execution Runbook (Phase B Preparation)

**Date (Asia/Tashkent):** 2026-12-28 UTC+5  
**Branch:** `audit/wave4-8-staging-execution-runbook`  
**Base:** `origin/audit/wave4-7-staging-reconciliation-preflight` @ `4240bafeaa4991beead8a43813cdaa0825d79a4f`  
**Target (future Phase B only):** Staging `avzwtwbwzbzsbaknpoxm`  
**Status of this document:** PREPARATION ONLY. Wave 4.8 performed **zero writes** to Staging or Production and **did not start Phase B**.  
**Phase B status:** **NOT APPROVED — requires a separate explicit user approval message.**

Related documents:
- `docs/wave4-8-gcm-restore-guide.md` — standalone AES-256-GCM Checkpoint B1 restore guide
- `docs/wave4-8-signed-url-qa-checklist.md` — post-M1 signed URL QA
- `docs/wave4-8-operator-checklist.md` — operator PASS/FAIL sign-off sheet
- `scripts/runbooks/wave4-8/*.sql` — 10 executable pre-check / execution / post-check scripts
- Wave 4.7 evidence: `docs/wave4-7-staging-checkpoint.md`, `docs/wave4-7-staging-drift-matrix.json`, `docs/wave4-7-migration-review.md`, `docs/wave4-7-isolated-migration-simulation.md`, `docs/wave4-7-final-report.md`

---

## 0. Non-negotiable rules for the operator

1. Do **not** start any step below until the user has given **separate explicit approval** for Phase B in a new message.
2. **Never** run `supabase db push`. Staging has 27 server-timestamp rows in `supabase_migrations.schema_migrations` and 2 legacy duplicate prefixes in the repo; `db push` could replay or mis-order migrations.
3. Apply the three migrations **manually, one at a time, in this exact order**, each through its wrapper (single transaction, `ON_ERROR_STOP`):
   1. `20261229080000_reconcile_staging_social_private_storage.sql`
   2. `20261229081000_reconcile_staging_legacy_billing_baseline.sql`
   3. `20261229082000_wave4_rate_limiter_hardening.sql`
4. **Never** touch Production (`jmeiqyktdzbrcbbrbdtl`).
5. **Never** modify `supabase_migrations.schema_migrations`. The wrappers do not write migration history; history reconciliation is a separate, separately approved decision.
6. **Never** print, paste, or log passwords, connection strings containing passwords, API keys, or the backup encryption key. Use environment variables only.
7. If any gate fails: **STOP. Do not continue to the next script or migration.** Follow Section 6.
8. Never make any Storage bucket public as part of testing or recovery.

### Connection setup (no secrets in shell history or logs)

```bash
# Set the Staging connection string in the environment without echoing it.
# Example (operator types it interactively; value is never printed):
read -rs STAGING_DB_URL && export STAGING_DB_URL
cd <repo root on branch audit/wave4-8-staging-execution-runbook>
PSQL='psql -X -v ON_ERROR_STOP=1'
```

All runbook scripts are **read-only** except the three `*-exec.sql` wrappers. Every pre/post-check raises `RAISE EXCEPTION 'STOP[...]'` on a violated gate, so with `-v ON_ERROR_STOP=1` a failure produces a **non-zero exit code** (machine-verifiable PASS/FAIL).

### Execution role requirement (verified in isolated PG 17.12)

Migration 1 runs `DROP POLICY` / `CREATE POLICY` on `storage.objects`, which is owned by `supabase_storage_admin`, and the new policy calls `auth.uid()`. In the isolated restore of Checkpoint B1:
- Running as plain `postgres` **failed**: `must be owner of relation objects` (exit 3).
- Running as `supabase_storage_admin` **failed**: `permission denied for schema auth` (exit 3).
- Running as `postgres` **after** it was granted membership in `supabase_storage_admin` **succeeded**, and running as superuser `supabase_admin` succeeded.
- Migrations 2 and 3 require `CREATE` on schema `public`.

Gate `00-G9` checks exactly this before anything is executed. The local role layout is a restore artifact; the operator must confirm on the real Staging connection which role is used and that gate `00-G9` passes. Do **not** grant roles ad hoc during Phase B without approval.

---

## 1. Pre-conditions (before Step 1)

| # | Pre-condition | Evidence / command | STOP if |
|---:|---|---|---|
| P1 | Separate explicit Phase B approval recorded | User message | No explicit approval |
| P2 | Branch is `audit/wave4-8-staging-execution-runbook`, clean tree | `git status --short` empty | Dirty tree / wrong branch |
| P3 | 83 historical migrations + 3 proposed migrations unchanged | `node scripts/test-wave4-8-staging-execution-runbook.js` checks 1 | Any checksum mismatch |
| P4 | Checkpoint B1 verified (SHA-256 + GCM auth tag + isolated restore) | `docs/wave4-8-gcm-restore-guide.md` | Any mismatch or restore failure |
| P5 | Recovery rehearsal done in isolated PG 17.12 | Restore guide Section 6 | Restore not proven |
| P6 | `storage.objects` live row count re-checked | `00-preflight-and-storage-gate.sql` | Count > 0 (see Section 2) |

---

## 2. Storage binary gate (`storage.objects`)

```bash
$PSQL "$STAGING_DB_URL" -f scripts/runbooks/wave4-8/00-preflight-and-storage-gate.sql; echo "exit=$?"
```

- Wave 4.7 read-only check: `storage.objects` = **0** rows on Staging.
- **If `storage.objects` > 0:** the script raises `STOP[00-G4]` and exits non-zero. **STOP.** Before Migration 1, a **separately authorized private binary export** of the Storage object files plus a **SHA-256 manifest** is required, because `pg_dump` stores only Storage metadata, not the external binary files. The export must be private (no public URLs, no bucket made public) and stored outside Git.
- `01-m1-precheck.sql` repeats the same gate (`STOP[M1-PRE-1]`) immediately before Migration 1.

Preflight gates in `00-preflight-and-storage-gate.sql`:

| Gate | Check | Expected |
|---|---|---|
| 00-G1 | PostgreSQL major version | 17 |
| 00-G2 | Required schemas/tables exist | present |
| 00-G3 | `schema_migrations` rows | 27 |
| 00-G4 | `storage.objects` rows | **0** |
| 00-G5 | Buckets | 3: `aivanta-social` public=true (pre-state), `aivanta-creative-assets` public=false (1 GiB), `video-renders` public=false (500 MiB) |
| 00-G6 | `storage.objects` policies | 9, incl. `social media is publicly readable`; replacement absent |
| 00-G7 | public inventory | 66 tables, 66/66 RLS, 44 functions, 19 triggers |
| 00-G8 | Migration 2/3 objects absent | absent |
| 00-G9 | Role can alter `storage.objects`, CREATE on `public`, USAGE on `auth` | yes |

Expected result: `NOTICE: PASS[00]: preflight and storage binary gate passed (storage.objects = 0)`, `exit=0`.

---

## 3. Step 1 — Migration 1: Private Storage (`20261229080000`)

**What it does:** `UPDATE storage.buckets SET public = false WHERE id = 'aivanta-social'`; drops legacy policy `"social media is publicly readable"`; creates `"social media follows post visibility"` (SELECT, `anon, authenticated`) matching Production `20261226050829`. No object rows are deleted.

```bash
$PSQL "$STAGING_DB_URL" -f scripts/runbooks/wave4-8/01-m1-precheck.sql;  echo "exit=$?"
$PSQL "$STAGING_DB_URL" -f scripts/runbooks/wave4-8/01-m1-exec.sql;      echo "exit=$?"
$PSQL "$STAGING_DB_URL" -f scripts/runbooks/wave4-8/01-m1-postcheck.sql; echo "exit=$?"
```

| Phase | Expected PASS | STOP CONDITIONS |
|---|---|---|
| Pre-check | `PASS[M1-PRE]`, exit 0 | `storage.objects` > 0; `aivanta-social` not public=true; other buckets not private; legacy policy missing; replacement already present; policy count ≠ 9; `social_posts`/`social_follows` missing; public tables ≠ 66 |
| Execution | exit 0, `COMMIT` | Any SQL error (wrapper aborts; transaction rolls back Migration 1 automatically); non-zero exit |
| Post-check | `PASS[M1-POST]`, exit 0 | `aivanta-social` not private; other buckets or file size limits changed; legacy policy still present; replacement policy missing or definition mismatch; policy count ≠ 9; any of the 8 unrelated policies missing; `storage.objects` ≠ 0; public tables ≠ 66; public policies ≠ 62 |

After M1 post-check PASS, run the signed URL QA (`docs/wave4-8-signed-url-qa-checklist.md`) on Staging test accounts only. **If QA fails, do not run Migration 2.**

---

## 4. Step 2 — Migration 2: Legacy Billing Baseline (`20261229081000`)

**What it does (additive, idempotent):** creates sequence `public.aivanta_click_prepare_seq`; 6 tables `workspace_subscription_admin_events` (8 cols), `aivanta_payment_orders` (19), `aivanta_payment_provider_transactions` (12), `aivanta_billing_events` (11), `aivanta_payment_reconciliation_incidents` (15), `aivanta_payment_statement_lines` (14); 8 secondary indexes; RLS enabled on all 6; `REVOKE ALL ... FROM PUBLIC, anon, authenticated`; `GRANT ALL ... TO service_role`; 7 `SECURITY DEFINER` RPCs with `search_path = ''`: `aivanta_admin_activate_subscription`, `aivanta_click_cancel_transaction`, `aivanta_click_prepare_transaction`, `aivanta_complete_payment_order`, `aivanta_payme_cancel_transaction`, `aivanta_payme_create_transaction`, `aivanta_payme_perform_transaction`. No `DROP`/`TRUNCATE`/`DELETE`/`UPDATE` on existing tables.

```bash
$PSQL "$STAGING_DB_URL" -f scripts/runbooks/wave4-8/02-m2-precheck.sql;  echo "exit=$?"
$PSQL "$STAGING_DB_URL" -f scripts/runbooks/wave4-8/02-m2-exec.sql;      echo "exit=$?"
$PSQL "$STAGING_DB_URL" -f scripts/runbooks/wave4-8/02-m2-postcheck.sql; echo "exit=$?"
```

| Phase | Expected PASS | STOP CONDITIONS |
|---|---|---|
| Pre-check | `PASS[M2-PRE]`, exit 0 | M1 not complete; any of the 6 tables / sequence already exists; any of the 7 RPC names exists; any of the 8 index names exists; `workspaces`/`workspace_subscriptions` missing; `workspace_subscriptions` ≠ 19 columns; public tables ≠ 66; public functions ≠ 44 |
| Execution | exit 0, `COMMIT` | Any SQL error (atomic rollback of M2) |
| Post-check | `PASS[M2-POST]`, exit 0 | See Section 8 |

Record the row-count snapshot printed by `02-m2-precheck.sql` and compare it with `02-m2-postcheck.sql`.

---

## 5. Step 3 — Migration 3: Distributed Rate Limiter (`20261229082000`)

**What it does (additive, idempotent):** creates `public.rate_limit_buckets` (5 cols, 512-byte key CHECK), index `rate_limit_buckets_reset_at_idx`, `ENABLE` + `FORCE ROW LEVEL SECURITY`, revokes from `PUBLIC, anon, authenticated`, grants `SELECT, INSERT, UPDATE, DELETE` to `service_role`; creates `aivanta_consume_rate_limit(text, integer, bigint, bigint)` and `aivanta_prune_expired_rate_limits(integer)`, both `SECURITY DEFINER` with `search_path = pg_catalog, public`, `service_role`-only EXECUTE.

```bash
$PSQL "$STAGING_DB_URL" -f scripts/runbooks/wave4-8/03-m3-precheck.sql;  echo "exit=$?"
$PSQL "$STAGING_DB_URL" -f scripts/runbooks/wave4-8/03-m3-exec.sql;      echo "exit=$?"
$PSQL "$STAGING_DB_URL" -f scripts/runbooks/wave4-8/03-m3-postcheck.sql; echo "exit=$?"
```

| Phase | Expected PASS | STOP CONDITIONS |
|---|---|---|
| Pre-check | `PASS[M3-PRE]`, exit 0 | M1 or M2 not complete; `rate_limit_buckets` or its reset index exists; rate limiter RPC exists; Cost Guard tables (`workspace_ai_cost_budgets`, `workspace_ai_cost_events`) missing; public tables ≠ 72; public functions ≠ 51 |
| Execution | exit 0, `COMMIT` | Any SQL error (atomic rollback of M3) |
| Post-check | `PASS[M3-POST]`, exit 0 | Table missing or ≠ 5 columns; reset index missing; 512-byte CHECK missing; RLS not enabled AND forced; anon/authenticated/PUBLIC privileges present; service_role privileges missing; RPC missing/duplicated; not SECURITY DEFINER; search_path not pinned; no `clock_timestamp()`; prune lacks `SKIP LOCKED`; anon/authenticated/PUBLIC EXECUTE; service_role EXECUTE missing; public tables ≠ 73; RLS ≠ 73; functions ≠ 53; triggers ≠ 19; Cost Guard missing; `aivanta-social` not private; billing tables missing; `schema_migrations` ≠ 27 |

---

## 6. Mid-flight failure and safe recovery policy

**Global rule: if any migration or check fails, DO NOT proceed to the next migration.** Record the failing script, exit code, and error text (without secrets). Keep the application in its current state; do not retry blindly.

Because each `*-exec.sql` wraps its migration in `BEGIN; ... COMMIT;` with `ON_ERROR_STOP`, an error **inside** a migration aborts that migration's transaction, and closing the session rolls it back. A failed migration therefore normally leaves **no partial objects from that migration**. Confirm this with the matching pre-check before deciding anything.

| Failure point | Immediate action | Verify | Safe recovery path |
|---|---|---|---|
| Preflight / storage gate fails | Do not start M1 | Read the `STOP[00-*]` code | Fix the precondition (e.g., authorized private binary export if objects > 0; role capability). Re-run preflight only after the cause is resolved. |
| M1 fails during execution | Do not run M2 | Re-run `01-m1-precheck.sql` (expect PASS = M1 fully rolled back) or `01-m1-postcheck.sql` | If pre-state intact: diagnose cause (e.g., role ownership), get approval, retry M1 once. If state is mixed: **do not** manually flip bucket flags; restore decision below. |
| M1 committed but post-check or signed URL QA fails | Do not run M2 | `01-m1-postcheck.sql`, QA checklist | Prefer **forward fix** of the client/signed URL path. Reverting the bucket to public would re-expose media and needs explicit approval. |
| M2 fails after M1 succeeded | Do not run M3 | Re-run `02-m2-precheck.sql` | If M2 rolled back cleanly (pre-check PASS), M1 stays in place; diagnose and retry M2 only with approval. If billing objects exist partially or unexpectedly: stop and escalate; do not drop them. |
| M3 fails after M1 + M2 succeeded | Stop | Re-run `03-m3-precheck.sql` | If rolled back cleanly, M1+M2 remain; diagnose and retry M3 only with approval. Rate limiter is additive and unused until callers are wired. |
| Data loss or security regression detected at any point | Stop all activity | Compare with Checkpoint B1 inventory | Restore decision (below), only with explicit approval. |

### Why automatic rollback of Private Storage or Billing is dangerous

- **Private Storage (M1):** an automatic "undo" would set `aivanta-social` back to `public = true` and restore the unrestricted public-read policy, **re-exposing private/draft/followers-only media** to anyone with the URL. It could also race with uploads made after M1.
- **Billing (M2):** an automatic rollback that drops the 6 new tables would **destroy any billing/payment records written after M2** (orders, provider transactions, billing events, reconciliation incidents, statement lines), breaking payment idempotency and audit trails.
- Therefore **no rollback script is provided or authorized**. Any rollback must use only a **verified** path:
  1. **Forward fix** (preferred): keep the new secure state and fix the caller/configuration.
  2. **Checkpoint B1 restore** (`docs/wave4-8-gcm-restore-guide.md`): restores the pre-migration database state, but **loses every write made after the checkpoint** and does not restore external Storage binary files. It must first be rehearsed in isolated PG 17.12 and explicitly approved, and it targets a recovery database first, never overwriting Staging in place without approval.
  3. A dedicated, reviewed, object-specific recovery script — only if written, tested in isolation, and approved separately.

---

## 7. Expected schema diff and rollback limitations

Measured in isolated PostgreSQL 17.12 restored from Checkpoint B1 (Wave 4.8 rehearsal, all 10 scripts exit 0):

| Object class | Baseline (B1) | After M1 | After M2 | After M3 | Notes |
|---|---:|---:|---:|---:|---|
| `public` tables | 66 | 66 | 72 | 73 | +6 billing, +1 `rate_limit_buckets` |
| `public` tables with RLS enabled | 66 | 66 | 72 | 73 | 100% |
| `public` tables with FORCE RLS | 0 | 0 | 0 | 1 | only `rate_limit_buckets` |
| `public` policies | 62 | 62 | 62 | 62 | billing tables are deny-by-default (no policies) |
| `public` functions | 44 | 44 | 51 | 53 | +7 billing RPCs, +2 rate limiter RPCs |
| `public` triggers | 19 | 19 | 19 | 19 | unchanged |
| `public` sequences | 4 | 4 | 5 | 5 | +`aivanta_click_prepare_seq` |
| `public` indexes | 174 | 174 | 194 | 196 | +20 (billing PK/unique/secondary), +2 (rate limiter PK + reset index) |
| `public` constraints | 383 | 383 | 423 | 428 | +40 billing, +5 rate limiter |
| `storage.buckets` | 3 | 3 | 3 | 3 | only `aivanta-social.public` true → false |
| `storage.objects` policies | 9 | 9 | 9 | 9 | 1 policy replaced, 8 unchanged |
| `storage.objects` rows | 0 | 0 | 0 | 0 | preserved |
| `supabase_migrations.schema_migrations` | 27 | 27 | 27 | 27 | **not modified** by manual execution |
| Existing rows (`workspaces` / `workspace_subscriptions` / `ai_provider_model_rates`) | 2 / 2 / 1 | 2 / 2 / 1 | 2 / 2 / 1 | 2 / 2 / 1 | 0 lost |

**Rollback limitations**
- **M1:** technically reversible only by setting `aivanta-social` public again and recreating the public-read policy — this is a **security regression** and is not an approved rollback. Prefer forward fix.
- **M2:** additive; dropping new objects is safe only if they are provably empty and unused, which cannot be guaranteed once traffic resumes. Otherwise Checkpoint B1 restore (with post-checkpoint data loss).
- **M3:** additive and isolated; application callers can be disabled independently. Dropping `rate_limit_buckets` discards counters only, but still requires review and approval.
- **Migration history:** remains 27 rows after manual execution. Whether and how to record the 3 versions is a separate decision; do not fabricate history.

---

## 8. Post-migration Billing verification (after M2, repeated after M3)

`02-m2-postcheck.sql` enforces:
- **Schema:** all 6 tables exist with column counts 8 / 19 / 12 / 11 / 15 / 14; 8 expected indexes present (`aivanta_payment_orders_workspace_created_idx`, `aivanta_payment_orders_provider_tx_unique`, `aivanta_one_pending_payment_per_workspace`, `aivanta_provider_transactions_order_idx`, `aivanta_payment_reconciliation_open_idx`, `aivanta_payment_reconciliation_workspace_idx`, `aivanta_statement_lines_order_idx`, `aivanta_statement_lines_match_idx`); sequence `aivanta_click_prepare_seq` exists.
- **RLS:** enabled on all 6 tables.
- **ACL tables:** `anon` and `authenticated` have no SELECT/INSERT/UPDATE/DELETE; `PUBLIC` has no ACL entry; `service_role` has SELECT/INSERT/UPDATE/DELETE. Sequence: `anon`/`authenticated` no USAGE/SELECT; `service_role` USAGE.
- **RPCs:** exactly one of each of the 7; `prosecdef = true`; `proconfig` contains `search_path=""`; `anon`/`authenticated`/`PUBLIC` cannot EXECUTE; `service_role` can EXECUTE.
- **New tables empty:** each of the 6 tables has 0 rows immediately after first application.
- **Existing data preserved:** row counts of `workspaces`, `workspace_subscriptions`, `workspace_members`, `ai_provider_model_rates`, `payment_webhook_events`, `workspace_billing_notifications` are printed for comparison with the pre-check snapshot (Checkpoint B1 baseline: 2 / 2 / 1 / 1 / 0 / 0).
- **Inventory:** public tables 72, RLS 72, functions 51, triggers 19, public policies 62, `aivanta-social` private, `schema_migrations` 27.

---

## 9. Isolated rehearsal evidence (Wave 4.8)

All rehearsal was performed only in disposable local PostgreSQL 17.12 (`/tmp/wave48-pg-*`, Unix socket only, destroyed afterwards), restored from the AES-256-GCM Checkpoint B1 container:
- GCM decrypt: plaintext dump SHA-256 `42833f076cb8f7df3276e84dad363a703b6addbb1fc8c8e7139d40de6b6ac95a`, roles SHA-256 `956dbac2cb19eb15e859813833a74f04671883b13a7e278377ffc38f9e4b6ea2` — match manifest.
- Sequential run of all 10 scripts: **10/10 exit 0**.
- Negative gate: one dummy row inserted into `storage.objects` in the disposable DB → `00-preflight-and-storage-gate.sql` exit 3 (`STOP[00-G4]`) and `01-m1-precheck.sql` exit 3 (`STOP[M1-PRE-1]`).
- Out-of-order guard: `02-m2-precheck.sql` before M1 → exit 3 (`STOP[M2-PRE-1]`).
- Idempotent re-run of the three exec wrappers on the migrated isolated DB → exit 0, post-check still PASS.

See `docs/wave4-8-operator-checklist.md` for the sign-off sheet.
