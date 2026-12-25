-- Provider-dollar cost guard for AI agent runs.
-- Budget configuration is intentionally explicit: no provider request is allowed
-- until an operator sets a positive monthly budget for the workspace.
-- Provider prices are server-managed; never trust agent/user-supplied rates.
create table if not exists public.ai_provider_model_rates (
  provider text not null,
  model text not null,
  input_cost_per_1m_usd numeric(14,8) not null check (input_cost_per_1m_usd > 0),
  output_cost_per_1m_usd numeric(14,8) not null check (output_cost_per_1m_usd > 0),
  max_output_tokens integer not null default 2048 check (max_output_tokens between 1 and 8192),
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (provider, model)
);
alter table public.ai_provider_model_rates enable row level security;
revoke all on public.ai_provider_model_rates from anon, authenticated;
grant select, insert, update, delete on public.ai_provider_model_rates to service_role;

create or replace function public.aivanta_get_ai_provider_rate(
  p_provider text,
  p_model text
) returns jsonb
language sql
security definer
set search_path = ''
as $fn$
  select case when r.enabled then jsonb_build_object(
    'provider',r.provider,'model',r.model,
    'input_cost_per_1m_usd',r.input_cost_per_1m_usd,
    'output_cost_per_1m_usd',r.output_cost_per_1m_usd,
    'max_output_tokens',r.max_output_tokens
  ) else null end
  from public.ai_provider_model_rates r
  where r.provider=p_provider and r.model=p_model
  limit 1;
$fn$;
revoke all on function public.aivanta_get_ai_provider_rate(text,text) from public, anon, authenticated;
grant execute on function public.aivanta_get_ai_provider_rate(text,text) to service_role;

create table if not exists public.workspace_ai_cost_budgets (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  monthly_budget_usd numeric(14,6) not null check (monthly_budget_usd > 0),
  currency char(3) not null default 'USD' check (currency = 'USD'),
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.workspace_ai_cost_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  reference_key text not null check (char_length(reference_key) between 8 and 200),
  provider text not null,
  model text not null,
  period_start timestamptz not null,
  reserved_usd numeric(14,8) not null check (reserved_usd >= 0),
  actual_usd numeric(14,8),
  input_tokens bigint,
  output_tokens bigint,
  status text not null default 'reserved'
    check (status in ('reserved','uncertain','settled','released')),
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, reference_key),
  check (actual_usd is null or actual_usd >= 0),
  check (input_tokens is null or input_tokens >= 0),
  check (output_tokens is null or output_tokens >= 0)
);
create index if not exists workspace_ai_cost_events_period_idx
  on public.workspace_ai_cost_events(workspace_id, period_start, status);

alter table public.workspace_ai_cost_budgets enable row level security;
alter table public.workspace_ai_cost_events enable row level security;
revoke all on public.workspace_ai_cost_budgets from anon, authenticated;
revoke all on public.workspace_ai_cost_events from anon, authenticated;
grant select, insert, update, delete on public.workspace_ai_cost_budgets to service_role;
grant select, insert, update, delete on public.workspace_ai_cost_events to service_role;

