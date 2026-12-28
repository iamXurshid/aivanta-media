-- AIVANTA Wave 4.8 — 02: Migration 2 PRE-CHECK (READ-ONLY)
-- Migration: supabase/migrations/20261229081000_reconcile_staging_legacy_billing_baseline.sql
-- Requires Migration 1 to have passed its post-check.
\set ON_ERROR_STOP on
\pset pager off

\echo '=== M2 precheck: naming conflicts (all must be absent) ==='
SELECT x AS object_name, to_regclass('public.' || x) AS relation_exists
FROM unnest(ARRAY['workspace_subscription_admin_events','aivanta_payment_orders','aivanta_payment_provider_transactions',
  'aivanta_billing_events','aivanta_payment_reconciliation_incidents','aivanta_payment_statement_lines','aivanta_click_prepare_seq']) AS x;
SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname IN ('aivanta_admin_activate_subscription','aivanta_click_cancel_transaction',
  'aivanta_click_prepare_transaction','aivanta_complete_payment_order','aivanta_payme_cancel_transaction',
  'aivanta_payme_create_transaction','aivanta_payme_perform_transaction');

\echo '=== M2 precheck: existing row-count snapshot (record and compare with 02-m2-postcheck) ==='
SELECT 'workspaces' AS table_name, count(*) AS rows FROM public.workspaces
UNION ALL SELECT 'workspace_subscriptions', count(*) FROM public.workspace_subscriptions
UNION ALL SELECT 'workspace_members', count(*) FROM public.workspace_members
UNION ALL SELECT 'ai_provider_model_rates', count(*) FROM public.ai_provider_model_rates
UNION ALL SELECT 'payment_webhook_events', count(*) FROM public.payment_webhook_events
UNION ALL SELECT 'workspace_billing_notifications', count(*) FROM public.workspace_billing_notifications
ORDER BY 1;

DO $$
DECLARE v_cnt BIGINT; x TEXT;
BEGIN
  -- Migration 1 must be complete
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='aivanta-social' AND public = false)
     OR NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='social media follows post visibility') THEN
    RAISE EXCEPTION 'STOP[M2-PRE-1]: Migration 1 is not complete (aivanta-social not private or replacement policy missing)';
  END IF;
  -- No naming conflicts for 6 tables + sequence
  FOREACH x IN ARRAY ARRAY['workspace_subscription_admin_events','aivanta_payment_orders','aivanta_payment_provider_transactions',
      'aivanta_billing_events','aivanta_payment_reconciliation_incidents','aivanta_payment_statement_lines','aivanta_click_prepare_seq'] LOOP
    IF to_regclass('public.' || x) IS NOT NULL THEN
      RAISE EXCEPTION 'STOP[M2-PRE-2]: naming conflict — public.% already exists', x;
    END IF;
  END LOOP;
  SELECT count(*) INTO v_cnt FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.proname IN ('aivanta_admin_activate_subscription','aivanta_click_cancel_transaction',
    'aivanta_click_prepare_transaction','aivanta_complete_payment_order','aivanta_payme_cancel_transaction',
    'aivanta_payme_create_transaction','aivanta_payme_perform_transaction');
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'STOP[M2-PRE-3]: % billing RPC name(s) already exist', v_cnt; END IF;
  -- Index names created by Migration 2 must be free
  SELECT count(*) INTO v_cnt FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname IN ('aivanta_payment_orders_workspace_created_idx','aivanta_payment_orders_provider_tx_unique',
    'aivanta_one_pending_payment_per_workspace','aivanta_provider_transactions_order_idx','aivanta_payment_reconciliation_open_idx',
    'aivanta_payment_reconciliation_workspace_idx','aivanta_statement_lines_order_idx','aivanta_statement_lines_match_idx');
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'STOP[M2-PRE-4]: % Migration 2 index name(s) already exist', v_cnt; END IF;
  -- Dependencies
  IF to_regclass('public.workspaces') IS NULL OR to_regclass('public.workspace_subscriptions') IS NULL THEN
    RAISE EXCEPTION 'STOP[M2-PRE-5]: public.workspaces / public.workspace_subscriptions missing';
  END IF;
  SELECT count(*) INTO v_cnt FROM information_schema.columns WHERE table_schema='public' AND table_name='workspace_subscriptions';
  IF v_cnt <> 19 THEN RAISE EXCEPTION 'STOP[M2-PRE-5]: workspace_subscriptions has % columns, expected 19 (Wave 4.1 shape)', v_cnt; END IF;
  SELECT count(*) INTO v_cnt FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r';
  IF v_cnt <> 66 THEN RAISE EXCEPTION 'STOP[M2-PRE-6]: public tables = %, expected 66', v_cnt; END IF;
  SELECT count(*) INTO v_cnt FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public';
  IF v_cnt <> 44 THEN RAISE EXCEPTION 'STOP[M2-PRE-6]: public functions = %, expected 44', v_cnt; END IF;
  RAISE NOTICE 'PASS[M2-PRE]: Migration 2 pre-check passed';
END $$;
