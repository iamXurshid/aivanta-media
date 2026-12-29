# Wave 5.4 — Staging migration preflight

Date: 2026-12-29 (Asia/Tashkent). Base: production `main` `3f91da71deeeacc2a3d9d6b9b88515d088444b1d` (unchanged).

**Nothing in this document has been executed.** No migration was applied to Staging or Production, no database was written, no PR was merged, nothing was deployed, and no environment variable was changed. All Staging and Production checks below were read-only (`BEGIN READ ONLY … ROLLBACK`, SELECT only). Migration tests ran only on local throwaway PostgreSQL 17 databases.

Each migration needs its **own separate explicit approval** from the owner. Approval of one does not approve the next. Phase B (Staging reconciliation M1–M3) approval is still pending.

## 0. Read-only baseline (2026-12-29)

### Staging `avzwtwbwzbzsbaknpoxm`

| Check | Result |
|---|---|
| `aivanta-social` bucket | `public = true` (still exposed) |
| storage objects (all buckets) | 0 |
| storage policies | 9; SELECT policy is the legacy `"social media is publicly readable"` (anon + authenticated, whole bucket) |
| `"social media follows post visibility"` policy | absent, so old M1 `20261229080000` is not applied |
| `social_posts` | RLS enabled; SELECT policy = published+public OR author OR (published+followers AND follower). 0 rows |
| Phase B M2 `20261229081000` | not applied (none of its 6 tables / sequence exist) |
| Phase B M3 `20261229082000` | not applied (`rate_limit_buckets` absent) |
| Superadmin `20261228010000` | not applied (0 of `user_presence`, `super_admin_audit_logs`, `super_admin_auth_attempts`, `platform_operational_expenses` exist) |
| `supabase_migrations.schema_migrations` | 27 rows; no `20261229*` version recorded |
| `aivanta_release_usage` | **already accepts `monthly_ai_requests`**; body md5 `0d09427747adf714c7a0d6fbc872a272` = body of Wave 4.1 `20261228060000_wave4_p0_cost_guard_and_billing_lifecycle.sql` (not on `main`, not recorded in Staging history). It does **not** match `202612220006`. |
| auth users / verified TOTP factors | 1 / 0 |

### Production `jmeiqyktdzbrcbbrbdtl`

| Check | Result |
|---|---|
| `aivanta_release_usage` | body md5 `bf75415c0e3ec7d046a92bd5f835c72f` = `202612220006` (no `monthly_ai_requests`). ACL `{postgres=X/postgres,service_role=X/postgres}` |

### Staging authority (login used by `$STAGING_SUPABASE_DB_PASSWORD`)

| Item | Result |
|---|---|
| `current_user` / `session_user` | `postgres` / `postgres` |
| superuser | no (`rolsuper = f`); `rolbypassrls = t`, `rolcreaterole = t`, `rolcreatedb = t` |
| memberships | anon, authenticated, authenticator, service_role, supabase_privileged_role, pg_monitor, pg_read_all_data, pg_signal_backend, pg_create_subscription |
| member of `supabase_storage_admin` | no |
| `storage.objects`, `storage.buckets` owner | `supabase_storage_admin` |
| `has_table_privilege` on `storage.buckets` | SELECT, INSERT, UPDATE, DELETE, TRIGGER = true |
| `has_table_privilege` on `storage.objects` | SELECT, INSERT, UPDATE, DELETE, TRIGGER = true |
| policy DDL on `storage.objects` | allowed through supautils: `supautils.policy_grants` lists `storage.objects` and `storage.buckets` for `postgres` |
| supautils | present, version 4.0.1, `session_preload_libraries = supautils` |
| `supabase_storage_admin` USAGE on schema `auth` | false (why old M1 fails; the Wave 5.3 revision does not reference `auth`) |
| `schema_migrations` | owner `postgres`; INSERT and SELECT = true |
| `aivanta_release_usage` EXECUTE | anon false, authenticated false, service_role true |

Privilege checks show the login *should* be able to run the storage migration. Whether hosted supautils accepts the new policy is **NOT TESTED** until an approved apply; the local supautils 4.0.1 simulation passed 18/18. No DDL was attempted.

## 1. Common rules for every apply

