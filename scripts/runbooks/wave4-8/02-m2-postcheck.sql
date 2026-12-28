-- AIVANTA Wave 4.8 — 02: Migration 2 POST-CHECK (READ-ONLY)
-- Verifies 6 billing tables + 1 sequence + 7 RPCs, RLS, ACL, SECURITY DEFINER / search_path,
-- and prints existing Staging row counts for comparison with the 02-m2-precheck snapshot.
\set ON_ERROR_STOP on
\pset pager off

\echo '=== M2 postcheck: billing tables (columns, RLS, constraints, indexes, rows, ACL) ==='
SELECT c.relname AS table_name,
       (SELECT count(*) FROM information_schema.columns k WHERE k.table_schema='public' AND k.table_name=c.relname) AS columns,
       c.relrowsecurity AS rls_enabled,
       (SELECT count(*) FROM pg_constraint k WHERE k.conrelid=c.oid) AS constraints,
       (SELECT count(*) FROM pg_indexes i WHERE i.schemaname='public' AND i.tablename=c.relname) AS indexes,
       c.relacl AS acl
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind='r' AND c.relname IN ('workspace_subscription_admin_events','aivanta_payment_orders',
  'aivanta_payment_provider_transactions','aivanta_billing_events','aivanta_payment_reconciliation_incidents','aivanta_payment_statement_lines')
ORDER BY 1;

\echo '=== M2 postcheck: billing RPCs ==='
SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args, p.prosecdef AS security_definer, p.proconfig, p.proacl
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname IN ('aivanta_admin_activate_subscription','aivanta_click_cancel_transaction',
  'aivanta_click_prepare_transaction','aivanta_complete_payment_order','aivanta_payme_cancel_transaction',
  'aivanta_payme_create_transaction','aivanta_payme_perform_transaction')
ORDER BY 1;

\echo '=== M2 postcheck: existing row counts (must equal the 02-m2-precheck snapshot) ==='
SELECT 'workspaces' AS table_name, count(*) AS rows FROM public.workspaces
UNION ALL SELECT 'workspace_subscriptions', count(*) FROM public.workspace_subscriptions
UNION ALL SELECT 'workspace_members', count(*) FROM public.workspace_members
UNION ALL SELECT 'ai_provider_model_rates', count(*) FROM public.ai_provider_model_rates
UNION ALL SELECT 'payment_webhook_events', count(*) FROM public.payment_webhook_events
UNION ALL SELECT 'workspace_billing_notifications', count(*) FROM public.workspace_billing_notifications
ORDER BY 1;

DO $$
DECLARE
  v_cnt BIGINT;
  t TEXT;
  f RECORD;
  expected_cols CONSTANT JSONB := '{"workspace_subscription_admin_events":8,"aivanta_payment_orders":19,"aivanta_payment_provider_transactions":12,"aivanta_billing_events":11,"aivanta_payment_reconciliation_incidents":15,"aivanta_payment_statement_lines":14}';
  billing_tables CONSTANT TEXT[] := ARRAY['workspace_subscription_admin_events','aivanta_payment_orders','aivanta_payment_provider_transactions',
    'aivanta_billing_events','aivanta_payment_reconciliation_incidents','aivanta_payment_statement_lines'];
  billing_rpcs CONSTANT TEXT[] := ARRAY['aivanta_admin_activate_subscription','aivanta_click_cancel_transaction',
    'aivanta_click_prepare_transaction','aivanta_complete_payment_order','aivanta_payme_cancel_transaction',
    'aivanta_payme_create_transaction','aivanta_payme_perform_transaction'];
