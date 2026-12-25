-- Provide each Free Brand Profile with a starter asset for the local SVG logo editor.
create or replace function public.aivanta_create_workspace_client(
  p_workspace_id uuid,p_name text,p_slug text,p_timezone text,p_brand_profile jsonb,p_approval_required boolean,p_created_by uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare sub public.workspace_subscriptions%rowtype; quota integer; used integer; created public.workspace_clients%rowtype;
begin
  if p_workspace_id is null or p_name is null or length(trim(p_name))<2 or p_slug is null or length(trim(p_slug))<1 then
    return jsonb_build_object('ok',false,'reason','invalid_request');
  end if;
  select * into sub from public.workspace_subscriptions where workspace_id=p_workspace_id for update;
  if not found or sub.status not in ('active','trialing','grandfathered') then return jsonb_build_object('ok',false,'reason','subscription_inactive'); end if;
  if sub.status='grandfathered' and sub.plan_id='internal' then
    insert into public.workspace_clients(workspace_id,name,slug,timezone,brand_profile,approval_required,created_by)
    values(p_workspace_id,p_name,p_slug,coalesce(nullif(p_timezone,''),'UTC'),coalesce(p_brand_profile,'{}'::jsonb),coalesce(p_approval_required,true),p_created_by)
    returning * into created;
    return jsonb_build_object('ok',true,'client',to_jsonb(created),'unlimited',true);
  end if;
  quota:=case sub.plan_id when 'free' then 1 when 'starter' then 1 when 'growth' then 3 when 'business' then 10 else null end;
  if quota is null then return jsonb_build_object('ok',false,'reason','unknown_plan'); end if;
  select count(*)::integer into used from public.workspace_clients where workspace_id=p_workspace_id;
  if used>=quota then return jsonb_build_object('ok',false,'reason','limit_exceeded','metric','brands','used',used,'limit',quota,'remaining',0); end if;
  insert into public.workspace_clients(workspace_id,name,slug,timezone,brand_profile,approval_required,created_by)
  values(p_workspace_id,p_name,p_slug,coalesce(nullif(p_timezone,''),'UTC'),coalesce(p_brand_profile,'{}'::jsonb),coalesce(p_approval_required,true),p_created_by)
  returning * into created;
  if sub.plan_id='free' then
    insert into public.brand_assets(client_id,asset_type,title,status,prompt,provider,metadata,created_by)
    values(created.id,'logo','Free vector logo','brief','Editable local SVG logo starter. Customize the name, mark, colors and typography on this device.','local_svg',
      jsonb_build_object('free_plan',true,'editor','local_svg','ai_generation',false),p_created_by);
  end if;
  return jsonb_build_object('ok',true,'client',to_jsonb(created),'used',used+1,'limit',quota);
end; $$;
revoke all on function public.aivanta_create_workspace_client(uuid,text,text,text,jsonb,boolean,uuid) from public,anon,authenticated;
grant execute on function public.aivanta_create_workspace_client(uuid,text,text,text,jsonb,boolean,uuid) to service_role;

-- Backfill a local SVG starter asset for existing Free brands without overwriting assets.
insert into public.brand_assets(client_id,asset_type,title,status,prompt,provider,metadata)
select c.id,'logo','Free vector logo','brief',
  'Editable local SVG logo starter. Customize the name, mark, colors and typography on this device.',
  'local_svg',jsonb_build_object('free_plan',true,'editor','local_svg','ai_generation',false)
from public.workspace_clients c
join public.workspace_subscriptions s on s.workspace_id=c.workspace_id and s.plan_id='free'
where not exists(select 1 from public.brand_assets a where a.client_id=c.id and a.provider='local_svg' and a.asset_type='logo');
