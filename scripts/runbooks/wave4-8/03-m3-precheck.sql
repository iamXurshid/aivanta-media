-- AIVANTA Wave 4.8 — 03: Migration 3 PRE-CHECK (READ-ONLY)
-- Migration: supabase/migrations/20261229082000_wave4_rate_limiter_hardening.sql
-- Requires Migrations 1 and 2 to have passed their post-checks.
\set ON_ERROR_STOP on
\pset pager off

\echo '=== M3 precheck: rate limiter objects (must be absent) and Cost Guard tables ==='
SELECT to_regclass('public.rate_limit_buckets') AS rate_limit_buckets,
       to_regclass('public.rate_limit_buckets_reset_at_idx') AS reset_at_idx,
       to_regclass('public.workspace_ai_cost_budgets') AS cost_budgets,
       to_regclass('public.workspace_ai_cost_events') AS cost_events;
SELECT 'workspace_ai_cost_budgets' AS table_name, count(*) AS rows FROM public.workspace_ai_cost_budgets
UNION ALL SELECT 'workspace_ai_cost_events', count(*) FROM public.workspace_ai_cost_events
UNION ALL SELECT 'workspaces', count(*) FROM public.workspaces
UNION ALL SELECT 'workspace_subscriptions', count(*) FROM public.workspace_subscriptions
ORDER BY 1;

DO $$
DECLARE v_cnt BIGINT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='aivanta-social' AND public = false) THEN
    RAISE EXCEPTION 'STOP[M3-PRE-1]: Migration 1 not complete (aivanta-social not private)';
  END IF;
  IF to_regclass('public.aivanta_payment_orders') IS NULL OR to_regclass('public.aivanta_billing_events') IS NULL THEN
    RAISE EXCEPTION 'STOP[M3-PRE-2]: Migration 2 not complete (billing tables missing)';
  END IF;
  IF to_regclass('public.rate_limit_buckets') IS NOT NULL THEN
    RAISE EXCEPTION 'STOP[M3-PRE-3]: public.rate_limit_buckets already exists';
  END IF;
  IF to_regclass('public.rate_limit_buckets_reset_at_idx') IS NOT NULL THEN
    RAISE EXCEPTION 'STOP[M3-PRE-3]: index rate_limit_buckets_reset_at_idx already exists';
  END IF;
  SELECT count(*) INTO v_cnt FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.proname IN ('aivanta_consume_rate_limit','aivanta_prune_expired_rate_limits');
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'STOP[M3-PRE-4]: % rate limiter RPC(s) already exist', v_cnt; END IF;
  -- Cost Guard must be present and untouched
  IF to_regclass('public.workspace_ai_cost_budgets') IS NULL OR to_regclass('public.workspace_ai_cost_events') IS NULL THEN
    RAISE EXCEPTION 'STOP[M3-PRE-5]: Cost Guard tables missing';
  END IF;
  SELECT count(*) INTO v_cnt FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r';
  IF v_cnt <> 72 THEN RAISE EXCEPTION 'STOP[M3-PRE-6]: public tables = %, expected 72', v_cnt; END IF;
  SELECT count(*) INTO v_cnt FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public';
  IF v_cnt <> 51 THEN RAISE EXCEPTION 'STOP[M3-PRE-6]: public functions = %, expected 51', v_cnt; END IF;
  RAISE NOTICE 'PASS[M3-PRE]: Migration 3 pre-check passed';
END $$;
