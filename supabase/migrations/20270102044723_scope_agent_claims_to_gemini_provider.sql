-- The Netlify agent worker currently executes Gemini generateContent requests only.
-- Never let it claim platform-native or other-provider runs.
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
    and lower(coalesce(aa.provider, '')) = 'gemini'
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
