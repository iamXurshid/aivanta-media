#!/usr/bin/env bash
set -euo pipefail

# PostgreSQL 17 regression test for 20261226100000_restrict_public_default_acls.sql
# Verifies:
#   1. Pre-migration: new public table/sequence/function created by postgres inherits anon/authenticated/PUBLIC privileges
#   2. Post-migration: new public table/sequence/function grants ZERO privileges to anon, authenticated, and PUBLIC
#   3. Existing table/column grants and service_role + storage defaults remain untouched
#   4. Idempotency: applying the migration twice succeeds cleanly with identical pg_default_acl state
#   5. Rollback: applying rollback_20261226100000_restrict_public_default_acls.sql cleanly restores pre-migration defaults

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MIGRATION="${ROOT_DIR}/supabase/migrations/20261226100000_restrict_public_default_acls.sql"
ROLLBACK="${ROOT_DIR}/supabase/rollback/rollback_20261226100000_restrict_public_default_acls.sql"

PGHOST="${PGHOST:-localhost}"
PGPORT="${PGPORT:-5432}"
PGUSER="${PGUSER:-postgres}"
PGDATABASE="${PGDATABASE:-postgres}"

echo "=== Running pg_default_acl least-privilege regression test (PG17) ==="
psql -h "${PGHOST}" -p "${PGPORT}" -U "${PGUSER}" -d "${PGDATABASE}" -v ON_ERROR_STOP=1 <<SQL
BEGIN;

-- Create disposable roles & schema matching Supabase production inventory
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END
\$\$;

CREATE SCHEMA IF NOT EXISTS storage;

-- Seed pre-migration defaults matching Production (jmeiqyktdzbrcbbrbdtl) and Staging (avzwtwbwzbzsbaknpoxm)
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA storage
  GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA storage
  GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA storage
  GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;

-- 1. PRE-MIGRATION PROOF: verify objects created BEFORE migration inherit broad client privileges
CREATE TABLE public.pre_mig_table (id bigint);
CREATE SEQUENCE public.pre_mig_seq;
CREATE FUNCTION public.pre_mig_fn() RETURNS integer LANGUAGE sql AS 'SELECT 1';

DO \$\$
BEGIN
  IF NOT (
    has_table_privilege('anon', 'public.pre_mig_table', 'SELECT') AND
    has_table_privilege('anon', 'public.pre_mig_table', 'INSERT') AND
    has_table_privilege('anon', 'public.pre_mig_table', 'UPDATE') AND
    has_table_privilege('anon', 'public.pre_mig_table', 'DELETE') AND
    has_table_privilege('anon', 'public.pre_mig_table', 'TRUNCATE') AND
    has_table_privilege('authenticated', 'public.pre_mig_table', 'TRUNCATE')
  ) THEN
    RAISE EXCEPTION 'FAIL [pre-migration]: expected pre_mig_table to inherit anon/authenticated privileges';
  END IF;

  IF NOT (
    has_sequence_privilege('anon', 'public.pre_mig_seq', 'USAGE') AND
    has_sequence_privilege('authenticated', 'public.pre_mig_seq', 'UPDATE')
  ) THEN
    RAISE EXCEPTION 'FAIL [pre-migration]: expected pre_mig_seq to inherit anon/authenticated privileges';
  END IF;

  IF NOT (
    has_function_privilege('anon', 'public.pre_mig_fn()', 'EXECUTE') AND
    has_function_privilege('authenticated', 'public.pre_mig_fn()', 'EXECUTE') AND
    has_function_privilege('public', 'public.pre_mig_fn()', 'EXECUTE')
  ) THEN
    RAISE EXCEPTION 'FAIL [pre-migration]: expected pre_mig_fn to inherit anon/authenticated/PUBLIC EXECUTE';
  END IF;
  RAISE NOTICE 'PASS [1/5]: Pre-migration inheritance confirmed (tables, sequences, functions)';
END
\$\$;

-- Existing object fixture with explicit least-privilege grants (must survive migration)
CREATE TABLE public.existing_social_fixture (id bigint, media_thumbnail_url text);
REVOKE ALL ON public.existing_social_fixture FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.existing_social_fixture TO anon, authenticated;
GRANT INSERT (media_thumbnail_url), UPDATE (media_thumbnail_url) ON public.existing_social_fixture TO authenticated;

-- 2. APPLY MIGRATION (1st pass)
\i ${MIGRATION}

CREATE TABLE public.post_mig_table (id bigint);
CREATE SEQUENCE public.post_mig_seq;
CREATE FUNCTION public.post_mig_fn() RETURNS integer LANGUAGE sql AS 'SELECT 2';
CREATE TABLE storage.post_mig_storage_table (id bigint);
CREATE SEQUENCE storage.post_mig_storage_seq;
CREATE FUNCTION storage.post_mig_storage_fn() RETURNS integer LANGUAGE sql AS 'SELECT 3';

