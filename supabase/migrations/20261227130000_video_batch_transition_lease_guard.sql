-- Atomically fence batch progress/state changes against active and expired leases.
create or replace function public.aivanta_patch_video_batch_with_lease(
  p_batch_id uuid,
  p_client_id uuid,
  p_lease_expires_at timestamptz,
  p_expected_job_id uuid,
  p_mode text,
  p_patch jsonb
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  locked_batch_id uuid;
  affected_rows integer;
begin
  if p_batch_id is null or p_client_id is null or p_lease_expires_at is null
     or p_mode not in ('active','recovery')
     or p_patch is null or jsonb_typeof(p_patch) <> 'object'
     or p_patch = '{}'::jsonb then
    return false;
  end if;

  if exists (
    select 1 from jsonb_object_keys(p_patch) as keys(patch_key)
    where patch_key not in (
      'status','lease_expires_at','current_job_id','last_error',
      'updated_at','next_index','submitted_count'
    )
  ) then
    return false;
  end if;

  if (p_patch ? 'status' and
      (jsonb_typeof(p_patch->'status') <> 'string' or
       p_patch->>'status' not in ('running','queued','paused','failed','completed')))
     or (p_patch ? 'lease_expires_at' and
      jsonb_typeof(p_patch->'lease_expires_at') not in ('string','null'))
     or (p_patch ? 'current_job_id' and
      jsonb_typeof(p_patch->'current_job_id') not in ('string','null'))
     or (p_patch ? 'last_error' and
      jsonb_typeof(p_patch->'last_error') not in ('string','null'))
     or (p_patch ? 'updated_at' and jsonb_typeof(p_patch->'updated_at') <> 'string')
     or (p_patch ? 'next_index' and
      (jsonb_typeof(p_patch->'next_index') <> 'number' or
       (p_patch->>'next_index') !~ '^[0-9]+$'))
     or (p_patch ? 'submitted_count' and
      (jsonb_typeof(p_patch->'submitted_count') <> 'number' or
       (p_patch->>'submitted_count') !~ '^[0-9]+$')) then
    return false;
  end if;

  if (p_patch ? 'next_index') <> (p_patch ? 'submitted_count')
     or ((p_patch ? 'next_index' or p_patch ? 'submitted_count') and p_expected_job_id is null) then
    return false;
  end if;

  if p_patch ? 'current_job_id' and jsonb_typeof(p_patch->'current_job_id') = 'string'
     and (p_patch->>'current_job_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;

  select batch.id
    into locked_batch_id
    from public.video_generation_batches as batch
   where batch.id = p_batch_id
     and batch.client_id = p_client_id
     and batch.status = 'running'
     and batch.current_job_id is not distinct from p_expected_job_id
     and batch.lease_expires_at = p_lease_expires_at
     and (
       (p_mode = 'active' and batch.lease_expires_at > now())
       or (p_mode = 'recovery' and batch.lease_expires_at <= now())
     )
   for update;

  if not found then
    return false;
  end if;

  update public.video_generation_batches as batch
     set status = case when p_patch ? 'status' then p_patch->>'status' else batch.status end,
         lease_expires_at = case when p_patch ? 'lease_expires_at' then (p_patch->>'lease_expires_at')::timestamptz else batch.lease_expires_at end,
         current_job_id = case when p_patch ? 'current_job_id' then (p_patch->>'current_job_id')::uuid else batch.current_job_id end,
         last_error = case when p_patch ? 'last_error' then p_patch->>'last_error' else batch.last_error end,
         updated_at = case when p_patch ? 'updated_at' then (p_patch->>'updated_at')::timestamptz else batch.updated_at end,
         next_index = case when p_patch ? 'next_index' then (p_patch->>'next_index')::integer else batch.next_index end,
         submitted_count = case when p_patch ? 'submitted_count' then (p_patch->>'submitted_count')::integer else batch.submitted_count end
   where batch.id = p_batch_id
     and batch.client_id = p_client_id;

  get diagnostics affected_rows = row_count;
  return affected_rows = 1;
end;
$$;

revoke all on function public.aivanta_patch_video_batch_with_lease(uuid,uuid,timestamptz,uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.aivanta_patch_video_batch_with_lease(uuid,uuid,timestamptz,uuid,text,jsonb) to service_role;
