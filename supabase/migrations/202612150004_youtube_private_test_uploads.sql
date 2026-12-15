-- Track admin-requested YouTube test uploads without publishing publicly.
create table if not exists public.youtube_private_test_uploads (
  id uuid primary key default gen_random_uuid(),
  video_job_id uuid not null references public.video_jobs(id) on delete cascade,
  admin_user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'queued' check (status in ('queued','uploading','uploaded','failed')),
  youtube_video_id text,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists youtube_private_test_uploads_admin_created_idx
  on public.youtube_private_test_uploads(admin_user_id, created_at desc);
alter table public.youtube_private_test_uploads enable row level security;
-- No client policies. Netlify service-role functions are the only access path.