1. Separate explicit owner approval for that one migration, naming the environment (Staging).
2. Take the backup below first and verify it decrypts/restores into a local throwaway PostgreSQL 17.
3. Apply with `psql` as `postgres` in **one transaction**, with `ON_ERROR_STOP=1`:
   ```
   psql -X -v ON_ERROR_STOP=1 -1 -f <migration file>
   ```
   `-1` wraps the file in a single transaction, so any error rolls everything back.
4. **Do not use `supabase db push`.** It would try to apply every local migration missing from history, including unapproved Phase B files.
5. **Do not fabricate migration history.** Record only the migration that was actually executed, in the same approved transaction, with its real file version and name:
   ```sql
   insert into supabase_migrations.schema_migrations (version, name)
   values ('<file version>', '<file name>');
   ```
   Do not insert rows for migrations that were not run, and do not rename versions to match history. If the owner prefers not to record history, skip the insert and note it in the execution log.
6. Run the verification queries read-only. If any fails, stop and ask the owner before any rollback.
7. Backups go to `/workspace/aivanta-staging-backups/`, encrypted (AES-256-GCM, key kept outside the repo), mode 600, **never committed**.

---

## 2. Migration A — Storage `20261229100000_social_media_private_storage.sql` (Staging only)

Source: branch `fix/wave5-3-social-storage-privacy` `29f3e422`.
SHA-256 migration `35d53d20a64d271615b234ddce18785e3e364fe32cc193681434428013f6ace8`, rollback `7e4bdb3779d64f038e9266befbd5e17a9cec8ea4761fa783c0525b823782c3ed`.

**Never apply to Production.** Production already has a private bucket and the `20261226050829` policy.

### Dependencies
- Replaces old Phase B M1 `20261229080000_reconcile_staging_social_private_storage.sql`. Apply only one of them. Old M1 fails with `permission denied for schema auth` (reproduced locally).
- Phase B M2 and M3 are not applied and are not required by this migration. M2's own precheck requires M1 to be complete (bucket private + visibility policy), so this migration would satisfy that precondition for M2 later. M2/M3 still need their own approval.

### Preconditions
- Owner approval for this migration on Staging.
- Baseline still matches section 0: bucket public, 0 objects, 9 policies, legacy public SELECT policy present, visibility policy absent.
- Migration file SHA-256 matches the value above.
- Local simulation `scripts/test-wave5-3-storage-privacy-migration.js` 18/18 and `scripts/test-wave5-3-social-media-privacy.js` 13/13 (both re-run PASS in Wave 5.4).

### Backup
1. `pg_dump` of `storage.buckets` and `storage.objects` (schema + data), plus the `storage.objects` policy definitions (`pg_policies` rows for schema `storage`) to `/workspace/aivanta-staging-backups/wave5-4-storage-<timestamp>`.
2. Save the current bucket row and policy list as text for comparison.
3. Encrypt with AES-256-GCM, `chmod 600`, verify by decrypting into a local throwaway DB. Do not commit.

### Apply
`psql -X -v ON_ERROR_STOP=1 -1 -f supabase/migrations/20261229100000_social_media_private_storage.sql` as `postgres` on Staging, plus the history insert for `20261229100000` only if approved.

### Verification (read-only)
```sql
select public from storage.buckets where id = 'aivanta-social';            -- expect false
select policyname, cmd, roles::text, qual from pg_policies
 where schemaname = 'storage' and tablename = 'objects' order by policyname; -- expect 9 rows; legacy public SELECT gone; "social media follows post visibility" present
select count(*) from storage.objects;                                     -- expect 0 (unchanged)
```
Then, with a dedicated QA user only (no real publishing): anon cannot list the bucket; Everyone media readable; Followers media only for followers; Only me only for the author; pending uploads readable by nobody. Hosted runtime visibility is **NOT TESTED** until then.

### Rollback
> **WARNING: the storage rollback makes `aivanta-social` PUBLIC again and restores `"social media is publicly readable"` for anon and authenticated over the whole bucket. It re-opens the exposure of Followers and Only me media. Use it only to undo a failed rollout, only with separate explicit owner approval, and NEVER on Production.**

File: `supabase/rollback/rollback_20261229100000_social_media_private_storage.sql`, `psql -1` in one transaction. The local simulation confirmed rollback restores `public=true`, legacy policy present, 9 policies, and anon can list all objects again.

### Go / no-go
- GO: approval given, backup verified, baseline unchanged, file hash matches.
- NO-GO: baseline differs, backup cannot be verified, approval missing, or target is Production.
- After apply: NO-GO for the next migration until verification passes.

---

