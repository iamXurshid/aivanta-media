-- AIVANTA Wave 4.8 — 02: Migration 2 EXECUTION WRAPPER
-- Single source of truth: supabase/migrations/20261229081000_reconcile_staging_legacy_billing_baseline.sql
-- PHASE B ONLY — run ONLY after separate explicit user approval AND after 01-m1-postcheck.sql PASSED.
-- Never use supabase db push. One transaction: any error rolls back Migration 2 atomically.
-- Usage: psql "$DB_URL" -X -v ON_ERROR_STOP=1 -f scripts/runbooks/wave4-8/02-m2-exec.sql
\set ON_ERROR_STOP on
\pset pager off
\echo '=== M2 exec: 20261229081000_reconcile_staging_legacy_billing_baseline.sql (single transaction) ==='
BEGIN;
\ir ../../../supabase/migrations/20261229081000_reconcile_staging_legacy_billing_baseline.sql
COMMIT;
\echo '=== M2 exec: committed. Now run 02-m2-postcheck.sql ==='
