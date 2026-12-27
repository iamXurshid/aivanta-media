-- Atomically fence render-output asset writes against the current running job attempt.
-- Locking the job row serializes this write with claims, recovery and terminal transitions.
create or replace function public.aivanta_patch_video_render_asset_with_lease(
  p_job_id uuid,
  p_client_id uuid,
  p_asset_id uuid,
  p_started_at timestamptz,
  p_patch jsonb
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  locked_job_id uuid;
  affected_rows integer;
begin
  if p_job_id is null or p_client_id is null or p_asset_id is null or p_started_at is null
     or p_patch is null or jsonb_typeof(p_patch) <> 'object'
     or not (p_patch ? 'status')
     or p_patch->>'status' is null
     or p_patch->>'status' not in ('review','failed')
     or (p_patch ? 'metadata' and jsonb_typeof(p_patch->'metadata') <> 'object') then
    return false;
  end if;

  if exists (
    select 1
      from jsonb_object_keys(p_patch) as keys(patch_key)
     where patch_key not in ('status','storage_path','provider','metadata','updated_at')
  ) then
    return false;
  end if;

  select job.id
    into locked_job_id
    from public.creative_generation_jobs as job
   where job.id = p_job_id
     and job.client_id = p_client_id
     and job.asset_id = p_asset_id
     and job.operation = 'video_render'
     and job.status = 'running'
     and job.started_at = p_started_at
   for update;

  if not found then
    return false;
  end if;

  update public.brand_assets as asset
     set status = p_patch->>'status',
         storage_path = case when p_patch ? 'storage_path' then p_patch->>'storage_path' else asset.storage_path end,
         provider = case when p_patch ? 'provider' then p_patch->>'provider' else asset.provider end,
         metadata = case when p_patch ? 'metadata' then p_patch->'metadata' else asset.metadata end,
         updated_at = case when p_patch ? 'updated_at' then (p_patch->>'updated_at')::timestamptz else now() end
   where asset.id = p_asset_id
     and asset.client_id = p_client_id
     and asset.metadata->>'job_id' = p_job_id::text;

  get diagnostics affected_rows = row_count;
  return affected_rows = 1;
end;
$$;

revoke all on function public.aivanta_patch_video_render_asset_with_lease(uuid,uuid,uuid,timestamptz,jsonb) from public, anon, authenticated;
grant execute on function public.aivanta_patch_video_render_asset_with_lease(uuid,uuid,uuid,timestamptz,jsonb) to service_role;
