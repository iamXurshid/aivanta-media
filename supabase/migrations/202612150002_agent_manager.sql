-- AIVANTA Agent Manager: retries, usage accounting and safe worker claims.
alter table public.ai_agents
  add column if not exists max_retries integer not null default 2 check (max_retries between 0 and 5),
  add column if not exists timeout_seconds integer not null default 90 check (timeout_seconds between 10 and 300);

alter table public.agent_runs
  add column if not exists attempts integer not null default 0 check (attempts >= 0),
  add column if not exists max_attempts integer not null default 3 check (max_attempts between 1 and 6),
  add column if not exists input_tokens integer,
  add column if not exists output_tokens integer,
  add column if not exists total_tokens integer,
  add column if not exists cost_usd numeric(16, 8),
  add column if not exists next_run_at timestamptz not null default now(),
  add column if not exists worker_id text;

create index if not exists agent_runs_queue_idx
  on public.agent_runs(status, next_run_at, created_at)
  where status = 'queued';

-- Atomic claim prevents two scheduled workers from processing the same run.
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
  select ar.* into v_run
  from public.agent_runs ar
  join public.ai_agents aa on aa.id = ar.agent_id
  where ar.status = 'queued'
    and ar.next_run_at <= now()
    and ar.attempts < ar.max_attempts
    and aa.status = 'active'
  order by ar.created_at
  for update of ar skip locked
  limit 1;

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

-- Explicit read grants complement the row-level security policies from Core.
grant select on public.workspaces, public.workspace_members,
  public.ai_agents, public.agent_runs, public.content_assets,
  public.reward_ledger to authenticated;
