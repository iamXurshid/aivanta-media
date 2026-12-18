-- Video scene generation: provider task tracking and private MP4 storage.
-- Apply after 202612180007_creative_production.sql.
alter table public.creative_generation_jobs
  drop constraint if exists creative_generation_jobs_operation_check;
alter table public.creative_generation_jobs
  add constraint creative_generation_jobs_operation_check
  check (operation in ('image_generation','video_plan','video_scene_generation'));

alter table public.creative_generation_jobs
  add column if not exists parent_asset_id uuid references public.brand_assets(id) on delete cascade,
  add column if not exists scene_number integer,
  add column if not exists provider_job_id text,
  add column if not exists provider_status text,
  add column if not exists idempotency_key text,
  add column if not exists last_polled_at timestamptz;

alter table public.creative_generation_jobs
  drop constraint if exists creative_generation_jobs_scene_number_check;
alter table public.creative_generation_jobs
  add constraint creative_generation_jobs_scene_number_check
  check (scene_number is null or scene_number > 0);

create unique index if not exists creative_generation_jobs_client_idempotency_uidx
  on public.creative_generation_jobs(client_id,idempotency_key)
  where idempotency_key is not null;

create index if not exists creative_generation_jobs_provider_job_idx
  on public.creative_generation_jobs(provider,provider_job_id)
  where provider_job_id is not null;

-- The same private bucket now stores provider-generated MP4 scene clips as well as images.
update storage.buckets
set public = false,
    file_size_limit = 314572800,
    allowed_mime_types = array['image/png','image/jpeg','image/webp','video/mp4']
where id = 'aivanta-creative-assets';

comment on column public.creative_generation_jobs.provider_job_id is
  'Asynchronous provider task ID. Never resubmit when a submission outcome is unknown.';
comment on column public.creative_generation_jobs.idempotency_key is
  'One provider submission per video plan scene; prevents duplicate paid generations.';
