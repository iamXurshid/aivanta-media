-- AIVANTA automatic short-video pipeline.
-- Run once in Supabase SQL Editor. No public policies: all writes use the server-side service-role key.

create table if not exists public.video_jobs (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null unique references public.articles(id) on delete cascade,
  status text not null default 'queued'
    check (status in ('queued','processing','rendered','publishing','published','partial_failed','failed')),
  script jsonb,
  video_url text,
  storage_path text,
  error text,
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  rendered_at timestamptz,
  published_at timestamptz
);
create index if not exists video_jobs_status_created_idx
  on public.video_jobs(status, created_at);

create table if not exists public.video_publications (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.video_jobs(id) on delete cascade,
  platform text not null check (platform in ('youtube','instagram','tiktok','facebook','linkedin','threads','x','telegram')),
  status text not null default 'pending'
    check (status in ('pending','publishing','published','failed')),
  external_id text,
  permalink text,
  error text,
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  unique(job_id, platform)
);
create index if not exists video_publications_job_idx
  on public.video_publications(job_id, platform);

alter table public.video_jobs enable row level security;
alter table public.video_publications enable row level security;
-- Intentionally no anon/authenticated policies. Server functions use SUPABASE_SERVICE_ROLE_KEY.
