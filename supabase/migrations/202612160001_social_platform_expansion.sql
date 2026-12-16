-- Expand AIVANTA's private social publishing registry for the planned integrations.
-- Safe to run after the existing video pipeline and token tables have been created.

alter table public.video_publications
  drop constraint if exists video_publications_platform_check;
alter table public.video_publications
  add constraint video_publications_platform_check
  check (platform in ('youtube','instagram','tiktok','facebook','linkedin','threads','x','telegram'));

alter table public.video_platform_tokens
  drop constraint if exists video_platform_tokens_platform_check;
alter table public.video_platform_tokens
  add constraint video_platform_tokens_platform_check
  check (platform in ('youtube','instagram','tiktok','facebook','linkedin','threads','x'));

alter table public.social_publish_claims
  drop constraint if exists social_publish_claims_platform_check;
alter table public.social_publish_claims
  add constraint social_publish_claims_platform_check
  check (platform in ('youtube','instagram','tiktok','facebook','linkedin','threads','x'));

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
  if p_platform not in ('youtube','instagram','tiktok','facebook','linkedin','threads','x') then
    raise exception 'Unsupported social platform';
  end if;
  insert into public.social_publish_claims (idempotency_key, job_id, platform, status)
  values (p_job_id || ':' || p_platform, p_job_id, p_platform, 'claimed')
  on conflict (job_id, platform) do nothing;
  get diagnostics inserted_count = row_count;
  return inserted_count = 1;
end;
$$;

revoke all on function public.aivanta_claim_social_publication(text, text)
  from public, anon, authenticated;
grant execute on function public.aivanta_claim_social_publication(text, text)
  to service_role;
