-- Creative Production OS: private media bucket and auditable generation jobs.
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('aivanta-creative-assets','aivanta-creative-assets',false,12582912,
  array['image/png','image/jpeg','image/webp'])
on conflict (id) do update set public=false,file_size_limit=12582912,
  allowed_mime_types=excluded.allowed_mime_types;

create table if not exists public.creative_generation_jobs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.workspace_clients(id) on delete cascade,
  asset_id uuid references public.brand_assets(id) on delete set null,
  operation text not null check (operation in ('image_generation','video_plan')),
  status text not null default 'queued' check (status in ('queued','running','completed','failed')),
  provider text not null,
  model text,
  request jsonb not null default '{}'::jsonb,
  result jsonb not null default '{}'::jsonb,
  error_message text,
  created_by uuid references auth.users(id) on delete set null,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists creative_generation_jobs_client_created_idx
  on public.creative_generation_jobs(client_id,created_at desc);
alter table public.creative_generation_jobs enable row level security;
drop policy if exists "client members read creative jobs" on public.creative_generation_jobs;
create policy "client members read creative jobs" on public.creative_generation_jobs
  for select to authenticated using (public.aivanta_is_client_member(client_id));
revoke all on public.creative_generation_jobs from public,anon,authenticated;
grant select on public.creative_generation_jobs to authenticated;
grant all on public.creative_generation_jobs to service_role;
