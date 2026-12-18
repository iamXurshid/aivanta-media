-- Budget-capped video scene batches. Apply after 202612180009_video_render_queue.sql.
create table if not exists public.video_generation_batches (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.workspace_clients(id) on delete cascade,
  plan_asset_id uuid not null references public.brand_assets(id) on delete cascade,
  scene_numbers integer[] not null,
  next_index integer not null default 0 check (next_index >= 0),
  clip_limit integer not null check (clip_limit between 1 and 10),
  submitted_count integer not null default 0 check (submitted_count >= 0),
  status text not null default 'queued'
    check (status in ('queued','running','paused','completed','failed')),
  current_job_id uuid references public.creative_generation_jobs(id) on delete set null,
  lease_expires_at timestamptz,
  last_error text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (cardinality(scene_numbers) between 1 and 10),
  check (next_index <= cardinality(scene_numbers)),
  check (submitted_count <= clip_limit)
);
alter table public.video_generation_batches enable row level security;
drop policy if exists "client members read video batches" on public.video_generation_batches;
create policy "client members read video batches" on public.video_generation_batches
  for select to authenticated using (public.aivanta_is_client_member(client_id));
revoke all on public.video_generation_batches from public,anon,authenticated;
grant select on public.video_generation_batches to authenticated;
grant all on public.video_generation_batches to service_role;

alter table public.creative_generation_jobs
  add column if not exists batch_id uuid references public.video_generation_batches(id) on delete set null;

create index if not exists video_generation_batches_queue_idx
  on public.video_generation_batches(status,created_at)
  where status in ('queued','running');
create index if not exists video_generation_batches_client_idx
  on public.video_generation_batches(client_id,created_at desc);
create index if not exists creative_generation_jobs_batch_idx
  on public.creative_generation_jobs(batch_id,created_at)
  where batch_id is not null;

comment on table public.video_generation_batches is
  'User-approved batches submit at most ten paid 8-second scene generations; one scene is dispatched per scheduled worker run.';
