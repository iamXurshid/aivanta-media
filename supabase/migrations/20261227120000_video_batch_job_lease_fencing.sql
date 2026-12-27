-- Fence scene job status/provider updates by the exact active batch lease.
create or replace function public.aivanta_patch_video_batch_job_with_lease(
  p_batch_id uuid,
  p_client_id uuid,
  p_job_id uuid,
  p_lease_expires_at timestamptz,
  p_patch jsonb
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  locked_batch_id uuid;
  locked_job_id uuid;
  affected_rows integer;
begin
  if p_batch_id is null or p_client_id is null or p_job_id is null
     or p_lease_expires_at is null or p_patch is null or jsonb_typeof(p_patch) <> 'object'
     or p_patch->>'status' is null
     or p_patch->>'status' not in ('running','failed')
     or (p_patch ? 'provider_job_id' and jsonb_typeof(p_patch->'provider_job_id') <> 'string')
     or (p_patch ? 'provider_status' and jsonb_typeof(p_patch->'provider_status') <> 'string')
     or (p_patch ? 'error_message' and jsonb_typeof(p_patch->'error_message') not in ('string','null')) then
    return false;
  end if;

  if exists (
    select 1
      from jsonb_object_keys(p_patch) as keys(patch_key)
     where patch_key not in ('status','provider_job_id','provider_status','error_message')
  ) then
    return false;
  end if;

  select batch.id
    into locked_batch_id
    from public.video_generation_batches as batch
   where batch.id = p_batch_id
     and batch.client_id = p_client_id
     and batch.status = 'running'
     and batch.current_job_id = p_job_id
     and batch.lease_expires_at = p_lease_expires_at
     and batch.lease_expires_at > now()
   for update;

  if not found then
    return false;
  end if;

  select job.id
    into locked_job_id
    from public.creative_generation_jobs as job
   where job.id = p_job_id
     and job.client_id = p_client_id
     and job.batch_id = p_batch_id
     and job.operation = 'video_scene_generation'
     and job.status in ('queued','running')
   for update;

  if not found then
    return false;
  end if;

  update public.creative_generation_jobs as job
     set status = p_patch->>'status',
         provider_job_id = case when p_patch ? 'provider_job_id' then p_patch->>'provider_job_id' else job.provider_job_id end,
         provider_status = case when p_patch ? 'provider_status' then p_patch->>'provider_status' else job.provider_status end,
         error_message = case when p_patch ? 'error_message' then p_patch->>'error_message' else job.error_message end
   where job.id = p_job_id
     and job.client_id = p_client_id
     and job.batch_id = p_batch_id;

  get diagnostics affected_rows = row_count;
  return affected_rows = 1;
end;
$$;

revoke all on function public.aivanta_patch_video_batch_job_with_lease(uuid,uuid,uuid,timestamptz,jsonb) from public, anon, authenticated;
grant execute on function public.aivanta_patch_video_batch_job_with_lease(uuid,uuid,uuid,timestamptz,jsonb) to service_role;
