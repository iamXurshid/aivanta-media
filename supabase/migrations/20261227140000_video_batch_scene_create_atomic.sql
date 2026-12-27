-- Create the scene asset and job atomically while holding the exact active batch lease.
create or replace function public.aivanta_create_video_batch_scene_with_lease(
  p_batch_id uuid,
  p_client_id uuid,
  p_lease_expires_at timestamptz,
  p_scene_number integer,
  p_idempotency_key text,
  p_asset jsonb,
  p_job jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  batch_row public.video_generation_batches%rowtype;
  asset_row public.brand_assets%rowtype;
  job_row public.creative_generation_jobs%rowtype;
begin
  if p_batch_id is null or p_client_id is null or p_lease_expires_at is null
     or p_scene_number is null or p_scene_number <= 0
     or p_idempotency_key is null
     or p_asset is null or jsonb_typeof(p_asset) <> 'object'
     or p_job is null or jsonb_typeof(p_job) <> 'object' then
    return jsonb_build_object('lease_lost',true);
  end if;

  if exists (
    select 1 from jsonb_object_keys(p_asset) as keys(k)
     where k not in ('asset_type','title','status','prompt','provider','metadata')
  ) or exists (
    select 1 from jsonb_object_keys(p_job) as keys(k)
     where k not in ('operation','status','provider','model','idempotency_key','request','created_by','started_at')
  ) then
    return jsonb_build_object('invalid_payload',true);
  end if;

  if p_asset->>'asset_type' <> 'other'
     or p_asset->>'status' <> 'generating'
     or p_asset->>'provider' <> 'elevenlabs'
     or jsonb_typeof(p_asset->'metadata') <> 'object'
     or p_asset->'metadata'->>'batch_id' <> p_batch_id::text
     or p_asset->'metadata'->>'scene_number' <> p_scene_number::text
     or jsonb_typeof(p_job->'request') <> 'object'
     or p_job->>'operation' <> 'video_scene_generation'
     or p_job->>'status' <> 'queued'
     or p_job->>'provider' <> 'elevenlabs'
     or p_job->>'idempotency_key' <> p_idempotency_key then
    return jsonb_build_object('invalid_payload',true);
  end if;

  select * into batch_row
    from public.video_generation_batches as batch
   where batch.id = p_batch_id
     and batch.client_id = p_client_id
     and batch.status = 'running'
     and batch.current_job_id is null
     and batch.lease_expires_at = p_lease_expires_at
     and batch.lease_expires_at > now()
     and batch.scene_numbers[batch.next_index + 1] = p_scene_number
     and p_idempotency_key = batch.plan_asset_id::text || ':scene:' || p_scene_number::text
   for update;

  if not found then
    return jsonb_build_object('lease_lost',true);
  end if;

  if p_asset->'metadata'->>'parent_asset_id' <> batch_row.plan_asset_id::text
     or p_asset->'metadata'->>'media_type' <> 'video/mp4' then
    return jsonb_build_object('invalid_payload',true);
  end if;

  select * into job_row
    from public.creative_generation_jobs as job
   where job.client_id = p_client_id
     and job.idempotency_key = p_idempotency_key
   limit 1
   for update;

  if found then
    if job_row.batch_id is distinct from p_batch_id
       or job_row.operation <> 'video_scene_generation'
       or job_row.scene_number is distinct from p_scene_number
       or job_row.parent_asset_id is distinct from batch_row.plan_asset_id then
      return jsonb_build_object('conflict',true);
    end if;

    select * into asset_row
      from public.brand_assets as asset
     where asset.id = job_row.asset_id
       and asset.client_id = p_client_id;
    if not found then
      return jsonb_build_object('conflict',true);
    end if;

    update public.video_generation_batches
       set current_job_id = job_row.id, updated_at = now()
     where id = p_batch_id and client_id = p_client_id and current_job_id is null;

    return jsonb_build_object('asset',to_jsonb(asset_row),'job',to_jsonb(job_row),'reused',true);
  end if;

  insert into public.brand_assets (
    client_id,asset_type,title,status,prompt,provider,metadata
  ) values (
    p_client_id,p_asset->>'asset_type',p_asset->>'title',p_asset->>'status',
    p_asset->>'prompt',p_asset->>'provider',p_asset->'metadata'
  ) returning * into asset_row;

  insert into public.creative_generation_jobs (
    client_id,asset_id,parent_asset_id,scene_number,batch_id,operation,status,
    provider,model,idempotency_key,request,created_by,started_at
  ) values (
    p_client_id,asset_row.id,batch_row.plan_asset_id,p_scene_number,p_batch_id,
    p_job->>'operation',p_job->>'status',p_job->>'provider',p_job->>'model',
    p_idempotency_key,p_job->'request',nullif(p_job->>'created_by','')::uuid,
    coalesce(nullif(p_job->>'started_at','')::timestamptz,now())
  )
  on conflict (client_id,idempotency_key) where idempotency_key is not null
  do nothing
  returning * into job_row;

  if not found then
    delete from public.brand_assets where id = asset_row.id and client_id = p_client_id;
    select * into job_row
      from public.creative_generation_jobs as job
     where job.client_id = p_client_id and job.idempotency_key = p_idempotency_key
     limit 1
     for update;
    if not found or job_row.batch_id is distinct from p_batch_id
       or job_row.operation <> 'video_scene_generation'
       or job_row.scene_number is distinct from p_scene_number
       or job_row.parent_asset_id is distinct from batch_row.plan_asset_id then
      return jsonb_build_object('conflict',true);
    end if;
    select * into asset_row from public.brand_assets as asset
     where asset.id = job_row.asset_id and asset.client_id = p_client_id;
    if not found then return jsonb_build_object('conflict',true); end if;
    update public.video_generation_batches
       set current_job_id = job_row.id, updated_at = now()
     where id = p_batch_id and client_id = p_client_id and current_job_id is null;
    return jsonb_build_object('asset',to_jsonb(asset_row),'job',to_jsonb(job_row),'reused',true);
  end if;

  update public.brand_assets as asset
     set metadata = coalesce(asset.metadata,'{}'::jsonb) || jsonb_build_object('job_id',job_row.id)
   where asset.id = asset_row.id and asset.client_id = p_client_id
  returning * into asset_row;

  update public.video_generation_batches
     set current_job_id = job_row.id, updated_at = now()
   where id = p_batch_id and client_id = p_client_id and current_job_id is null;

  return jsonb_build_object('asset',to_jsonb(asset_row),'job',to_jsonb(job_row),'reused',false);
end;
$$;

revoke all on function public.aivanta_create_video_batch_scene_with_lease(uuid,uuid,timestamptz,integer,text,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.aivanta_create_video_batch_scene_with_lease(uuid,uuid,timestamptz,integer,text,jsonb,jsonb) to service_role;
