-- Wave 5.3: allow aivanta_release_usage to release monthly_ai_requests reservations.
--
-- Root cause: 202612220007 added the monthly_ai_requests metric to aivanta_reserve_usage
-- (and to the workspace_usage_events metric check), but aivanta_release_usage, last defined in
-- 202612220006_release_confirmed_failed_usage.sql, still accepts only
-- monthly_videos, monthly_images, monthly_stories and brands. Every release of an AI request
-- reservation therefore returned {"ok":false,"reason":"invalid_request"} and the reservation row
-- stayed, so an AI request that never reached the provider still consumed 1 monthly AI request.
--
-- This migration only adds 'monthly_ai_requests' to the metric allow-list. Signature, return type,
-- SECURITY DEFINER, search_path, row locking, idempotent delete-by-reference and grants are unchanged.
-- Callers keep deciding WHEN a release is allowed (only when the provider was not dispatched or
-- definitively rejected the request); this function only decides WHICH reservation row is removed.
--
-- NOT APPLIED to Production or Staging. Apply only after separate explicit approval.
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
     or p_metric not in ('monthly_videos','monthly_images','monthly_stories','monthly_ai_requests','brands')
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
