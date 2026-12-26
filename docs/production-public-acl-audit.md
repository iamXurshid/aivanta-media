# Production public-schema ACL audit

This is a **read-only inventory**, not a remediation migration.

## Run

Execute `scripts/audit-public-acl.sql` in the Supabase SQL Editor against the intended project. The query returns:
- owner-scoped default ACL entries for `public`;
- effective global `PUBLIC EXECUTE` defaults for newly created functions (including PostgreSQL's built-in default when no global override row exists);
- effective table privileges for `anon`, `authenticated`, and `service_role`;
- effective sequence privileges;
- explicit column-level grants;
- function EXECUTE privileges and SECURITY DEFINER/search_path metadata;
- whether the current SQL connection is a member of `supabase_admin`.

The query is SELECT-only. It does not alter grants, RLS policies, data, functions, or migration history.

## Production findings recorded 2026-12-25

- Both `postgres` and `supabase_admin` have public-schema defaults that broadly grant client roles table, sequence, and function privileges. PostgreSQL's built-in global function default also grants `PUBLIC EXECUTE`; a schema-level revoke cannot remove that global default.
- Production is PostgreSQL 17.12. A read-only ownership/extension-dependency inventory returned zero `public` objects owned by `supabase_admin`; installed extensions are in `extensions`, `vault`, or `pg_catalog`, not `public`. Keep future extensions out of `public`.
- Supabase documents that `postgres` cannot change `supabase_admin` defaults or become a member of that internal role. The supported mitigation is to control `postgres` defaults and keep extension-owned objects out of `public`: https://supabase.com/kb/troubleshooting/cant-change-the-default-privileges-of-supabase_admin-in-the-public-schema-448af9
- The current migration connection is `postgres` and is not a member of `supabase_admin`; a migration cannot assume it can modify defaults owned by that role.
- The 25 RLS-enabled tables with no policies were verified to have no effective table privileges for `anon` or `authenticated`; keep them backend-only.
- `social_posts.media_thumbnail_url` has an intentional authenticated column-level INSERT/UPDATE path used by `social.js`. Preserve it while removing anon table-level DML.
- Sequence access needs an explicit allowlist: `audit_events_id_seq` and `marketing_publication_attempts_id_seq` are backend-only; `social_recommendation_events_id_seq` may be required for an authenticated insert path; `aivanta_click_prepare_seq` has no table dependency or current source/function reference and remains unresolved.

## Safety requirements before remediation

1. Re-run the audit against the exact target immediately before and after any proposed migration.
2. Test the migration against a disposable PostgreSQL database using the same owner roles and ACL shape.
3. Do not attempt to alter `supabase_admin` defaults from `postgres`; Supabase reserves that internal role. Keep extensions installed in `extensions` or their dedicated schema, never `public`.
4. Keep existing-table grant changes explicit and table/column/sequence-specific. Do not blanket-revoke client grants.
5. Verify real anonymous and authenticated PostgREST paths, including social post insert/update of `media_thumbnail_url`, before production rollout.
6. Do not touch the unmatched production token-backup migration or its data as part of this ACL work.

No production grants or data are changed by this audit artifact.
