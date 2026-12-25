-- Link every new cost reservation to the exact immutable price version used.
-- Existing historical events remain readable with NULL rate metadata.
alter table public.workspace_ai_cost_events
  add column if not exists rate_catalog text,
  add column if not exists rate_version_id uuid;

alter table public.workspace_ai_cost_events
  add constraint workspace_ai_cost_events_rate_version_pair
  check (
    (rate_catalog is null and rate_version_id is null)
    or
    (rate_catalog in (
      'ai_provider_model_rates',
      'elevenlabs_video_cost_rates',
      'elevenlabs_tts_cost_rates',
      'video_render_cost_rates'
    ) and rate_version_id is not null)
  );

create index if not exists workspace_ai_cost_events_rate_version_idx
  on public.workspace_ai_cost_events(rate_catalog, rate_version_id)
  where rate_version_id is not null;

drop function public.aivanta_reserve_ai_cost(uuid,text,text,text,numeric);

create function public.aivanta_reserve_ai_cost(
  p_workspace_id uuid,
  p_reference_key text,
  p_provider text,
  p_model text,
  p_estimated_usd numeric,
  p_rate_catalog text,
  p_rate_version_id uuid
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
  rate_is_active boolean := false;
begin
  if p_workspace_id is null
     or p_reference_key is null or length(trim(p_reference_key)) < 8
     or p_provider is null or length(trim(p_provider)) = 0
     or p_model is null or length(trim(p_model)) = 0
     or p_estimated_usd is null or p_estimated_usd < 0 or p_estimated_usd > 100
     or (p_estimated_usd = 0 and not (p_provider = 'github_actions' and p_rate_catalog = 'video_render_cost_rates'))
     or p_rate_catalog is null or p_rate_version_id is null then
    return jsonb_build_object('ok',false,'reason','invalid_request');
  end if;

  if p_rate_catalog = 'ai_provider_model_rates' then
    select exists(
      select 1 from public.ai_provider_model_rates r
      where r.id=p_rate_version_id and r.provider=p_provider and r.model=p_model
        and r.enabled and r.effective_from<=now()
        and (r.effective_until is null or now()<r.effective_until)
    ) into rate_is_active;
  elsif p_rate_catalog = 'elevenlabs_video_cost_rates' and p_provider='elevenlabs' then
    select exists(
      select 1 from public.elevenlabs_video_cost_rates r
      where r.id=p_rate_version_id and r.enabled and r.effective_from<=now()
        and (r.effective_until is null or now()<r.effective_until)
        and (p_estimated_usd > 0 or r.usd_per_runner_minute = 0)
    ) into rate_is_active;
  elsif p_rate_catalog = 'elevenlabs_tts_cost_rates' and p_provider='elevenlabs' then
    select exists(
      select 1 from public.elevenlabs_tts_cost_rates r
      where r.id=p_rate_version_id and r.enabled and r.effective_from<=now()
        and (r.effective_until is null or now()<r.effective_until)
    ) into rate_is_active;
  elsif p_rate_catalog = 'video_render_cost_rates' and p_provider='github_actions' then
    select exists(
      select 1 from public.video_render_cost_rates r
      where r.id=p_rate_version_id and r.enabled and r.effective_from<=now()
        and (r.effective_until is null or now()<r.effective_until)
    ) into rate_is_active;
  end if;

  if not rate_is_active then
    return jsonb_build_object('ok',false,'reason','rate_version_not_active');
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
    workspace_id,reference_key,provider,model,period_start,reserved_usd,status,
    rate_catalog,rate_version_id
  ) values (
    p_workspace_id,p_reference_key,p_provider,p_model,v_period_start,p_estimated_usd,'reserved',
    p_rate_catalog,p_rate_version_id
  ) returning id into inserted_id;

  return jsonb_build_object('ok',true,'event_id',inserted_id,
    'reserved_usd',p_estimated_usd,'budget_usd',budget.monthly_budget_usd,
    'committed_usd',committed+p_estimated_usd,
    'rate_catalog',p_rate_catalog,'rate_version_id',p_rate_version_id);
end;
$$;

revoke all on function public.aivanta_reserve_ai_cost(uuid,text,text,text,numeric,text,uuid) from public,anon,authenticated;
grant execute on function public.aivanta_reserve_ai_cost(uuid,text,text,text,numeric,text,uuid) to service_role;
