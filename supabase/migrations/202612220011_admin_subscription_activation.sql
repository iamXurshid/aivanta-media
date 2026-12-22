-- Audited, administrator-confirmed subscription activation.
-- This is a manual reconciliation path, not an online payment integration.
create table if not exists public.workspace_subscription_admin_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  actor_user_id uuid not null,
  plan_id text not null check (plan_id in ('starter','growth','business')),
  payment_reference text not null,
  period_start timestamptz not null,
  period_end timestamptz not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, payment_reference),
  check (length(trim(payment_reference)) >= 8),
  check (period_end > period_start)
);

alter table public.workspace_subscription_admin_events enable row level security;
revoke all on public.workspace_subscription_admin_events from public, anon, authenticated;
grant all on public.workspace_subscription_admin_events to service_role;

create or replace function public.aivanta_admin_activate_subscription(
  p_workspace_id uuid,
  p_plan_id text,
  p_payment_reference text,
  p_period_end timestamptz,
  p_actor_user_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  sub public.workspace_subscriptions%rowtype;
  event_id uuid;
  clean_reference text := trim(coalesce(p_payment_reference, ''));
begin
  if p_workspace_id is null or p_actor_user_id is null
     or p_plan_id is null or p_plan_id not in ('starter','growth','business')
     or length(clean_reference) < 8 or length(clean_reference) > 180
     or p_period_end is null or p_period_end <= now()
     or p_period_end > now() + interval '366 days' then
    return jsonb_build_object('ok',false,'reason','invalid_request');
  end if;

  select * into sub from public.workspace_subscriptions
   where workspace_id = p_workspace_id for update;
  if not found then
    return jsonb_build_object('ok',false,'reason','subscription_not_found');
  end if;

  if exists (
    select 1 from public.workspace_subscription_admin_events
     where workspace_id = p_workspace_id and payment_reference = clean_reference
  ) then
    return jsonb_build_object('ok',false,'reason','duplicate_payment_reference');
  end if;

  insert into public.workspace_subscription_admin_events(
    workspace_id, actor_user_id, plan_id, payment_reference, period_start, period_end
  ) values (
    p_workspace_id, p_actor_user_id, p_plan_id, clean_reference, now(), p_period_end
  ) returning id into event_id;

  update public.workspace_subscriptions
     set plan_id = p_plan_id,
         status = 'active',
         current_period_start = now(),
         current_period_end = p_period_end,
         provider = 'manual_admin_verified',
         provider_subscription_id = clean_reference,
         activated_at = now(),
         updated_at = now()
   where workspace_id = p_workspace_id;

  return jsonb_build_object(
    'ok',true,'event_id',event_id,'workspace_id',p_workspace_id,
    'plan_id',p_plan_id,'status','active','period_end',p_period_end
  );
end;
$$;

revoke all on function public.aivanta_admin_activate_subscription(uuid,text,text,timestamptz,uuid) from public, anon, authenticated;
grant execute on function public.aivanta_admin_activate_subscription(uuid,text,text,timestamptz,uuid) to service_role;
