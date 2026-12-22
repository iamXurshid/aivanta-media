-- Atomically enforce brand-count limits at workspace client creation.
create or replace function public.aivanta_create_workspace_client(
  p_workspace_id uuid,
  p_name text,
  p_slug text,
  p_timezone text,
  p_brand_profile jsonb,
  p_approval_required boolean,
  p_created_by uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  sub public.workspace_subscriptions%rowtype;
  quota integer;
  used integer;
  created public.workspace_clients%rowtype;
begin
  if p_workspace_id is null or p_name is null or length(trim(p_name)) < 2
     or p_slug is null or length(trim(p_slug)) < 1 then
    return jsonb_build_object('ok',false,'reason','invalid_request');
  end if;
  select * into sub from public.workspace_subscriptions
   where workspace_id = p_workspace_id for update;
  if not found or sub.status not in ('active','trialing','grandfathered') then
    return jsonb_build_object('ok',false,'reason','subscription_inactive');
  end if;
  if sub.status = 'grandfathered' and sub.plan_id = 'internal' then
    insert into public.workspace_clients(workspace_id,name,slug,timezone,brand_profile,approval_required,created_by)
    values(p_workspace_id,p_name,p_slug,coalesce(nullif(p_timezone,''),'UTC'),coalesce(p_brand_profile,'{}'::jsonb),coalesce(p_approval_required,true),p_created_by)
    returning * into created;
    return jsonb_build_object('ok',true,'client',to_jsonb(created),'unlimited',true);
  end if;
  quota := case sub.plan_id when 'starter' then 1 when 'growth' then 3 when 'business' then 10 else null end;
  if quota is null then return jsonb_build_object('ok',false,'reason','unknown_plan'); end if;
  select count(*)::integer into used from public.workspace_clients where workspace_id=p_workspace_id;
  if used >= quota then
    return jsonb_build_object('ok',false,'reason','limit_exceeded','metric','brands','used',used,'limit',quota,'remaining',0);
  end if;
  insert into public.workspace_clients(workspace_id,name,slug,timezone,brand_profile,approval_required,created_by)
  values(p_workspace_id,p_name,p_slug,coalesce(nullif(p_timezone,''),'UTC'),coalesce(p_brand_profile,'{}'::jsonb),coalesce(p_approval_required,true),p_created_by)
  returning * into created;
  return jsonb_build_object('ok',true,'client',to_jsonb(created),'used',used+1,'limit',quota);
end;
$$;
revoke all on function public.aivanta_create_workspace_client(uuid,text,text,text,jsonb,boolean,uuid) from public,anon,authenticated;
grant execute on function public.aivanta_create_workspace_client(uuid,text,text,text,jsonb,boolean,uuid) to service_role;
