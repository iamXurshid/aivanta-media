-- Recover abandoned AI agent runs without risking duplicate provider charges.
-- Never automatically requeue a run whose provider outcome may be unknown.
create or replace function public.aivanta_recover_stale_agent_runs()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_abandoned integer := 0;
  v_exhausted integer := 0;
begin
  update public.agent_runs ar
  set status = 'failed',
      error_code = case
        when ar.started_at is null and coalesce(ar.attempts, 0) = 0
          then 'LEGACY_RUN_STALE_UNCLAIMED'
        else 'WORKER_LEASE_EXPIRED_RECONCILIATION_REQUIRED'
      end,
      error_message = case
        when ar.started_at is null and coalesce(ar.attempts, 0) = 0
          then 'This legacy run was left in running without a worker claim. It was stopped instead of unexpectedly executing an old task.'
        else 'The worker lease expired. Provider outcome may be unknown; automatic retry is blocked to prevent duplicate charges.'
      end,
      finished_at = now(),
      worker_id = null
  where ar.status = 'running'
    and (
      (ar.started_at is null and coalesce(ar.attempts, 0) = 0)
      or ar.started_at <= now() - interval '20 minutes'
    );
  get diagnostics v_abandoned = row_count;

  update public.agent_runs ar
  set status = 'failed',
      error_code = 'MAX_ATTEMPTS_EXHAUSTED',
      error_message = 'The run reached its maximum attempt count before it could be claimed again.',
      finished_at = coalesce(ar.finished_at, now())
  where ar.status = 'queued'
    and ar.attempts >= ar.max_attempts;
  get diagnostics v_exhausted = row_count;

  return jsonb_build_object(
    'abandoned_running_failed', v_abandoned,
    'exhausted_queued_failed', v_exhausted
  );
end;
$$;

revoke all on function public.aivanta_recover_stale_agent_runs() from public, anon, authenticated;
grant execute on function public.aivanta_recover_stale_agent_runs() to service_role;

-- Every claim first reconciles abandoned runs, then atomically claims a fresh queued run.
create or replace function public.aivanta_claim_agent_run()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_run public.agent_runs%rowtype;
  v_agent public.ai_agents%rowtype;
begin
  perform public.aivanta_recover_stale_agent_runs();

  select ar.* into v_run
  from public.agent_runs ar
  join public.ai_agents aa on aa.id = ar.agent_id
  where ar.status = 'queued'
    and ar.next_run_at <= now()
    and ar.attempts < ar.max_attempts
    and aa.status = 'active'
  order by ar.created_at
  limit 1
  for update of ar skip locked;

  if not found then
    return null;
  end if;

  select * into v_agent from public.ai_agents where id = v_run.agent_id;

  update public.agent_runs
  set status = 'running',
      attempts = attempts + 1,
      started_at = now(),
      worker_id = 'netlify-agent-worker'
  where id = v_run.id
  returning * into v_run;

  return jsonb_build_object(
    'run', to_jsonb(v_run),
    'agent', jsonb_build_object(
      'id', v_agent.id,
      'name', v_agent.name,
      'provider', v_agent.provider,
      'model', v_agent.model,
      'config', v_agent.config,
      'timeout_seconds', v_agent.timeout_seconds
    )
  );
end;
$$;

revoke all on function public.aivanta_claim_agent_run() from public, anon, authenticated;
grant execute on function public.aivanta_claim_agent_run() to service_role;
