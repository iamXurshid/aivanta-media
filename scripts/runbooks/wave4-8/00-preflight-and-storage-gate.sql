-- AIVANTA Wave 4.8 — 00: Pre-flight & Storage binary gate (READ-ONLY)
-- Run BEFORE Migration 1. Read-only catalog/data SELECTs only; creates no objects.
-- Usage (isolated rehearsal or, only after explicit Phase B approval, Staging):
--   psql "$DB_URL" -X -v ON_ERROR_STOP=1 -f scripts/runbooks/wave4-8/00-preflight-and-storage-gate.sql
-- Any STOP CONDITION raises an EXCEPTION -> non-zero psql exit code.
\set ON_ERROR_STOP on
\pset pager off

\echo '=== Wave 4.8 / 00 preflight: environment ==='
SELECT current_database() AS db, current_user AS role, version() AS server_version, now() AS checked_at;

\echo '=== Wave 4.8 / 00 preflight: inventory (expected baseline) ==='
SELECT
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r') AS public_tables,
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relrowsecurity) AS public_tables_rls,
  (SELECT count(*) FROM pg_policies WHERE schemaname='public') AS public_policies,
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public') AS public_functions,
  (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE NOT t.tgisinternal AND n.nspname='public') AS public_triggers,
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='S') AS public_sequences,
  (SELECT count(*) FROM pg_indexes WHERE schemaname='public') AS public_indexes,
  (SELECT count(*) FROM pg_constraint k JOIN pg_namespace n ON n.oid=k.connamespace WHERE n.nspname='public') AS public_constraints,
  (SELECT count(*) FROM supabase_migrations.schema_migrations) AS schema_migrations_rows,
  (SELECT count(*) FROM storage.objects) AS storage_objects_rows,
  (SELECT count(*) FROM storage.buckets) AS storage_buckets;

\echo '=== Wave 4.8 / 00 preflight: buckets ==='
SELECT id, public, file_size_limit FROM storage.buckets ORDER BY id;

\echo '=== Wave 4.8 / 00 preflight: existing row counts (record these for post-migration comparison) ==='
SELECT 'workspaces' AS table_name, count(*) AS rows FROM public.workspaces
UNION ALL SELECT 'workspace_subscriptions', count(*) FROM public.workspace_subscriptions
UNION ALL SELECT 'workspace_members', count(*) FROM public.workspace_members
UNION ALL SELECT 'ai_provider_model_rates', count(*) FROM public.ai_provider_model_rates
UNION ALL SELECT 'workspace_ai_cost_budgets', count(*) FROM public.workspace_ai_cost_budgets
UNION ALL SELECT 'workspace_ai_cost_events', count(*) FROM public.workspace_ai_cost_events
UNION ALL SELECT 'social_posts', count(*) FROM public.social_posts
UNION ALL SELECT 'storage.objects', count(*) FROM storage.objects
ORDER BY 1;

DO $$
DECLARE
  v_cnt BIGINT;
  v_owner NAME;
  v_super BOOLEAN;
