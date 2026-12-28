-- AIVANTA Wave 4.8 — 03: Migration 3 POST-CHECK (READ-ONLY)
\set ON_ERROR_STOP on
\pset pager off

\echo '=== M3 postcheck: rate_limit_buckets ==='
SELECT c.relname, c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced, c.relacl
FROM pg_class c WHERE c.oid = to_regclass('public.rate_limit_buckets');
SELECT indexname, indexdef FROM pg_indexes WHERE schemaname='public' AND tablename='rate_limit_buckets' ORDER BY 1;
SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args, p.prosecdef AS security_definer, p.proconfig, p.proacl
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname IN ('aivanta_consume_rate_limit','aivanta_prune_expired_rate_limits') ORDER BY 1;
SELECT 'workspace_ai_cost_budgets' AS table_name, count(*) AS rows FROM public.workspace_ai_cost_budgets
UNION ALL SELECT 'workspace_ai_cost_events', count(*) FROM public.workspace_ai_cost_events
UNION ALL SELECT 'workspaces', count(*) FROM public.workspaces
UNION ALL SELECT 'workspace_subscriptions', count(*) FROM public.workspace_subscriptions
ORDER BY 1;

DO $$
DECLARE v_cnt BIGINT; f RECORD; t TEXT;
BEGIN
  IF to_regclass('public.rate_limit_buckets') IS NULL THEN RAISE EXCEPTION 'STOP[M3-POST-1]: public.rate_limit_buckets missing'; END IF;
  SELECT count(*) INTO v_cnt FROM information_schema.columns WHERE table_schema='public' AND table_name='rate_limit_buckets';
  IF v_cnt <> 5 THEN RAISE EXCEPTION 'STOP[M3-POST-1]: rate_limit_buckets has % columns, expected 5', v_cnt; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='public' AND tablename='rate_limit_buckets' AND indexname='rate_limit_buckets_reset_at_idx' AND indexdef LIKE '%(reset_at_ms)%') THEN
    RAISE EXCEPTION 'STOP[M3-POST-2]: index rate_limit_buckets_reset_at_idx missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.rate_limit_buckets'::regclass AND conname='rate_limit_buckets_key_len_chk' AND pg_get_constraintdef(oid) LIKE '%512%') THEN
    RAISE EXCEPTION 'STOP[M3-POST-2]: 512-byte key CHECK constraint missing';
  END IF;
  IF NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid='public.rate_limit_buckets'::regclass) THEN
    RAISE EXCEPTION 'STOP[M3-POST-3]: RLS not ENABLED and FORCED on rate_limit_buckets';
  END IF;
  IF has_table_privilege('anon', 'public.rate_limit_buckets', 'SELECT') OR has_table_privilege('anon', 'public.rate_limit_buckets', 'INSERT')
     OR has_table_privilege('authenticated', 'public.rate_limit_buckets', 'SELECT') OR has_table_privilege('authenticated', 'public.rate_limit_buckets', 'INSERT')
     OR has_table_privilege('authenticated', 'public.rate_limit_buckets', 'UPDATE') OR has_table_privilege('authenticated', 'public.rate_limit_buckets', 'DELETE') THEN
    RAISE EXCEPTION 'STOP[M3-POST-4]: anon/authenticated hold privileges on rate_limit_buckets';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a WHERE c.oid='public.rate_limit_buckets'::regclass AND a.grantee=0) THEN
    RAISE EXCEPTION 'STOP[M3-POST-4]: PUBLIC holds privileges on rate_limit_buckets';
  END IF;
  IF NOT (has_table_privilege('service_role', 'public.rate_limit_buckets', 'SELECT') AND has_table_privilege('service_role', 'public.rate_limit_buckets', 'INSERT')
     AND has_table_privilege('service_role', 'public.rate_limit_buckets', 'UPDATE') AND has_table_privilege('service_role', 'public.rate_limit_buckets', 'DELETE')) THEN
    RAISE EXCEPTION 'STOP[M3-POST-5]: service_role lacks expected privileges on rate_limit_buckets';
  END IF;

  FOREACH t IN ARRAY ARRAY['aivanta_consume_rate_limit','aivanta_prune_expired_rate_limits'] LOOP
    SELECT count(*) INTO v_cnt FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=t;
    IF v_cnt <> 1 THEN RAISE EXCEPTION 'STOP[M3-POST-6]: RPC public.% found % times, expected 1', t, v_cnt; END IF;
    FOR f IN SELECT p.oid, p.prosecdef, p.proconfig, p.prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=t LOOP
      IF NOT f.prosecdef THEN RAISE EXCEPTION 'STOP[M3-POST-7]: public.% is not SECURITY DEFINER', t; END IF;
      IF f.proconfig IS NULL OR NOT (f.proconfig @> ARRAY['search_path=pg_catalog, public']::TEXT[]) THEN
        RAISE EXCEPTION 'STOP[M3-POST-7]: public.% search_path is not pinned to "pg_catalog, public" (proconfig=%)', t, f.proconfig;
      END IF;
      IF position('clock_timestamp' IN f.prosrc) = 0 THEN RAISE EXCEPTION 'STOP[M3-POST-8]: public.% does not use server clock_timestamp()', t; END IF;
      IF t = 'aivanta_prune_expired_rate_limits' AND position('SKIP LOCKED' IN upper(f.prosrc)) = 0 THEN
        RAISE EXCEPTION 'STOP[M3-POST-8]: prune RPC lacks FOR UPDATE SKIP LOCKED';
      END IF;
      IF has_function_privilege('anon', f.oid, 'EXECUTE') OR has_function_privilege('authenticated', f.oid, 'EXECUTE') THEN
        RAISE EXCEPTION 'STOP[M3-POST-9]: anon/authenticated can EXECUTE public.%', t;
      END IF;
      IF EXISTS (SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE p.oid=f.oid AND a.grantee=0 AND a.privilege_type='EXECUTE') THEN
        RAISE EXCEPTION 'STOP[M3-POST-9]: PUBLIC can EXECUTE public.%', t;
      END IF;
      IF NOT has_function_privilege('service_role', f.oid, 'EXECUTE') THEN RAISE EXCEPTION 'STOP[M3-POST-10]: service_role cannot EXECUTE public.%', t; END IF;
    END LOOP;
  END LOOP;

  SELECT count(*) INTO v_cnt FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r';
  IF v_cnt <> 73 THEN RAISE EXCEPTION 'STOP[M3-POST-11]: public tables = %, expected 73', v_cnt; END IF;
  SELECT count(*) INTO v_cnt FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relrowsecurity;
  IF v_cnt <> 73 THEN RAISE EXCEPTION 'STOP[M3-POST-11]: public tables with RLS = %, expected 73', v_cnt; END IF;
  SELECT count(*) INTO v_cnt FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public';
  IF v_cnt <> 53 THEN RAISE EXCEPTION 'STOP[M3-POST-11]: public functions = %, expected 53', v_cnt; END IF;
  SELECT count(*) INTO v_cnt FROM pg_trigger t2 JOIN pg_class c ON c.oid=t2.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE NOT t2.tgisinternal AND n.nspname='public';
  IF v_cnt <> 19 THEN RAISE EXCEPTION 'STOP[M3-POST-11]: public triggers = %, expected 19', v_cnt; END IF;
  IF to_regclass('public.workspace_ai_cost_budgets') IS NULL OR to_regclass('public.workspace_ai_cost_events') IS NULL THEN
    RAISE EXCEPTION 'STOP[M3-POST-12]: Cost Guard tables missing after Migration 3';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='aivanta-social' AND public = false) THEN
    RAISE EXCEPTION 'STOP[M3-POST-13]: aivanta-social no longer private';
  END IF;
  IF to_regclass('public.aivanta_payment_orders') IS NULL THEN RAISE EXCEPTION 'STOP[M3-POST-13]: billing tables missing after Migration 3'; END IF;
  SELECT count(*) INTO v_cnt FROM supabase_migrations.schema_migrations;
  IF v_cnt <> 27 THEN RAISE EXCEPTION 'STOP[M3-POST-14]: schema_migrations = %, expected 27', v_cnt; END IF;
  RAISE NOTICE 'PASS[M3-POST]: rate limiter table, index, FORCE RLS, RPCs and ACLs verified';
END $$;
