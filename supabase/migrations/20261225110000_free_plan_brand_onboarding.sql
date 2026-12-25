-- Add a real Free entitlement: one editable Brand Profile, no paid AI/media usage.
-- Existing paid plans and grandfathered internal workspaces retain their current behavior.

alter table public.workspace_subscriptions
  drop constraint if exists workspace_subscriptions_plan_id_check;
alter table public.workspace_subscriptions
  add constraint workspace_subscriptions_plan_id_check
  check (plan_id in ('free','starter','growth','business','internal'));

-- Never-activated Starter placeholders are Free accounts, not failed paid subscriptions.
update public.workspace_subscriptions
   set plan_id = 'free', status = 'active',
       current_period_start = date_trunc('month', now()),
       current_period_end = date_trunc('month', now()) + interval '1 month',
       updated_at = now()
 where plan_id = 'starter' and status = 'inactive'
   and activated_at is null and provider_subscription_id is null;

create or replace function public.aivanta_create_workspace_client(
  p_workspace_id uuid, p_name text, p_slug text, p_timezone text,
  p_brand_profile jsonb, p_approval_required boolean, p_created_by uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare sub public.workspace_subscriptions%rowtype; quota integer; used integer; created public.workspace_clients%rowtype;
begin
  if p_workspace_id is null or p_name is null or length(trim(p_name)) < 2 or p_slug is null or length(trim(p_slug)) < 1 then
    return jsonb_build_object('ok',false,'reason','invalid_request');
  end if;
  select * into sub from public.workspace_subscriptions where workspace_id=p_workspace_id for update;
  if not found or sub.status not in ('active','trialing','grandfathered') then
    return jsonb_build_object('ok',false,'reason','subscription_inactive');
  end if;
  if sub.status='grandfathered' and sub.plan_id='internal' then
    insert into public.workspace_clients(workspace_id,name,slug,timezone,brand_profile,approval_required,created_by)
    values(p_workspace_id,p_name,p_slug,coalesce(nullif(p_timezone,''),'UTC'),coalesce(p_brand_profile,'{}'::jsonb),coalesce(p_approval_required,true),p_created_by)
    returning * into created;
    return jsonb_build_object('ok',true,'client',to_jsonb(created),'unlimited',true);
  end if;
  quota := case sub.plan_id when 'free' then 1 when 'starter' then 1 when 'growth' then 3 when 'business' then 10 else null end;
  if quota is null then return jsonb_build_object('ok',false,'reason','unknown_plan'); end if;
  select count(*)::integer into used from public.workspace_clients where workspace_id=p_workspace_id;
  if used >= quota then return jsonb_build_object('ok',false,'reason','limit_exceeded','metric','brands','used',used,'limit',quota,'remaining',0); end if;
  insert into public.workspace_clients(workspace_id,name,slug,timezone,brand_profile,approval_required,created_by)
  values(p_workspace_id,p_name,p_slug,coalesce(nullif(p_timezone,''),'UTC'),coalesce(p_brand_profile,'{}'::jsonb),coalesce(p_approval_required,true),p_created_by)
  returning * into created;
  return jsonb_build_object('ok',true,'client',to_jsonb(created),'used',used+1,'limit',quota);
end; $$;
revoke all on function public.aivanta_create_workspace_client(uuid,text,text,text,jsonb,boolean,uuid) from public,anon,authenticated;
grant execute on function public.aivanta_create_workspace_client(uuid,text,text,text,jsonb,boolean,uuid) to service_role;

-- Free users may edit their Brand Profile, but every metered AI/media request is denied (quota 0).
create or replace function public.aivanta_reserve_usage(
  p_workspace_id uuid, p_metric text, p_units integer default 1, p_reference_key text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare sub public.workspace_subscriptions%rowtype; quota integer; used integer;
begin
  if p_workspace_id is null or p_metric not in ('monthly_videos','monthly_images','monthly_stories','monthly_ai_requests','brands')
     or p_units is null or p_units < 1 or p_units > 1000 or p_reference_key is null or length(trim(p_reference_key)) < 8 then
    return jsonb_build_object('ok',false,'reason','invalid_request');
  end if;
  select * into sub from public.workspace_subscriptions where workspace_id=p_workspace_id for update;
  if not found or sub.status not in ('active','trialing','grandfathered') then return jsonb_build_object('ok',false,'reason','subscription_inactive'); end if;
  if sub.status='grandfathered' and sub.plan_id='internal' then
    insert into public.workspace_usage_events(workspace_id,metric,units,reference_key) values(p_workspace_id,p_metric,p_units,p_reference_key)
    on conflict(workspace_id,metric,reference_key) do nothing;
    return jsonb_build_object('ok',true,'plan','internal','unlimited',true);
  end if;
  if now() >= sub.current_period_end then
    update public.workspace_subscriptions set current_period_start=date_trunc('month',now()), current_period_end=date_trunc('month',now())+interval '1 month', updated_at=now()
    where workspace_id=p_workspace_id returning * into sub;
  end if;
  quota := case sub.plan_id
    when 'free' then case p_metric when 'brands' then 1 else 0 end
    when 'starter' then case p_metric when 'monthly_videos' then 10 when 'monthly_images' then 50 when 'monthly_stories' then 30 when 'monthly_ai_requests' then 100 when 'brands' then 1 end
    when 'growth' then case p_metric when 'monthly_videos' then 30 when 'monthly_images' then 150 when 'monthly_stories' then 90 when 'monthly_ai_requests' then 400 when 'brands' then 3 end
    when 'business' then case p_metric when 'monthly_videos' then 80 when 'monthly_images' then 400 when 'monthly_stories' then 240 when 'monthly_ai_requests' then 1200 when 'brands' then 10 end
    else null end;
  if quota is null then return jsonb_build_object('ok',false,'reason','unknown_plan'); end if;
  if exists(select 1 from public.workspace_usage_events where workspace_id=p_workspace_id and metric=p_metric and reference_key=p_reference_key) then
    return jsonb_build_object('ok',true,'plan',sub.plan_id,'duplicate',true);
  end if;
  select coalesce(sum(units),0)::integer into used from public.workspace_usage_events where workspace_id=p_workspace_id and metric=p_metric and created_at >= sub.current_period_start;
  if used+p_units>quota then return jsonb_build_object('ok',false,'reason','limit_exceeded','metric',p_metric,'used',used,'requested',p_units,'limit',quota,'remaining',greatest(0,quota-used)); end if;
  insert into public.workspace_usage_events(workspace_id,metric,units,reference_key) values(p_workspace_id,p_metric,p_units,p_reference_key)
  on conflict(workspace_id,metric,reference_key) do nothing;
  return jsonb_build_object('ok',true,'plan',sub.plan_id,'used',used+p_units,'limit',quota);
end; $$;
revoke all on function public.aivanta_reserve_usage(uuid,text,integer,text) from public,anon,authenticated;
grant execute on function public.aivanta_reserve_usage(uuid,text,integer,text) to service_role;

-- New workspaces receive Free access immediately; no paid entitlements are granted.
create or replace function public.aivanta_init_workspace_subscription()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.workspace_subscriptions(workspace_id,plan_id,status) values(new.id,'free','active') on conflict(workspace_id) do nothing;
  return new;
end; $$;
revoke all on function public.aivanta_init_workspace_subscription() from public,anon,authenticated;
