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
DROP TABLE IF EXISTS public.rls_initplan_fixture;
CREATE TABLE public.rls_initplan_fixture (id bigint primary key, owner_id uuid not null);
ALTER TABLE public.rls_initplan_fixture ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_initplan_fixture_select ON public.rls_initplan_fixture
  FOR SELECT TO authenticated USING (owner_id = auth.uid());
CREATE POLICY rls_initplan_fixture_insert ON public.rls_initplan_fixture
  FOR INSERT TO authenticated WITH CHECK (owner_id = auth.uid());
SQL

# Prove the migration is transactional and leaves the original policy intact on rollback.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v migration="$MIGRATION" <<'SQL'
BEGIN;
\i :migration
ROLLBACK;
DO $$
DECLARE
  policy_expression text;
BEGIN
  SELECT qual INTO policy_expression
  FROM pg_policies
  WHERE schemaname='public' AND tablename='rls_initplan_fixture'
    AND policyname='rls_initplan_fixture_select';
  IF policy_expression NOT LIKE '%auth.uid()%' OR policy_expression LIKE '%(select auth.uid())%' THEN
    RAISE EXCEPTION 'rollback did not restore original SELECT policy: %', policy_expression;
  END IF;
END
$$;
SQL

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v migration="$MIGRATION" <<'SQL'
\i :migration
DO $$
DECLARE
  select_expression text;
  insert_expression text;
BEGIN
  SELECT qual INTO select_expression FROM pg_policies
  WHERE schemaname='public' AND tablename='rls_initplan_fixture'
    AND policyname='rls_initplan_fixture_select';
  SELECT with_check INTO insert_expression FROM pg_policies
  WHERE schemaname='public' AND tablename='rls_initplan_fixture'
    AND policyname='rls_initplan_fixture_insert';
  IF position('select auth.uid()' IN lower(select_expression)) = 0 THEN
    RAISE EXCEPTION 'SELECT policy was not optimized: %', select_expression;
  END IF;
  IF position('select auth.uid()' IN lower(insert_expression)) = 0 THEN
    RAISE EXCEPTION 'INSERT policy was not optimized: %', insert_expression;
  END IF;
END
$$;
DROP TABLE public.rls_initplan_fixture;
SQL
