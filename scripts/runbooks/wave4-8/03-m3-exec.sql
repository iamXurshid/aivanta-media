-- AIVANTA Wave 4.8 — 03: Migration 3 EXECUTION WRAPPER
-- Single source of truth: supabase/migrations/20261229082000_wave4_rate_limiter_hardening.sql
-- PHASE B ONLY — run ONLY after separate explicit user approval AND after 02-m2-postcheck.sql PASSED.
-- Never use supabase db push. One transaction: any error rolls back Migration 3 atomically.
-- Usage: psql "$DB_URL" -X -v ON_ERROR_STOP=1 -f scripts/runbooks/wave4-8/03-m3-exec.sql
\set ON_ERROR_STOP on
\pset pager off
\echo '=== M3 exec: 20261229082000_wave4_rate_limiter_hardening.sql (single transaction) ==='
BEGIN;
\ir ../../../supabase/migrations/20261229082000_wave4_rate_limiter_hardening.sql
COMMIT;
\echo '=== M3 exec: committed. Now run 03-m3-postcheck.sql ==='