DO \$\$
DECLARE
  r text;
  p text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'public'] LOOP
    FOREACH p IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] LOOP
      IF has_table_privilege(r, 'public.post_mig_table', p) THEN
        RAISE EXCEPTION 'FAIL [post-migration]: role % unexpectedly has % on public.post_mig_table', r, p;
      END IF;
    END LOOP;
    FOREACH p IN ARRAY ARRAY['USAGE', 'SELECT', 'UPDATE'] LOOP
      IF has_sequence_privilege(r, 'public.post_mig_seq', p) THEN
        RAISE EXCEPTION 'FAIL [post-migration]: role % unexpectedly has % on public.post_mig_seq', r, p;
      END IF;
    END LOOP;
    IF has_function_privilege(r, 'public.post_mig_fn()', 'EXECUTE') THEN
      RAISE EXCEPTION 'FAIL [post-migration]: role % unexpectedly has EXECUTE on public.post_mig_fn()', r;
    END IF;
  END LOOP;

  -- Verify service_role retains defaults on future public objects
  IF NOT (
    has_table_privilege('service_role', 'public.post_mig_table', 'SELECT') AND
    has_table_privilege('service_role', 'public.post_mig_table', 'INSERT') AND
    has_sequence_privilege('service_role', 'public.post_mig_seq', 'USAGE') AND
    has_function_privilege('service_role', 'public.post_mig_fn()', 'EXECUTE')
  ) THEN
    RAISE EXCEPTION 'FAIL [post-migration]: service_role lost default privileges on future public objects';
  END IF;

  -- Verify storage defaults were not broken
  IF NOT (
    has_table_privilege('anon', 'storage.post_mig_storage_table', 'SELECT') AND
    has_sequence_privilege('authenticated', 'storage.post_mig_storage_seq', 'USAGE') AND
    has_function_privilege('anon', 'storage.post_mig_storage_fn()', 'EXECUTE')
  ) THEN
    RAISE EXCEPTION 'FAIL [post-migration]: storage schema defaults changed unexpectedly';
  END IF;

  -- Verify existing object grants are untouched
  IF NOT (
    has_table_privilege('anon', 'public.existing_social_fixture', 'SELECT') AND
    has_table_privilege('authenticated', 'public.existing_social_fixture', 'SELECT') AND
    has_column_privilege('authenticated', 'public.existing_social_fixture', 'media_thumbnail_url', 'INSERT') AND
    has_column_privilege('authenticated', 'public.existing_social_fixture', 'media_thumbnail_url', 'UPDATE')
  ) THEN
    RAISE EXCEPTION 'FAIL [post-migration]: existing object grants were altered';
  END IF;
  RAISE NOTICE 'PASS [2/5]: Post-migration least-privilege verified (zero anon/authenticated/PUBLIC grants on future public objects)';
  RAISE NOTICE 'PASS [3/5]: Existing objects, service_role, and storage defaults preserved';
END
\$\$;

-- 4. IDEMPOTENCY PROOF: apply migration a 2nd time and verify identical behavior
\i ${MIGRATION}

CREATE TABLE public.post_mig_table_2 (id bigint);
CREATE SEQUENCE public.post_mig_seq_2;
CREATE FUNCTION public.post_mig_fn_2() RETURNS integer LANGUAGE sql AS 'SELECT 4';

DO \$\$
BEGIN
  IF has_table_privilege('anon', 'public.post_mig_table_2', 'SELECT')
     OR has_table_privilege('authenticated', 'public.post_mig_table_2', 'TRUNCATE')
     OR has_sequence_privilege('anon', 'public.post_mig_seq_2', 'USAGE')
     OR has_function_privilege('public', 'public.post_mig_fn_2()', 'EXECUTE')
     OR NOT has_table_privilege('service_role', 'public.post_mig_table_2', 'SELECT') THEN
    RAISE EXCEPTION 'FAIL [idempotency]: 2nd migration pass altered expected default ACL state';
  END IF;
  RAISE NOTICE 'PASS [4/5]: Idempotency confirmed (2x apply succeeded cleanly)';
END
\$\$;

-- 5. ROLLBACK PROOF: apply rollback SQL and verify pre-migration defaults are restored
\i ${ROLLBACK}

CREATE TABLE public.post_rollback_table (id bigint);
CREATE SEQUENCE public.post_rollback_seq;
CREATE FUNCTION public.post_rollback_fn() RETURNS integer LANGUAGE sql AS 'SELECT 5';

DO \$\$
BEGIN
  IF NOT (
    has_table_privilege('anon', 'public.post_rollback_table', 'SELECT') AND
    has_table_privilege('authenticated', 'public.post_rollback_table', 'TRUNCATE') AND
    has_sequence_privilege('anon', 'public.post_rollback_seq', 'USAGE') AND
    has_function_privilege('anon', 'public.post_rollback_fn()', 'EXECUTE') AND
    has_function_privilege('public', 'public.post_rollback_fn()', 'EXECUTE')
  ) THEN
    RAISE EXCEPTION 'FAIL [rollback]: rollback did not restore pre-migration default privileges';
  END IF;
  RAISE NOTICE 'PASS [5/5]: Rollback restoration confirmed';
END
\$\$;

ROLLBACK;
SQL
echo "=== ALL 5/5 pg_default_acl REGRESSION CHECKS PASSED ==="
