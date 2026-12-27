#!/usr/bin/env bash
set -euo pipefail

: "$DATABASE_URL"
MIGRATION="supabase/migrations/20261226150000_optimize_rls_auth_function_initplans.sql"

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
END
$$;
CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT NULL::uuid $$;
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb
LANGUAGE sql STABLE
AS $$ SELECT '{"role":"authenticated"}'::jsonb $$;
DROP TABLE IF EXISTS public.rls_initplan_fixture;
CREATE TABLE public.rls_initplan_fixture (id bigint primary key, owner_id uuid not null);
ALTER TABLE public.rls_initplan_fixture ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_initplan_fixture_select ON public.rls_initplan_fixture
  FOR SELECT TO authenticated USING (owner_id = auth.uid() OR owner_id = auth.uid());
CREATE POLICY rls_initplan_fixture_mixed ON public.rls_initplan_fixture
  FOR SELECT TO authenticated USING (owner_id = (select auth.uid()) OR owner_id = auth.uid());
CREATE POLICY rls_initplan_fixture_insert ON public.rls_initplan_fixture
  FOR INSERT TO authenticated WITH CHECK (owner_id = auth.uid());
CREATE POLICY rls_initplan_fixture_jwt ON public.rls_initplan_fixture
  FOR SELECT TO authenticated USING ((auth.jwt() ->> 'role') = 'authenticated');
SQL

# Prove the migration is transactional and leaves the original policies intact on rollback.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v migration="$MIGRATION" <<'SQL'
BEGIN;
\i :migration
ROLLBACK;
DO $$
DECLARE
  policy_expression text;
  mixed_expression text;
  mixed_call_count integer;
  mixed_subquery_count integer;
BEGIN
  SELECT qual INTO policy_expression
  FROM pg_policies
  WHERE schemaname='public' AND tablename='rls_initplan_fixture'
    AND policyname='rls_initplan_fixture_select';
  IF policy_expression NOT LIKE '%auth.uid()%' OR policy_expression LIKE '%(select auth.uid())%' THEN
    RAISE EXCEPTION 'rollback did not restore original SELECT policy: %', policy_expression;
  END IF;
  SELECT qual INTO mixed_expression
  FROM pg_policies
  WHERE schemaname='public' AND tablename='rls_initplan_fixture'
    AND policyname='rls_initplan_fixture_mixed';
  mixed_call_count := (length(lower(mixed_expression)) - length(replace(lower(mixed_expression), 'auth.uid()', '')))
    / length('auth.uid()');
  mixed_subquery_count := (length(lower(mixed_expression)) - length(replace(lower(mixed_expression), 'select auth.uid()', '')))
    / length('select auth.uid()');
  IF mixed_call_count <> 2 OR mixed_subquery_count <> 1 THEN
    RAISE EXCEPTION 'rollback did not restore mixed policy: %', mixed_expression;
  END IF;
END
$$;
SQL

# Apply twice to verify uid/jwt handling, mixed-expression normalization and idempotency.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v migration="$MIGRATION" <<'SQL'
\i :migration
\i :migration
DO $$
DECLARE
  select_expression text;
  mixed_expression text;
  insert_expression text;
  jwt_expression text;
  uid_count integer;
  mixed_uid_count integer;
BEGIN
  SELECT qual INTO select_expression FROM pg_policies
  WHERE schemaname='public' AND tablename='rls_initplan_fixture'
    AND policyname='rls_initplan_fixture_select';
  SELECT qual INTO mixed_expression FROM pg_policies
  WHERE schemaname='public' AND tablename='rls_initplan_fixture'
    AND policyname='rls_initplan_fixture_mixed';
  SELECT with_check INTO insert_expression FROM pg_policies
  WHERE schemaname='public' AND tablename='rls_initplan_fixture'
    AND policyname='rls_initplan_fixture_insert';
  SELECT qual INTO jwt_expression FROM pg_policies
  WHERE schemaname='public' AND tablename='rls_initplan_fixture'
    AND policyname='rls_initplan_fixture_jwt';

  IF position('select auth.uid()' IN lower(select_expression)) = 0 THEN
    RAISE EXCEPTION 'SELECT policy was not optimized: %', select_expression;
  END IF;
  uid_count := (length(lower(select_expression)) - length(replace(lower(select_expression), 'select auth.uid()', '')))
    / length('select auth.uid()');
  IF uid_count <> 2 THEN
    RAISE EXCEPTION 'expected both auth.uid() calls to be optimized exactly once, found %: %', uid_count, select_expression;
  END IF;

  mixed_uid_count := (length(lower(mixed_expression)) - length(replace(lower(mixed_expression), 'select auth.uid()', '')))
    / length('select auth.uid()');
  IF mixed_uid_count <> 2 THEN
    RAISE EXCEPTION 'expected both mixed auth.uid() calls to be optimized exactly once, found %: %', mixed_uid_count, mixed_expression;
  END IF;
  IF position('select auth.uid()' IN lower(insert_expression)) = 0 THEN
    RAISE EXCEPTION 'INSERT policy was not optimized: %', insert_expression;
  END IF;
  IF position('select auth.jwt()' IN lower(jwt_expression)) = 0 THEN
    RAISE EXCEPTION 'JWT policy was not optimized: %', jwt_expression;
  END IF;
  IF select_expression LIKE '%(select (select auth.uid()))%'
     OR mixed_expression LIKE '%(select (select auth.uid()))%'
     OR insert_expression LIKE '%(select (select auth.uid()))%'
     OR jwt_expression LIKE '%(select (select auth.jwt()))%' THEN
    RAISE EXCEPTION 'migration is not idempotent; nested scalar subquery detected';
  END IF;
END
$$;
DROP TABLE public.rls_initplan_fixture;
SQL
