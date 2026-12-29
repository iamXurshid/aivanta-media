-- Rollback for supabase/migrations/20261229090000_release_monthly_ai_requests.sql
-- Restores public.aivanta_release_usage exactly as defined by
-- supabase/migrations/202612220006_release_confirmed_failed_usage.sql (the latest definition before Wave 5.3).
-- After rollback, releasing monthly_ai_requests again returns {"ok":false,"reason":"invalid_request"}.
-- Existing usage rows are not modified by this rollback.
-- Release a quota reservation only after a confirmed terminal provider failure.
-- The service-role-only RPC locks the subscription row to serialize with new reservations.
create or replace function public.aivanta_release_usage(
  p_workspace_id uuid,
  p_metric text,
  p_reference_key text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  released_units integer;
begin
  if p_workspace_id is null
     or p_metric not in ('monthly_videos','monthly_images','monthly_stories','brands')
     or p_reference_key is null
     or length(trim(p_reference_key)) < 8 then
    return jsonb_build_object('ok',false,'reason','invalid_request');
  end if;

  perform 1 from public.workspace_subscriptions
   where workspace_id = p_workspace_id for update;
  if not found then
    return jsonb_build_object('ok',false,'reason','subscription_not_found');
  end if;

  delete from public.workspace_usage_events
   where workspace_id = p_workspace_id
     and metric = p_metric
     and reference_key = p_reference_key
  returning units into released_units;

  if released_units is null then
    return jsonb_build_object('ok',true,'released',false,'reason','reservation_not_found');
  end if;

  return jsonb_build_object('ok',true,'released',true,'units',released_units);
end;
$$;

revoke all on function public.aivanta_release_usage(uuid,text,text) from public, anon, authenticated;
grant execute on function public.aivanta_release_usage(uuid,text,text) to service_role;
