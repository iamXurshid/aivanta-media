-- AIVANTA Wave 4.8 — 01: Migration 1 EXECUTION WRAPPER
-- Single source of truth: supabase/migrations/20261229080000_reconcile_staging_social_private_storage.sql
-- PHASE B ONLY — run ONLY after separate explicit user approval, and ONLY against Staging
-- (or an isolated rehearsal database). Never use supabase db push.
-- The whole migration runs inside ONE transaction: any error rolls back Migration 1 atomically.
-- Usage: psql "$DB_URL" -X -v ON_ERROR_STOP=1 -f scripts/runbooks/wave4-8/01-m1-exec.sql
\set ON_ERROR_STOP on
\pset pager off
\echo '=== M1 exec: 20261229080000_reconcile_staging_social_private_storage.sql (single transaction) ==='
BEGIN;
\ir ../../../supabase/migrations/20261229080000_reconcile_staging_social_private_storage.sql
COMMIT;
\echo '=== M1 exec: committed. Now run 01-m1-postcheck.sql ==='