## 3. Migration B — AI quota `20261229090000_release_monthly_ai_requests.sql`

Source: branch `fix/wave5-3-ai-quota-release` `5e4f6071`.
SHA-256 migration `ef5edd9da6fb028750be0d6c41cf8ea97888429046dfcda6b9c99ba4c426fbcd`, rollback `57af78419c3be50b3ebc09f3ff651d4b39d1d97b08ba2167302831377140a0a0`.

### Important finding
Staging `aivanta_release_usage` **already releases `monthly_ai_requests`**. Its body is identical to Wave 4.1 `20261228060000` (not on `main`, not in Staging history). So on Staging this migration is effectively a no-op redefinition (same allow-list, same security, same grants; only formatting differs). Production still has the `202612220006` body and still has the bug.

Consequence: the repository rollback restores `202612220006`, which on **Staging would remove `monthly_ai_requests` support and reintroduce the bug**. The Staging rollback target must be the current Staging definition, not `202612220006`.

### Preconditions
- Storage migration verified, or owner explicitly allows this one independently (they are independent objects).
- Owner approval for this migration on Staging.
- Re-read `pg_get_functiondef` and confirm the body md5 is still `0d09427747adf714c7a0d6fbc872a272`.
- Local SQL test re-run in Wave 5.4: 37/37 PASS, including concurrent double release.

### Backup
Save `pg_get_functiondef('public.aivanta_release_usage(uuid,text,text)'::regprocedure)`, `proacl`, `proconfig`, and owner to an encrypted file in `/workspace/aivanta-staging-backups/`. This saved definition is the Staging rollback target.

### Apply
`psql -X -v ON_ERROR_STOP=1 -1 -f supabase/migrations/20261229090000_release_monthly_ai_requests.sql` as `postgres`. History row for `20261229090000` only if approved.

### Verification (read-only)
```sql
select pg_get_functiondef('public.aivanta_release_usage(uuid,text,text)'::regprocedure); -- allow-list contains monthly_ai_requests
select prosecdef, proconfig, proacl from pg_proc
 where oid = 'public.aivanta_release_usage(uuid,text,text)'::regprocedure;             -- true, search_path="", {postgres=X/postgres,service_role=X/postgres}
select has_function_privilege('anon','public.aivanta_release_usage(uuid,text,text)','EXECUTE'),
       has_function_privilege('authenticated','public.aivanta_release_usage(uuid,text,text)','EXECUTE'),
       has_function_privilege('service_role','public.aivanta_release_usage(uuid,text,text)','EXECUTE'); -- f, f, t
select count(*) from pg_proc where proname = 'aivanta_release_usage';                  -- 1
```
A functional release test writes rows, so it stays NOT TESTED on Staging unless the owner approves a QA write.

### Rollback
- Staging: restore the saved pre-apply definition (Wave 4.1 body). **Do not run the repository rollback on Staging**, because it restores `202612220006` and removes `monthly_ai_requests`.
- Production (later, separate approval): the repository rollback matches Production's current definition.

### Go / no-go
- GO: approval given, backup of current definition saved, md5 unchanged.
- NO-GO: definition changed since this preflight, or the plan would use the repository rollback on Staging.

---

## 4. Migration C — Superadmin `20261228010000_super_admin_control_center.sql`

Source: PR #324 branch `feat/super-admin-control-center`, head `01cb7264` (draft).
SHA-256 `ef8e268f7b03e9b9a34fb50cb9884706fd613a399311c434b20324b5f6ed5f17`.
Creates `user_presence`, `super_admin_audit_logs`, `super_admin_auth_attempts`, `platform_operational_expenses`, with RLS and grants. No rollback file exists in the repository.

### Preconditions
- Owner approval for this migration on Staging.
- None of the 4 tables exist (confirmed read-only).
- Owner has enrolled TOTP **before** any deploy that enables the superadmin login (see section 5). Staging currently has 0 verified TOTP factors.
- `SUPER_ADMIN_EMAIL` is set in the Staging function scope before enabling login. After commit `01cb7264` an unset value authorizes nobody. Setting env vars needs separate approval; none was set.

### Backup
Full schema-only dump of `public` plus the Checkpoint B1 style encrypted full dump to `/workspace/aivanta-staging-backups/`. Record that the 4 tables are absent.

### Apply
`psql -X -v ON_ERROR_STOP=1 -1 -f supabase/migrations/20261228010000_super_admin_control_center.sql` as `postgres`. History row for `20261228010000` only if approved.

