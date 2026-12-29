# Wave 5.4 — Migration Execution Log

Date: 2026-12-29 (Asia/Tashkent, UTC+5)  
Owner approval: explicit approval of all 12 Wave 5.4 items at 2026-12-29 10:06 UTC+5.  
Production `main`: `3f91da71deeeacc2a3d9d6b9b88515d088444b1d` (untouched; no PR merged, no deploy triggered).

## Summary

| Step | Target | Operation | Status | Verification |
|---|---|---|---|---|
| 1 | Staging (`avzwtwbwzbzsbaknpoxm`) | Baseline read-only check & AES-256-GCM backups | **DONE** | 5 `.gcm` artifacts, mode `0600`, round-trip decrypt SHA-256 PASS |
| 2 | Staging | Storage `20261229100000_social_media_private_storage.sql` (`29f3e422`) | **DONE** | `aivanta-social.public = false`, 9 policies, legacy public SELECT removed, `social media follows post visibility` present, `objects = 0`, anon visible = 0 |
| 3a | Staging | Phase B M2 `20261229081000_reconcile_staging_legacy_billing_baseline.sql` (`4240bafe`) | **DONE** | `PASS[M2-PRE]`, `PASS[M2-POST]`: 6 tables + 1 sequence + 7 RPCs, RLS enabled, anon/authenticated denied, service_role allowed, existing row counts unchanged |
| 3b | Staging | Phase B M3 `20261229082000_wave4_rate_limiter_hardening.sql` (`443db66d`) | **DONE** | `PASS[M3-PRE]`, `PASS[M3-POST]`: `rate_limit_buckets` + index, FORCE RLS, 2 SECURITY DEFINER RPCs, ACLs verified |
| 4 | Staging | AI quota `20261229090000_release_monthly_ai_requests.sql` (`5e4f6071`) | **DONE** | `has_monthly_ai_requests = true`, `prosecdef = true`, `search_path = ""`, `proacl = {postgres=X/postgres,service_role=X/postgres}`, rolled-back functional test PASS (first release `units=1`, second release idempotent `released=false`) |
| 5 | Staging | Superadmin `20261228010000_super_admin_control_center.sql` (`01cb7264`) | **DONE** | 4/4 tables created with RLS enabled; anon has 0 privileges; authenticated has SELECT/INSERT/UPDATE only on `user_presence` (no DELETE/TRUNCATE) and 0 privileges on admin tables; `service_role` on `super_admin_audit_logs` has SELECT/INSERT only (immutable); 3 `user_presence` RLS policies with `workspace_members` check |
| 6 | Production (`jmeiqyktdzbrcbbrbdtl`) | AI quota `release_monthly_ai_requests` (`20261229090000` SQL) | **DONE** | Pre-apply backup encrypted (body md5 `bf75415c0e3ec7d046a92bd5f835c72f`); applied via Supabase connector; post-apply `new_md5 = 2bbc264984c410d886e1d7af16291fcb`, `has_monthly_ai_requests = true`, `proacl = {postgres=X/postgres,service_role=X/postgres}`, anon/auth EXECUTE false, service_role true, zero customer rows touched |
| 7 | Netlify (`adef6d84-396f-4fcf-900c-7dbf594f539c`) | Set `SUPER_ADMIN_EMAIL` (Functions scope: production, deploy-preview, branch-deploy) | **BLOCKED** | Netlify connector `manage-env-vars` returned HTTP `403` (value: owner email from previous code default, not printed) |

## Encrypted Backups (outside Git)

Directory: `/workspace/aivanta-staging-backups/wave5-4-20261229050844/` (mode `0700`, files mode `0600`, AES-256-GCM `AGCM` container, key outside repo):
- `staging-aivanta_release_usage.sql.gcm` (Staging pre-apply Wave 4.1 definition — Staging rollback target)
- `staging-baseline-metadata.txt.gcm` (buckets, `storage.objects` policies, `aivanta_release_usage` metadata, `schema_migrations`)
- `staging-public-storage-mig.dump.gcm` (custom `pg_dump` of `public`, `storage`, `supabase_migrations`)
- `staging-public-schema.sql.gcm` (schema-only `pg_dump` of `public`)
- `staging-storage-tables.sql.gcm` (`storage.buckets` and `storage.objects`)
- `prod-aivanta_release_usage.sql.gcm` (Production pre-apply `202612220006` definition, body md5 `bf75415c0e3ec7d046a92bd5f835c72f`)

All 6 files passed immediate decrypt round-trip SHA-256 verification.

## `supabase_migrations.schema_migrations` Rows Added

### Staging (27 -> 32)
- `20261229100000` | `social_media_private_storage`
- `20261229081000` | `reconcile_staging_legacy_billing_baseline`
- `20261229082000` | `wave4_rate_limiter_hardening`
- `20261229090000` | `release_monthly_ai_requests`
- `20261228010000` | `super_admin_control_center`

### Production (+1)
- `20261229051439` | `release_monthly_ai_requests`

## Final Database State

- **Staging:** `aivanta-social` `public = false`; `storage.objects` policies = `9`; `public` tables = `77` (RLS enabled = `77/77`); `schema_migrations` = `32`.
- **Production:** `public.aivanta_release_usage(uuid,text,text)` updated only; `prosecdef = true`, `search_path = ""`, `proacl = {postgres=X/postgres,service_role=X/postgres}`, `monthly_ai_requests` in allow-list, `proc_count = 1`.

## Remaining Items

1. Set `SUPER_ADMIN_EMAIL` in Netlify Dashboard (Functions scope for Production, Deploy Previews, Branch Deploys) with the owner email from the previous code default — blocked via connector (HTTP 403).
2. Owner TOTP enrollment on Staging (and Production before enabling superadmin deploy), followed by live MFA login QA on Staging with the owner present.
3. Submit / validate the 9 Wave 5 draft PRs (CI & Deploy Preview) and decide on merges separately.