BEGIN
  -- Gate 1: PostgreSQL major version 17
  IF current_setting('server_version_num')::INT < 170000 OR current_setting('server_version_num')::INT >= 180000 THEN
    RAISE EXCEPTION 'STOP[00-G1]: PostgreSQL major version is %, expected 17', current_setting('server_version');
  END IF;

  -- Gate 2: required schemas present
  IF to_regclass('supabase_migrations.schema_migrations') IS NULL OR to_regclass('storage.objects') IS NULL
     OR to_regclass('storage.buckets') IS NULL OR to_regclass('public.social_posts') IS NULL
     OR to_regclass('public.social_follows') IS NULL THEN
    RAISE EXCEPTION 'STOP[00-G2]: required schema objects missing (not a Staging-shaped database)';
  END IF;

  -- Gate 3: migration history baseline = 27 rows
  SELECT count(*) INTO v_cnt FROM supabase_migrations.schema_migrations;
  IF v_cnt <> 27 THEN
    RAISE EXCEPTION 'STOP[00-G3]: schema_migrations has % rows, expected 27 (history drifted since Checkpoint B1)', v_cnt;
  END IF;

  -- Gate 4: STORAGE BINARY GATE — storage.objects must be 0
  SELECT count(*) INTO v_cnt FROM storage.objects;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'STOP[00-G4]: storage.objects has % rows. Do NOT run Migration 1. Obtain a separately authorized PRIVATE binary export + SHA-256 manifest first. Never make any bucket public.', v_cnt;
  END IF;

  -- Gate 5: bucket baseline
  SELECT count(*) INTO v_cnt FROM storage.buckets;
  IF v_cnt <> 3 THEN
    RAISE EXCEPTION 'STOP[00-G5]: storage.buckets has % rows, expected 3', v_cnt;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='aivanta-social' AND public = true) THEN
    RAISE EXCEPTION 'STOP[00-G5]: aivanta-social is not in the expected pre-migration state (public = true); re-investigate drift';
  END IF;
  IF EXISTS (SELECT 1 FROM storage.buckets WHERE id IN ('aivanta-creative-assets','video-renders') AND public IS DISTINCT FROM false)
     OR (SELECT count(*) FROM storage.buckets WHERE id IN ('aivanta-creative-assets','video-renders')) <> 2 THEN
    RAISE EXCEPTION 'STOP[00-G5]: aivanta-creative-assets / video-renders missing or not private';
  END IF;

  -- Gate 6: legacy public-read policy present, replacement absent
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='social media is publicly readable') THEN
    RAISE EXCEPTION 'STOP[00-G6]: legacy policy "social media is publicly readable" not found';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='social media follows post visibility') THEN
    RAISE EXCEPTION 'STOP[00-G6]: policy "social media follows post visibility" already exists; Migration 1 may already be applied';
  END IF;
  SELECT count(*) INTO v_cnt FROM pg_policies WHERE schemaname='storage' AND tablename='objects';
  IF v_cnt <> 9 THEN
    RAISE EXCEPTION 'STOP[00-G6]: storage.objects has % policies, expected 9', v_cnt;
  END IF;

  -- Gate 7: public schema baseline inventory
  SELECT count(*) INTO v_cnt FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r';
  IF v_cnt <> 66 THEN RAISE EXCEPTION 'STOP[00-G7]: public tables = %, expected 66', v_cnt; END IF;
  SELECT count(*) INTO v_cnt FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relrowsecurity;
  IF v_cnt <> 66 THEN RAISE EXCEPTION 'STOP[00-G7]: public tables with RLS = %, expected 66', v_cnt; END IF;
  SELECT count(*) INTO v_cnt FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public';
  IF v_cnt <> 44 THEN RAISE EXCEPTION 'STOP[00-G7]: public functions = %, expected 44', v_cnt; END IF;
  SELECT count(*) INTO v_cnt FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE NOT t.tgisinternal AND n.nspname='public';
  IF v_cnt <> 19 THEN RAISE EXCEPTION 'STOP[00-G7]: public triggers = %, expected 19', v_cnt; END IF;

  -- Gate 8: none of the Migration 2 / 3 objects exist yet
  IF to_regclass('public.workspace_subscription_admin_events') IS NOT NULL OR to_regclass('public.aivanta_payment_orders') IS NOT NULL
     OR to_regclass('public.aivanta_payment_provider_transactions') IS NOT NULL OR to_regclass('public.aivanta_billing_events') IS NOT NULL
     OR to_regclass('public.aivanta_payment_reconciliation_incidents') IS NOT NULL OR to_regclass('public.aivanta_payment_statement_lines') IS NOT NULL
     OR to_regclass('public.aivanta_click_prepare_seq') IS NOT NULL OR to_regclass('public.rate_limit_buckets') IS NOT NULL THEN
    RAISE EXCEPTION 'STOP[00-G8]: one or more Migration 2/3 objects already exist';
  END IF;

  -- Gate 9: executing role must be able to alter storage.objects policies and create in public
  SELECT pg_get_userbyid(relowner) INTO v_owner FROM pg_class WHERE oid = 'storage.objects'::regclass;
  SELECT rolsuper INTO v_super FROM pg_roles WHERE rolname = current_user;
  IF NOT (v_super OR pg_has_role(current_user, v_owner, 'USAGE')) THEN
    RAISE EXCEPTION 'STOP[00-G9]: role % cannot alter policies on storage.objects (owner %)', current_user, v_owner;
  END IF;
  IF NOT has_schema_privilege(current_user, 'public', 'CREATE') THEN
    RAISE EXCEPTION 'STOP[00-G9]: role % lacks CREATE on schema public', current_user;
  END IF;
  IF NOT has_schema_privilege(current_user, 'auth', 'USAGE') THEN
    RAISE EXCEPTION 'STOP[00-G9]: role % lacks USAGE on schema auth (policy calls auth.uid())', current_user;
  END IF;

  RAISE NOTICE 'PASS[00]: preflight and storage binary gate passed (storage.objects = 0)';
END $$;