BEGIN
  FOREACH t IN ARRAY billing_tables LOOP
    IF to_regclass('public.' || t) IS NULL THEN RAISE EXCEPTION 'STOP[M2-POST-1]: table public.% missing', t; END IF;
    SELECT count(*) INTO v_cnt FROM information_schema.columns k WHERE k.table_schema='public' AND k.table_name=t;
    IF v_cnt <> (expected_cols ->> t)::INT THEN
      RAISE EXCEPTION 'STOP[M2-POST-2]: public.% has % columns, expected %', t, v_cnt, expected_cols ->> t;
    END IF;
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = ('public.' || t)::regclass) THEN
      RAISE EXCEPTION 'STOP[M2-POST-3]: RLS not enabled on public.%', t;
    END IF;
    IF has_table_privilege('anon', 'public.' || t, 'SELECT') OR has_table_privilege('anon', 'public.' || t, 'INSERT')
       OR has_table_privilege('anon', 'public.' || t, 'UPDATE') OR has_table_privilege('anon', 'public.' || t, 'DELETE')
       OR has_table_privilege('authenticated', 'public.' || t, 'SELECT') OR has_table_privilege('authenticated', 'public.' || t, 'INSERT')
       OR has_table_privilege('authenticated', 'public.' || t, 'UPDATE') OR has_table_privilege('authenticated', 'public.' || t, 'DELETE') THEN
      RAISE EXCEPTION 'STOP[M2-POST-4]: anon/authenticated hold privileges on public.%', t;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
               WHERE c.oid = ('public.' || t)::regclass AND a.grantee = 0) THEN
      RAISE EXCEPTION 'STOP[M2-POST-4]: PUBLIC holds privileges on public.%', t;
    END IF;
    IF NOT (has_table_privilege('service_role', 'public.' || t, 'SELECT') AND has_table_privilege('service_role', 'public.' || t, 'INSERT')
       AND has_table_privilege('service_role', 'public.' || t, 'UPDATE') AND has_table_privilege('service_role', 'public.' || t, 'DELETE')) THEN
      RAISE EXCEPTION 'STOP[M2-POST-5]: service_role lacks expected privileges on public.%', t;
    END IF;
    EXECUTE format('SELECT count(*) FROM public.%I', t) INTO v_cnt;
    IF v_cnt <> 0 THEN RAISE EXCEPTION 'STOP[M2-POST-6]: new table public.% is not empty (% rows)', t, v_cnt; END IF;
  END LOOP;

  -- Required indexes
  SELECT count(*) INTO v_cnt FROM pg_indexes WHERE schemaname='public' AND indexname IN (
    'aivanta_payment_orders_workspace_created_idx','aivanta_payment_orders_provider_tx_unique','aivanta_one_pending_payment_per_workspace',
    'aivanta_provider_transactions_order_idx','aivanta_payment_reconciliation_open_idx','aivanta_payment_reconciliation_workspace_idx',
    'aivanta_statement_lines_order_idx','aivanta_statement_lines_match_idx');
  IF v_cnt <> 8 THEN RAISE EXCEPTION 'STOP[M2-POST-7]: % of 8 expected billing indexes present', v_cnt; END IF;

  -- Sequence
  IF to_regclass('public.aivanta_click_prepare_seq') IS NULL THEN RAISE EXCEPTION 'STOP[M2-POST-8]: sequence public.aivanta_click_prepare_seq missing'; END IF;
  IF has_sequence_privilege('anon', 'public.aivanta_click_prepare_seq', 'USAGE') OR has_sequence_privilege('anon', 'public.aivanta_click_prepare_seq', 'SELECT')
     OR has_sequence_privilege('authenticated', 'public.aivanta_click_prepare_seq', 'USAGE') OR has_sequence_privilege('authenticated', 'public.aivanta_click_prepare_seq', 'SELECT') THEN
    RAISE EXCEPTION 'STOP[M2-POST-8]: anon/authenticated hold privileges on aivanta_click_prepare_seq';
  END IF;
  IF NOT has_sequence_privilege('service_role', 'public.aivanta_click_prepare_seq', 'USAGE') THEN
    RAISE EXCEPTION 'STOP[M2-POST-8]: service_role lacks USAGE on aivanta_click_prepare_seq';
  END IF;

  -- 7 RPCs
  FOREACH t IN ARRAY billing_rpcs LOOP
    SELECT count(*) INTO v_cnt FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=t;
    IF v_cnt <> 1 THEN RAISE EXCEPTION 'STOP[M2-POST-9]: RPC public.% found % times, expected exactly 1', t, v_cnt; END IF;
    FOR f IN SELECT p.oid, p.prosecdef, p.proconfig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=t LOOP
      IF NOT f.prosecdef THEN RAISE EXCEPTION 'STOP[M2-POST-10]: RPC public.% is not SECURITY DEFINER', t; END IF;
      IF f.proconfig IS NULL OR NOT (f.proconfig @> ARRAY['search_path=""']::TEXT[]) THEN
        RAISE EXCEPTION 'STOP[M2-POST-10]: RPC public.% does not pin search_path to empty string (proconfig=%)', t, f.proconfig;
      END IF;
      IF has_function_privilege('anon', f.oid, 'EXECUTE') OR has_function_privilege('authenticated', f.oid, 'EXECUTE') THEN
        RAISE EXCEPTION 'STOP[M2-POST-11]: anon/authenticated can EXECUTE public.%', t;
      END IF;
      IF EXISTS (SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE p.oid=f.oid AND a.grantee=0 AND a.privilege_type='EXECUTE') THEN
        RAISE EXCEPTION 'STOP[M2-POST-11]: PUBLIC can EXECUTE public.%', t;
      END IF;
      IF NOT has_function_privilege('service_role', f.oid, 'EXECUTE') THEN
        RAISE EXCEPTION 'STOP[M2-POST-12]: service_role cannot EXECUTE public.%', t;
      END IF;
    END LOOP;
  END LOOP;

  -- Inventory deltas and preservation
  SELECT count(*) INTO v_cnt FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r';
  IF v_cnt <> 72 THEN RAISE EXCEPTION 'STOP[M2-POST-13]: public tables = %, expected 72 (66 + 6)', v_cnt; END IF;
  SELECT count(*) INTO v_cnt FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relrowsecurity;
  IF v_cnt <> 72 THEN RAISE EXCEPTION 'STOP[M2-POST-13]: public tables with RLS = %, expected 72', v_cnt; END IF;
  SELECT count(*) INTO v_cnt FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public';
  IF v_cnt <> 51 THEN RAISE EXCEPTION 'STOP[M2-POST-13]: public functions = %, expected 51 (44 + 7)', v_cnt; END IF;
  SELECT count(*) INTO v_cnt FROM pg_trigger t2 JOIN pg_class c ON c.oid=t2.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE NOT t2.tgisinternal AND n.nspname='public';
  IF v_cnt <> 19 THEN RAISE EXCEPTION 'STOP[M2-POST-13]: public triggers = %, expected 19', v_cnt; END IF;
  SELECT count(*) INTO v_cnt FROM pg_policies WHERE schemaname='public';
  IF v_cnt <> 62 THEN RAISE EXCEPTION 'STOP[M2-POST-13]: public policies = %, expected 62', v_cnt; END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='aivanta-social' AND public = false) THEN
    RAISE EXCEPTION 'STOP[M2-POST-14]: aivanta-social no longer private';
  END IF;
  SELECT count(*) INTO v_cnt FROM supabase_migrations.schema_migrations;
  IF v_cnt <> 27 THEN RAISE EXCEPTION 'STOP[M2-POST-15]: schema_migrations = %, expected 27 (history must not be modified by this runbook)', v_cnt; END IF;
  RAISE NOTICE 'PASS[M2-POST]: 6 tables + sequence + 7 RPCs present, RLS on, anon/authenticated denied, service_role allowed';
END $$;