### Verification (read-only)
```sql
select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relname in ('user_presence','super_admin_audit_logs','super_admin_auth_attempts','platform_operational_expenses'); -- 4 rows, RLS true
select table_name, grantee, privilege_type from information_schema.role_table_grants
 where table_schema = 'public' and table_name in ('user_presence','super_admin_audit_logs','super_admin_auth_attempts','platform_operational_expenses')
   and grantee in ('anon','authenticated','service_role') order by 1, 2, 3;  -- no anon; audit log service_role only SELECT/INSERT
select policyname, cmd, qual, with_check from pg_policies where tablename = 'user_presence';
```

### Rollback
No repository rollback. A rollback would drop the 4 new tables and is only safe while they are empty; dropping non-empty tables deletes audit data and needs separate approval. Preferred rollback is to leave the tables and disable the superadmin functions by deploy/env, which also needs approval.

### Go / no-go
- GO: approval given, backup verified, tables absent, TOTP enrollment plan agreed.
- NO-GO: any table already exists with a different shape, or owner TOTP enrollment is not planned before deploy.

---

## 5. Superadmin security plan (documentation)

### TOTP bootstrap risk
Until the owner has a verified TOTP factor, a password-only owner session can call `mfa_enroll`. Anyone who knows the owner password could enroll their own authenticator first. Staging has 0 TOTP factors today.

### Safe owner enrollment procedure
1. Before any deploy that enables superadmin, the owner enrolls TOTP personally, in a private session, from a trusted device.
2. Preferred: enroll directly in the Supabase Dashboard (Authentication → Users → owner → factors) or through the app during a short, owner-controlled window, then immediately verify the factor.
3. Optional hardening: a one-time gate `SUPER_ADMIN_MFA_BOOTSTRAP_ALLOWED`. Enrollment is allowed only when the flag is `true`, the owner has no verified factor, and the request comes from the owner's freshly authenticated session. After the first verified factor the server refuses further enrollment (already returns 409 `MFA_ALREADY_ENROLLED`), and the flag is set back to off. Not implemented.
4. After enrollment, check in the Supabase Dashboard that exactly one verified TOTP factor exists for the owner and that it was created at the expected time.
5. Store recovery: keep the TOTP secret or a backup authenticator offline; Supabase has no built-in recovery codes, so a second enrolled factor on a backup device is the practical backup. Removing a lost factor is a Dashboard action by the owner.
6. Only after steps 1–5 deploy superadmin.

### `SUPER_ADMIN_EMAIL`
Commit `01cb7264` on PR #324 removes the hardcoded default owner email. If `SUPER_ADMIN_EMAIL` is unset or blank, nobody is authorized. Before deploy, the owner must set `SUPER_ADMIN_EMAIL` only in the Production and Staging function scopes (not Deploy Previews unless intended). Not done; env changes need approval.

### Real MFA login QA (Staging only, owner present)
1. Owner logs in with password: expect pending MFA, no admin data.
2. Owner enters correct TOTP: expect aal2 and dashboard access.
3. Wrong TOTP: denied; repeated failures rate-limited.
4. Normal user with password: denied, no enrollment.
5. Expired or too-old session: 401, sign in again.
6. Owner session without aal2 calling the API: 403 `MFA_REQUIRED`.
7. Audit log contains login and MFA events without secrets.
Real MFA login is **NOT TESTED**.

### Three read queries (fixed in `01cb7264`)
Columns checked read-only against Production (and Staging for the two tables that exist there):

| Query | Wrong columns | Real columns | Fix |
|---|---|---|---|
| `marketing_publications` | `scheduled_for`, `error_message` | `scheduled_at`, `last_error_message` | aliases `scheduled_for:scheduled_at`, `error_message:last_error_message` |
| `workspace_subscription_admin_events` | `action` | `actor_user_id`, `payment_reference`, `period_start`, `period_end` | select those instead of `action` |
| `video_generation_batches` | `workspace_id` | `client_id` | alias `workspace_id:client_id` |

`workspace_subscription_admin_events` does not exist on Staging (Phase B M2 not applied), so that overview list stays empty on Staging until M2.

Separate observation, not changed: `video_batches_pending` counts statuses `queued`, `processing`, `rendering`, but the table check constraint allows `queued`, `running`, `paused`, `completed`, `failed`. Running batches are not counted as pending.
