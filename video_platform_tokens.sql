-- Private OAuth token cache for AIVANTA social publishing.
-- Run in Supabase SQL Editor. Service-role only; never expose tokens to browser clients.
create table if not exists public.video_platform_tokens (
  platform text primary key check (platform in ('instagram','tiktok','facebook','linkedin','threads','x')),
  access_token text not null,
  refresh_token text,
  expires_at timestamptz,
  refresh_expires_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.video_platform_tokens enable row level security;
-- Intentionally no anon/authenticated policies.
