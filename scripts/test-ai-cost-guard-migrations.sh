#!/usr/bin/env bash
set -euo pipefail

: "${PGHOST:=127.0.0.1}"
: "${PGPORT:=5432}"
: "${PGUSER:=postgres}"
: "${PGDATABASE:=postgres}"
: "${PGPASSWORD:=postgres}"
export PGHOST PGPORT PGUSER PGDATABASE PGPASSWORD

psql -v ON_ERROR_STOP=1 <<'SQL'
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
CREATE TABLE public.workspaces (id uuid PRIMARY KEY);
SQL

migrations=(
  supabase/migrations/20261225131000_workspace_ai_cost_guard.sql
  supabase/migrations/20261225131100_ai_cost_settlement_serialization.sql
  supabase/migrations/20261225131200_elevenlabs_video_cost_rates.sql
  supabase/migrations/20261225131300_video_render_cost_rates.sql
  supabase/migrations/20261225140000_effective_dated_ai_cost_rates.sql
  supabase/migrations/20261225140200_enforce_immutable_rate_history.sql
  supabase/migrations/20261225140300_link_cost_events_to_rate_versions.sql
)

for migration in "${migrations[@]}"; do
  echo "::group::Apply ${migration}"
  psql -v ON_ERROR_STOP=1 -f "${migration}"
  echo "::endgroup::"
done

psql -v ON_ERROR_STOP=1 <<'SQL'
DO $$
DECLARE
  expected_tables text[] := ARRAY[
    'ai_provider_model_rates',
    'workspace_ai_cost_budgets',
    'workspace_ai_cost_events',
    'elevenlabs_video_cost_rates',
    'elevenlabs_tts_cost_rates',
    'video_render_cost_rates'
  ];
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY expected_tables LOOP
    IF to_regclass('public.' || table_name) IS NULL THEN
      RAISE EXCEPTION 'missing_cost_guard_table:%', table_name;
    END IF;
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('public.' || table_name)) THEN
      RAISE EXCEPTION 'rls_not_enabled:%', table_name;
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace
    WHERE e.extname='btree_gist' AND n.nspname='extensions'
  ) THEN
    RAISE EXCEPTION 'btree_gist_not_installed_in_extensions_schema';
  END IF;

  IF (SELECT count(*) FROM pg_constraint
      WHERE conname IN (
        'ai_provider_model_rates_no_overlap',
        'elevenlabs_video_cost_rates_no_overlap',
        'elevenlabs_tts_cost_rates_no_overlap',
        'video_render_cost_rates_no_overlap'
      ) AND contype='x') <> 4 THEN
    RAISE EXCEPTION 'expected_four_rate_window_exclusion_constraints';
  END IF;

  IF has_function_privilege('anon',
      'public.aivanta_reserve_ai_cost(uuid,text,text,text,numeric,text,uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated',
      'public.aivanta_reserve_ai_cost(uuid,text,text,text,numeric,text,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'untrusted_role_can_execute_cost_reservation';
  END IF;

  IF NOT has_function_privilege('service_role',
      'public.aivanta_reserve_ai_cost(uuid,text,text,text,numeric,text,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'service_role_cannot_execute_cost_reservation';
  END IF;

  IF (SELECT count(*) FROM pg_trigger
      WHERE tgname IN (
        'ai_provider_model_rates_immutable',
        'elevenlabs_video_cost_rates_immutable',
        'elevenlabs_tts_cost_rates_immutable',
        'video_render_cost_rates_immutable'
      ) AND NOT tgisinternal) <> 4 THEN
    RAISE EXCEPTION 'expected_four_immutable_rate_triggers';
  END IF;
END $$;
SQL

echo "AI Cost Guard migration chain and PostgreSQL security invariants passed."
