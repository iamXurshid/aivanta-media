# AIVANTA DB governance — migration reconciliation

Read-only tooling. Nothing here connects with write access, applies, repairs or rewrites migration history.

## Files

- `export-snapshot.sql` — SELECT-only export of schema metadata inside `BEGIN READ ONLY ... ROLLBACK`:
  `supabase_migrations.schema_migrations` (version, name, md5 of stored statements, raw and normalized),
  tables + RLS flags, columns, indexes, functions (`md5(pg_get_functiondef)`, raw and normalized, SECURITY DEFINER, EXECUTE grants),
  `pg_policies`, `storage.buckets`, storage policies. No row data.
- `export-snapshot.js` — prints that SQL (`--print-sql`), runs it via `psql` (`--psql`, connection from PG* env vars),
  or converts a saved MCP `execute_sql` result (`--from-mcp`) / psql output (`--from-psql`) into a snapshot JSON.
  Refuses to write a snapshot that looks like it contains a secret.
- `reconcile-migrations.js` — compares repo migrations (a directory plus optional `--git-ref` branches) with snapshots.
  Detects duplicate versions, 12-digit versions, repo-only / environment-only migrations, version mismatches
  (matched by version, normalized name, exact SQL md5, normalized SQL md5), duplicate history records, stored SQL differences,
  schema drift (tables, columns, indexes, RLS flags), function drift, RLS policy drift (initplan wrapping separated),
  storage bucket and storage policy drift. Writes `<prefix>.json`, `.md`, `.csv`.
  `--search-all-refs` traces environment-only records to files that exist on other git branches.
  `--fixtures` runs on bundled fixtures only (CI-safe, offline).
- `check-migration-naming.js` + `migration-naming-baseline.json` — naming policy for new migrations.
- `fixtures/` — synthetic repo + snapshots used by tests.
- `../test-db-governance-reconcile.js` — unit tests.

## Usage

```bash
node scripts/db-governance/export-snapshot.js --print-sql > export.sql
# run export.sql read-only (psql or Supabase MCP execute_sql), then:
node scripts/db-governance/export-snapshot.js --from-mcp mcp.txt --environment production --project-ref <ref> --out production.json

node scripts/db-governance/reconcile-migrations.js \
  --migrations supabase/migrations \
  --git-ref origin/feat/content-operations-center \
  --snapshot production=production.json --snapshot staging=staging.json \
  --search-all-refs --out-dir db-governance-out

node scripts/db-governance/check-migration-naming.js
node scripts/test-db-governance-reconcile.js
```

## Naming policy

- New migration files: `YYYYMMDDHHMMSS_lower_snake_case.sql`, unique, later than every existing version.
- Historical files in the baseline (including 12-digit names and the duplicate versions 202612150003 and 202612160001) are never renamed.
- A changed historical file is a warning only.
