-- Free workspaces can try AI writing: 10 AI texts per calendar month.
-- Only the free quota and its monthly window change; paid plans, signature and grants stay the same.
create or replace function public.aivanta_reserve_usage(
  p_workspace_id uuid,p_metric text,p_units integer default 1,p_reference_key text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare sub public.workspace_subscriptions%rowtype; quota integer; used integer; inserted_id uuid;
begin
  if p_workspace_id is null or p_metric not in ('monthly_videos','monthly_images','monthly_stories','monthly_ai_requests','brands')
     or p_units is null or p_units<1 or p_units>1000 or p_reference_key is null or length(trim(p_reference_key))<8 then
    return jsonb_build_object('ok',false,'reason','invalid_request');
  end if;
  select * into sub from public.workspace_subscriptions where workspace_id=p_workspace_id for update;
  if not found or sub.status not in ('active','trialing','grandfathered','past_due') then
    return jsonb_build_object('ok',false,'reason','subscription_inactive');
  end if;
  if sub.status='grandfathered' and sub.plan_id='internal' then
    insert into public.workspace_usage_events(workspace_id,metric,units,reference_key) values(p_workspace_id,p_metric,p_units,p_reference_key)
      on conflict(workspace_id,metric,reference_key) do nothing;
    return jsonb_build_object('ok',true,'plan','internal','unlimited',true);
  end if;
  if sub.plan_id<>'free' and sub.status='active' and now()>=sub.current_period_end then
    if sub.cancel_at_period_end then
      update public.workspace_subscriptions set status='cancelled',updated_at=now() where workspace_id=p_workspace_id;
      return jsonb_build_object('ok',false,'reason','subscription_cancelled','period_end',sub.current_period_end);
    end if;
    update public.workspace_subscriptions set status='past_due',past_due_since=coalesce(past_due_since,sub.current_period_end),
      grace_period_end=coalesce(grace_period_end,sub.current_period_end+interval '3 days'),updated_at=now()
      where workspace_id=p_workspace_id returning * into sub;
  end if;
  if sub.plan_id<>'free' and sub.status='past_due' and (sub.grace_period_end is null or now()>=sub.grace_period_end) then
    update public.workspace_subscriptions set status='cancelled',updated_at=now() where workspace_id=p_workspace_id;
    return jsonb_build_object('ok',false,'reason','subscription_expired','period_end',sub.current_period_end);
  end if;
  quota:=case sub.plan_id
    when 'free' then case p_metric when 'brands' then 1 when 'monthly_ai_requests' then 10 else 0 end
    when 'starter' then case p_metric when 'monthly_videos' then 10 when 'monthly_images' then 50 when 'monthly_stories' then 30 when 'monthly_ai_requests' then 100 when 'brands' then 1 end
    when 'growth' then case p_metric when 'monthly_videos' then 30 when 'monthly_images' then 150 when 'monthly_stories' then 90 when 'monthly_ai_requests' then 400 when 'brands' then 3 end
    when 'business' then case p_metric when 'monthly_videos' then 80 when 'monthly_images' then 400 when 'monthly_stories' then 240 when 'monthly_ai_requests' then 1200 when 'brands' then 10 end
    else null end;
  if quota is null then return jsonb_build_object('ok',false,'reason','unknown_plan'); end if;
  if exists(select 1 from public.workspace_usage_events where workspace_id=p_workspace_id and metric=p_metric and reference_key=p_reference_key) then
    return jsonb_build_object('ok',true,'plan',sub.plan_id,'duplicate',true);
  end if;
  select coalesce(sum(units),0)::integer into used from public.workspace_usage_events
    where workspace_id=p_workspace_id and metric=p_metric
      and created_at>=case when sub.plan_id='free' and p_metric<>'brands' then greatest(sub.current_period_start,date_trunc('month',now())) else sub.current_period_start end
      and created_at<case when sub.plan_id='free' then 'infinity'::timestamptz when sub.status='past_due' then sub.grace_period_end else sub.current_period_end end;
  if used+p_units>quota then return jsonb_build_object('ok',false,'reason','limit_exceeded','metric',p_metric,
    'used',used,'requested',p_units,'limit',quota,'remaining',greatest(0,quota-used)); end if;
  insert into public.workspace_usage_events(workspace_id,metric,units,reference_key) values(p_workspace_id,p_metric,p_units,p_reference_key)
    on conflict(workspace_id,metric,reference_key) do nothing returning id into inserted_id;
  return jsonb_build_object('ok',true,'plan',sub.plan_id,'used',used+p_units,'limit',quota,'status',sub.status,'grace_period_end',sub.grace_period_end);
end; $$;
revoke all on function public.aivanta_reserve_usage(uuid,text,integer,text) from public,anon,authenticated;
grant execute on function public.aivanta_reserve_usage(uuid,text,integer,text) to service_role;
