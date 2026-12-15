-- YouTube OAuth connection support for AIVANTA.
-- Run once in the Supabase SQL Editor before deploying the OAuth functions.

alter table public.video_platform_tokens
  drop constraint if exists video_platform_tokens_platform_check;

alter table public.video_platform_tokens
  add constraint video_platform_tokens_platform_check
  check (platform in ('youtube','instagram','tiktok'));

alter table public.video_platform_tokens
  add column if not exists channel_id text,
  add column if not exists channel_title text,
  add column if not exists channel_url text,
  add column if not exists connected_by uuid references auth.users(id) on delete set null;

create table if not exists public.youtube_oauth_states (
  state_hash text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  redirect_uri text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists youtube_oauth_states_expiry_idx
  on public.youtube_oauth_states(expires_at);
alter table public.youtube_oauth_states enable row level security;
-- No anon/authenticated policies. All access uses the Netlify service-role key.
