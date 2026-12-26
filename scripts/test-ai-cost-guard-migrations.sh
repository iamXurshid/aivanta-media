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

# Exercise real PostgreSQL RPC behavior against the disposable migration-chain DB.
# No staging/production data or external provider calls are involved.
psql -v ON_ERROR_STOP=1 <<'SQL'
DO $$
DECLARE
  v_workspace_id uuid := gen_random_uuid();
  rate jsonb;
  rate_id uuid;
  future_rate jsonb;
  future_rate_id uuid;
  render_rate jsonb;
  render_rate_id uuid;
  result jsonb;
  event_row public.workspace_ai_cost_events%rowtype;
BEGIN
  INSERT INTO public.workspaces(id) VALUES (v_workspace_id);
  INSERT INTO public.workspace_ai_cost_budgets(workspace_id, monthly_budget_usd, enabled)
    VALUES (v_workspace_id, 1.00, true);

  rate := public.aivanta_save_ai_provider_rate(
    'gemini','migration-test-model',1.00,2.00,2048,true,now()
  );
  rate_id := (rate->>'id')::uuid;

  result := public.aivanta_reserve_ai_cost(
    v_workspace_id,'migration-test-reserve-001','gemini','migration-test-model',
    0.40,'ai_provider_model_rates',rate_id
  );
  IF coalesce((result->>'ok')::boolean,false) IS NOT TRUE THEN
    RAISE EXCEPTION 'valid_cost_reservation_failed:%', result;
  END IF;

  result := public.aivanta_reserve_ai_cost(
    v_workspace_id,'migration-test-reserve-001','gemini','migration-test-model',
    0.40,'ai_provider_model_rates',rate_id
  );
  IF coalesce((result->>'duplicate')::boolean,false) IS NOT TRUE THEN
    RAISE EXCEPTION 'idempotent_reservation_failed:%', result;
  END IF;

  result := public.aivanta_reserve_ai_cost(
    v_workspace_id,'migration-test-over-budget','gemini','migration-test-model',
    0.70,'ai_provider_model_rates',rate_id
  );
  IF result->>'reason' <> 'cost_budget_exceeded' THEN
    RAISE EXCEPTION 'budget_limit_not_enforced:%', result;
  END IF;

  result := public.aivanta_mark_ai_cost_uncertain(
    v_workspace_id,'migration-test-reserve-001','TEST_OUTCOME_UNKNOWN'
  );
  IF coalesce((result->>'uncertain')::boolean,false) IS NOT TRUE THEN
    RAISE EXCEPTION 'uncertain_transition_failed:%', result;
  END IF;

  result := public.aivanta_release_ai_cost(
    v_workspace_id,'migration-test-reserve-001','TEST_RELEASE'
  );
  IF coalesce((result->>'released')::boolean,false) IS TRUE THEN
    RAISE EXCEPTION 'uncertain_reservation_must_not_be_released:%', result;
  END IF;

  result := public.aivanta_settle_ai_cost(
    v_workspace_id,'migration-test-reserve-001',0.55,1000,500
  );
  IF coalesce((result->>'ok')::boolean,false) IS NOT TRUE THEN
    RAISE EXCEPTION 'uncertain_settlement_failed:%', result;
  END IF;

  result := public.aivanta_settle_ai_cost(
    v_workspace_id,'migration-test-reserve-001',0.55,1000,500
  );
  IF result->>'reason' <> 'reservation_not_open' THEN
    RAISE EXCEPTION 'settlement_must_be_single_transition:%', result;
  END IF;

  SELECT e.* INTO event_row FROM public.workspace_ai_cost_events e
   WHERE e.workspace_id=v_workspace_id AND e.reference_key='migration-test-reserve-001';
  IF event_row.status <> 'settled'
     OR event_row.rate_catalog <> 'ai_provider_model_rates'
     OR event_row.rate_version_id <> rate_id
     OR event_row.actual_usd <> 0.55 THEN
    RAISE EXCEPTION 'settlement_or_rate_linkage_invalid:%', row_to_json(event_row);
  END IF;

  future_rate := public.aivanta_save_ai_provider_rate(
    'gemini','migration-test-model',1.00,2.00,2048,true,now()+interval '1 day'
  );
  future_rate_id := (future_rate->>'id')::uuid;
  result := public.aivanta_reserve_ai_cost(
    v_workspace_id,'migration-test-future-rate','gemini','migration-test-model',
    0.10,'ai_provider_model_rates',future_rate_id
  );
  IF result->>'reason' <> 'rate_version_not_active' THEN
    RAISE EXCEPTION 'future_rate_must_not_be_used:%', result;
  END IF;

  render_rate := public.aivanta_save_video_render_rate(
    'ubuntu-latest','final',0,2,'Verified included runner minutes',null,true,now()
  );
  render_rate_id := (render_rate->>'id')::uuid;
  result := public.aivanta_reserve_ai_cost(
    v_workspace_id,'migration-test-zero-render','github_actions','ubuntu-latest-final',
    0,'video_render_cost_rates',render_rate_id
  );
  IF coalesce((result->>'ok')::boolean,false) IS NOT TRUE THEN
    RAISE EXCEPTION 'verified_zero_cost_render_rate_failed:%', result;
  END IF;

  -- Active-window lookup must resolve exactly one version, never a future one.
  rate := public.aivanta_get_ai_provider_rate('gemini','migration-test-model');
  IF rate IS NULL OR rate->>'rate_id' <> rate_id::text THEN
    RAISE EXCEPTION 'active_rate_lookup_failed:%', rate;
  END IF;

  -- Historical price rows are append-only: price edits and deletion are rejected.
  BEGIN
    UPDATE public.ai_provider_model_rates
       SET input_cost_per_1m_usd = 9.99
     WHERE id = rate_id;
    RAISE EXCEPTION 'immutable_rate_price_update_was_allowed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'immutable_rate_price_update_was_allowed' THEN RAISE; END IF;
    IF SQLERRM NOT LIKE 'rate_history_is_immutable%' THEN RAISE; END IF;
  END;

  BEGIN
    DELETE FROM public.ai_provider_model_rates WHERE id = rate_id;
    RAISE EXCEPTION 'immutable_rate_delete_was_allowed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'immutable_rate_delete_was_allowed' THEN RAISE; END IF;
    IF SQLERRM NOT LIKE 'rate_history_is_immutable%' THEN RAISE; END IF;
  END;

  -- Even direct table writes cannot create overlapping effective windows.
  BEGIN
    INSERT INTO public.ai_provider_model_rates(
      provider,model,input_cost_per_1m_usd,output_cost_per_1m_usd,
      max_output_tokens,enabled,effective_from
    ) VALUES (
      'gemini','migration-test-model',1.00,2.00,2048,true,now()-interval '1 hour'
    );
    RAISE EXCEPTION 'overlapping_rate_window_was_allowed';
  EXCEPTION WHEN exclusion_violation THEN
    NULL;
  END;

  -- Client roles must not read cost budgets, events, or provider rates directly.
  IF has_table_privilege('anon','public.workspace_ai_cost_budgets','SELECT')
     OR has_table_privilege('authenticated','public.workspace_ai_cost_budgets','SELECT')
     OR has_table_privilege('anon','public.workspace_ai_cost_events','SELECT')
     OR has_table_privilege('authenticated','public.workspace_ai_cost_events','SELECT')
     OR has_table_privilege('anon','public.ai_provider_model_rates','SELECT')
     OR has_table_privilege('authenticated','public.ai_provider_model_rates','SELECT') THEN
    RAISE EXCEPTION 'client_role_can_read_private_cost_guard_tables';
  END IF;

  DELETE FROM public.workspaces WHERE id=v_workspace_id;
END $$;
SQL

echo "AI Cost Guard migration chain, RPC lifecycle, rate-window, RLS, and privilege checks passed."