create or replace function public.aivanta_reserve_ai_cost(
  p_workspace_id uuid,
  p_reference_key text,
  p_provider text,
  p_model text,
  p_estimated_usd numeric
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  budget public.workspace_ai_cost_budgets%rowtype;
  v_period_start timestamptz := date_trunc('month', now());
  committed numeric(14,8);
  inserted_id uuid;
begin
  if p_workspace_id is null
     or p_reference_key is null or length(trim(p_reference_key)) < 8
     or p_provider is null or length(trim(p_provider)) = 0
     or p_model is null or length(trim(p_model)) = 0
     or p_estimated_usd is null or p_estimated_usd <= 0
     or p_estimated_usd > 100 then
    return jsonb_build_object('ok',false,'reason','invalid_request');
  end if;

  select * into budget
    from public.workspace_ai_cost_budgets
   where workspace_id = p_workspace_id
   for update;
  if not found or not budget.enabled then
    return jsonb_build_object('ok',false,'reason','budget_not_configured');
  end if;

  if exists (
    select 1 from public.workspace_ai_cost_events
     where workspace_id = p_workspace_id and reference_key = p_reference_key
  ) then
    return jsonb_build_object('ok',true,'duplicate',true);
  end if;

  select coalesce(sum(
    case when status in ('reserved','uncertain') then reserved_usd
         when status = 'settled' then coalesce(actual_usd, reserved_usd)
         else 0 end
  ),0) into committed
    from public.workspace_ai_cost_events
   where workspace_id = p_workspace_id and period_start = date_trunc('month', now());

  if committed + p_estimated_usd > budget.monthly_budget_usd then
    return jsonb_build_object(
      'ok',false,'reason','cost_budget_exceeded',
      'budget_usd',budget.monthly_budget_usd,
      'committed_usd',committed,
      'requested_usd',p_estimated_usd,
      'remaining_usd',greatest(0,budget.monthly_budget_usd-committed)
    );
  end if;

  insert into public.workspace_ai_cost_events(
    workspace_id,reference_key,provider,model,period_start,reserved_usd,status
  ) values (
    p_workspace_id,p_reference_key,p_provider,p_model,v_period_start,p_estimated_usd,'reserved'
  ) returning id into inserted_id;

  return jsonb_build_object('ok',true,'event_id',inserted_id,
    'reserved_usd',p_estimated_usd,'budget_usd',budget.monthly_budget_usd,
    'committed_usd',committed+p_estimated_usd);
end;
$$;

create or replace function public.aivanta_settle_ai_cost(
  p_workspace_id uuid,
  p_reference_key text,
  p_actual_usd numeric,
  p_input_tokens bigint,
  p_output_tokens bigint
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare changed integer;
begin
  if p_workspace_id is null or p_reference_key is null
     or p_actual_usd is null or p_actual_usd < 0
     or p_input_tokens is null or p_input_tokens < 0
     or p_output_tokens is null or p_output_tokens < 0 then
    return jsonb_build_object('ok',false,'reason','invalid_request');
  end if;

  update public.workspace_ai_cost_events
     set actual_usd=p_actual_usd,input_tokens=p_input_tokens,output_tokens=p_output_tokens,
         status='settled',updated_at=now()
   where workspace_id=p_workspace_id and reference_key=p_reference_key
     and status in ('reserved','uncertain');
  get diagnostics changed = row_count;
  if changed = 0 then
    return jsonb_build_object('ok',false,'reason','reservation_not_open');
  end if;
  return jsonb_build_object('ok',true,'actual_usd',p_actual_usd);
end;
$$;

create or replace function public.aivanta_release_ai_cost(
  p_workspace_id uuid,
  p_reference_key text,
  p_error_code text default 'PROVIDER_REJECTED'
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare changed integer;
begin
  update public.workspace_ai_cost_events
     set status='released',error_code=left(coalesce(p_error_code,'PROVIDER_REJECTED'),80),updated_at=now()
   where workspace_id=p_workspace_id and reference_key=p_reference_key
     and status='reserved';
  get diagnostics changed = row_count;
  return jsonb_build_object('ok',changed=1,'released',changed=1);
end;
$$;

create or replace function public.aivanta_mark_ai_cost_uncertain(
  p_workspace_id uuid,
  p_reference_key text,
  p_error_code text default 'PROVIDER_OUTCOME_UNKNOWN'
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare changed integer;
begin
  update public.workspace_ai_cost_events
     set status='uncertain',error_code=left(coalesce(p_error_code,'PROVIDER_OUTCOME_UNKNOWN'),80),updated_at=now()
   where workspace_id=p_workspace_id and reference_key=p_reference_key
     and status='reserved';
  get diagnostics changed = row_count;
  return jsonb_build_object('ok',changed=1,'uncertain',changed=1);
end;
$$;

revoke all on function public.aivanta_reserve_ai_cost(uuid,text,text,text,numeric) from public, anon, authenticated;
revoke all on function public.aivanta_settle_ai_cost(uuid,text,numeric,bigint,bigint) from public, anon, authenticated;
revoke all on function public.aivanta_release_ai_cost(uuid,text,text) from public, anon, authenticated;
revoke all on function public.aivanta_mark_ai_cost_uncertain(uuid,text,text) from public, anon, authenticated;
grant execute on function public.aivanta_reserve_ai_cost(uuid,text,text,text,numeric) to service_role;
grant execute on function public.aivanta_settle_ai_cost(uuid,text,numeric,bigint,bigint) to service_role;
grant execute on function public.aivanta_release_ai_cost(uuid,text,text) to service_role;
grant execute on function public.aivanta_mark_ai_cost_uncertain(uuid,text,text) to service_role;
