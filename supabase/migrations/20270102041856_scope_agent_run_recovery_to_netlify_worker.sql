-- Restrict stale-run recovery to runs actually claimed by the Netlify Agent Worker.
-- GitHub Actions managed workflows also write status='running' rows, but they are
-- long-lived external executions and must never be failed by the Netlify worker's
-- recovery pass merely because they have not been claimed through its RPC.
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
          then 'This Netlify worker run was left running without a claim timestamp. It was stopped instead of unexpectedly executing an old task.'
        else 'The Netlify worker lease expired. Provider outcome may be unknown; automatic retry is blocked to prevent duplicate charges.'
      end,
      finished_at = now(),
      worker_id = null
  where ar.status = 'running'
    and ar.worker_id = 'netlify-agent-worker'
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
    'abandoned_worker_runs_failed', v_abandoned,
    'exhausted_queued_failed', v_exhausted
  );
end;
$$;

revoke all on function public.aivanta_recover_stale_agent_runs() from public, anon, authenticated;
grant execute on function public.aivanta_recover_stale_agent_runs() to service_role;
