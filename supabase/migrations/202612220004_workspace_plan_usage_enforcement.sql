-- Server-side subscription state and atomic usage reservations.
-- Existing workspaces are grandfathered as internal until an owner explicitly assigns a paid plan.
create table if not exists public.workspace_subscriptions (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  plan_id text not null check (plan_id in ('starter','growth','business','internal')),
  status text not null check (status in ('inactive','trialing','active','past_due','cancelled','grandfathered')),
  current_period_start timestamptz not null default date_trunc('month', now()),
  current_period_end timestamptz not null default (date_trunc('month', now()) + interval '1 month'),
  provider text,
  provider_customer_id text,
  provider_subscription_id text,
  activated_at timestamptz,
  updated_at timestamptz not null default now(),
  check (current_period_end > current_period_start)
);

insert into public.workspace_subscriptions(workspace_id,plan_id,status)
select id,'internal','grandfathered' from public.workspaces
on conflict (workspace_id) do nothing;

create table if not exists public.workspace_usage_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  metric text not null check (metric in ('monthly_videos','monthly_images','monthly_stories','brands')),
  units integer not null check (units > 0 and units <= 1000),
  reference_key text not null,
  created_at timestamptz not null default now(),
  unique(workspace_id, metric, reference_key)
);
create index if not exists workspace_usage_events_period_idx
  on public.workspace_usage_events(workspace_id,metric,created_at desc);

alter table public.workspace_subscriptions enable row level security;
alter table public.workspace_usage_events enable row level security;
revoke all on public.workspace_subscriptions, public.workspace_usage_events from public, anon, authenticated;
grant all on public.workspace_subscriptions, public.workspace_usage_events to service_role;

create or replace function public.aivanta_reserve_usage(
  p_workspace_id uuid,
  p_metric text,
  p_units integer default 1,
  p_reference_key text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  sub public.workspace_subscriptions%rowtype;
  quota integer;
  used integer;
  inserted_id uuid;
  period_start timestamptz;
begin
  if p_workspace_id is null or p_metric not in ('monthly_videos','monthly_images','monthly_stories','brands')
     or p_units is null or p_units < 1 or p_units > 1000
     or p_reference_key is null or length(trim(p_reference_key)) < 8 then
    return jsonb_build_object('ok',false,'reason','invalid_request');
  end if;

  select * into sub from public.workspace_subscriptions
   where workspace_id = p_workspace_id for update;
  if not found or sub.status not in ('active','trialing','grandfathered') then
    return jsonb_build_object('ok',false,'reason','subscription_inactive');
  end if;

  if sub.status = 'grandfathered' and sub.plan_id = 'internal' then
    insert into public.workspace_usage_events(workspace_id,metric,units,reference_key)
    values(p_workspace_id,p_metric,p_units,p_reference_key)
    on conflict(workspace_id,metric,reference_key) do nothing;
    return jsonb_build_object('ok',true,'plan','internal','unlimited',true);
  end if;

  if now() >= sub.current_period_end then
    update public.workspace_subscriptions
       set current_period_start = date_trunc('month', now()),
           current_period_end = date_trunc('month', now()) + interval '1 month',
           updated_at = now()
     where workspace_id = p_workspace_id
     returning * into sub;
  end if;

  quota := case sub.plan_id
    when 'starter' then case p_metric when 'monthly_videos' then 10 when 'monthly_images' then 50 when 'monthly_stories' then 30 when 'brands' then 1 end
    when 'growth' then case p_metric when 'monthly_videos' then 30 when 'monthly_images' then 150 when 'monthly_stories' then 90 when 'brands' then 3 end
    when 'business' then case p_metric when 'monthly_videos' then 80 when 'monthly_images' then 400 when 'monthly_stories' then 240 when 'brands' then 10 end
    else null end;
  if quota is null then return jsonb_build_object('ok',false,'reason','unknown_plan'); end if;

  if exists(select 1 from public.workspace_usage_events
    where workspace_id=p_workspace_id and metric=p_metric and reference_key=p_reference_key) then
    return jsonb_build_object('ok',true,'plan',sub.plan_id,'duplicate',true);
  end if;

  period_start := sub.current_period_start;
  select coalesce(sum(units),0)::integer into used
    from public.workspace_usage_events
   where workspace_id=p_workspace_id and metric=p_metric and created_at >= period_start;
  if used + p_units > quota then
    return jsonb_build_object('ok',false,'reason','limit_exceeded','metric',p_metric,
      'used',used,'requested',p_units,'limit',quota,'remaining',greatest(0,quota-used));
  end if;

  insert into public.workspace_usage_events(workspace_id,metric,units,reference_key)
  values(p_workspace_id,p_metric,p_units,p_reference_key)
  on conflict(workspace_id,metric,reference_key) do nothing
  returning id into inserted_id;
  return jsonb_build_object('ok',true,'plan',sub.plan_id,'used',used+p_units,'limit',quota);
end;
$$;

revoke all on function public.aivanta_reserve_usage(uuid,text,integer,text) from public, anon, authenticated;
grant execute on function public.aivanta_reserve_usage(uuid,text,integer,text) to service_role;

-- Future workspaces start inactive; no paid access is granted without a verified subscription.
create or replace function public.aivanta_init_workspace_subscription()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.workspace_subscriptions(workspace_id,plan_id,status)
  values(new.id,'starter','inactive')
  on conflict(workspace_id) do nothing;
  return new;
end;
$$;
revoke all on function public.aivanta_init_workspace_subscription() from public, anon, authenticated;
drop trigger if exists aivanta_workspace_subscription_init on public.workspaces;
create trigger aivanta_workspace_subscription_init
after insert on public.workspaces
for each row execute function public.aivanta_init_workspace_subscription();
