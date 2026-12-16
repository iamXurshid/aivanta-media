-- AIVANTA social publishing idempotency guard.
-- Apply after the existing video_jobs / video_publications schema is available.
-- Claims are intentionally durable: ambiguous external API outcomes must not be
-- retried automatically because a platform may already have accepted the post.

create table if not exists public.social_publish_claims (
  idempotency_key text primary key,
  job_id text not null,
  platform text not null check (platform in ('youtube', 'instagram', 'tiktok', 'facebook', 'linkedin', 'threads', 'x')),
  status text not null default 'claimed'
    check (status in ('claimed', 'published', 'review_required')),
  external_id text,
  permalink text,
  error_message text,
  claimed_at timestamptz not null default now(),
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (job_id, platform)
);

alter table public.social_publish_claims enable row level security;
revoke all on public.social_publish_claims from public, anon, authenticated;
grant select, insert, update on public.social_publish_claims to service_role;

create or replace function public.aivanta_claim_social_publication(
  p_job_id text,
  p_platform text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  inserted_count integer;
begin
  if nullif(trim(p_job_id), '') is null then
    raise exception 'p_job_id is required';
  end if;

  if p_platform not in ('youtube', 'instagram', 'tiktok', 'facebook', 'linkedin', 'threads', 'x') then
    raise exception 'Unsupported social platform';
  end if;

  insert into public.social_publish_claims (
    idempotency_key, job_id, platform, status
  )
  values (
    p_job_id || ':' || p_platform,
    p_job_id,
    p_platform,
    'claimed'
  )
  on conflict (job_id, platform) do nothing;

  get diagnostics inserted_count = row_count;
  return inserted_count = 1;
end;
$$;

revoke all on function public.aivanta_claim_social_publication(text, text)
  from public, anon, authenticated;
grant execute on function public.aivanta_claim_social_publication(text, text)
  to service_role;
