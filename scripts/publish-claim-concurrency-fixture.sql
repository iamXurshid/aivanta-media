-- Disposable CI schema for the production publication-claim RPC regression.
-- The function definition below is kept byte-for-byte equivalent in behavior to
-- pg_get_functiondef(public.aivanta_claim_marketing_publications(integer)) on
-- production as audited 2026-12-25. Update it alongside the authoritative migration.
create extension if not exists pgcrypto;

do $roles$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end;
$roles$;

create table public.workspace_clients (
  id uuid primary key,
  status text not null
);
create table public.marketing_posts (
  id uuid primary key,
  client_id uuid not null references public.workspace_clients(id),
  approval_status text not null,
  status text not null,
  content text not null default '',
  title text not null default '',
  content_type text not null default 'post',
  platform_variants jsonb not null default '{}'::jsonb,
  media jsonb not null default '[]'::jsonb
);
create table public.social_accounts (
  id uuid primary key,
  client_id uuid not null references public.workspace_clients(id),
  platform text not null,
  external_account_id text,
  account_name text,
  access_token_ciphertext text
);
create table public.marketing_publications (
  id uuid primary key,
  post_id uuid not null references public.marketing_posts(id),
  client_id uuid not null references public.workspace_clients(id),
  social_account_id uuid not null references public.social_accounts(id),
  status text not null,
  lease_token uuid,
  lease_expires_at timestamptz,
  last_error_code text,
  last_error_message text,
  updated_at timestamptz not null default now(),
  next_attempt_at timestamptz,
  scheduled_at timestamptz,
  created_at timestamptz not null default now(),
  attempt_count integer not null default 0,
  last_attempt_at timestamptz,
  platform text not null
);
create table public.marketing_publication_attempts (
  publication_id uuid not null references public.marketing_publications(id),
  attempt_number integer not null,
  outcome text not null,
  started_at timestamptz,
  error_code text,
  error_message text,
  finished_at timestamptz,
  primary key(publication_id, attempt_number)
);

-- Exact production function definition: empty search_path and schema-qualified objects.
create or replace function public.aivanta_claim_marketing_publications(batch_size integer default 5)
returns setof jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  item record;
  lease_id uuid;
  attempt_no integer;
begin
  update public.marketing_publications p
    set status = 'review_required',
        lease_token = null,
        lease_expires_at = null,
        last_error_code = 'WORKER_LEASE_EXPIRED',
        last_error_message = 'Worker lease expired; provider outcome is unknown. Reconcile before retrying.',
        updated_at = now()
    where p.status = 'publishing'
      and p.lease_expires_at < now();

  update public.marketing_publication_attempts a
    set outcome = 'ambiguous',
        error_code = 'WORKER_LEASE_EXPIRED',
        error_message = 'Worker lease expired; provider outcome is unknown.',
        finished_at = now()
    where a.outcome = 'started'
      and a.publication_id in (
        select p.id
        from public.marketing_publications p
        where p.status = 'review_required'
          and p.last_error_code = 'WORKER_LEASE_EXPIRED'
      );

  for item in
    select p.id
    from public.marketing_publications p
    join public.marketing_posts mp
      on mp.id = p.post_id and mp.client_id = p.client_id
    join public.workspace_clients wc
      on wc.id = p.client_id
    where p.status = 'queued'
      and (p.scheduled_at is null or p.scheduled_at <= now())
      and (p.next_attempt_at is null or p.next_attempt_at <= now())
      and wc.status = 'active'
      and mp.approval_status in ('approved','not_required')
      and mp.status not in ('rejected','archived')
    order by coalesce(p.scheduled_at, p.created_at), p.created_at
    limit greatest(1, least(coalesce(batch_size, 5), 20))
    for update of p skip locked
  loop
    lease_id := gen_random_uuid();

    update public.marketing_publications
      set status = 'publishing',
          lease_token = lease_id,
          lease_expires_at = now() + interval '4 minutes',
          attempt_count = attempt_count + 1,
          last_attempt_at = now(),
          updated_at = now()
      where id = item.id
      returning attempt_count into attempt_no;

    insert into public.marketing_publication_attempts
      (publication_id, attempt_number, outcome, started_at)
    values (item.id, attempt_no, 'started', now())
    on conflict (publication_id, attempt_number) do nothing;

    return query
      select jsonb_build_object(
        'publication_id', p.id,
        'client_id', p.client_id,
        'post_id', p.post_id,
        'social_account_id', p.social_account_id,
        'platform', p.platform,
        'attempt_number', p.attempt_count,
        'lease_token', p.lease_token,
        'content', mp.content,
        'title', mp.title,
        'content_type', mp.content_type,
        'platform_variant', coalesce(mp.platform_variants -> p.platform, '{}'::jsonb),
        'media', mp.media,
        'external_account_id', sa.external_account_id,
        'account_name', sa.account_name,
        'credentials_ciphertext', sa.access_token_ciphertext
      )
      from public.marketing_publications p
      join public.marketing_posts mp
        on mp.id = p.post_id and mp.client_id = p.client_id
      join public.social_accounts sa
        on sa.id = p.social_account_id and sa.client_id = p.client_id
      where p.id = item.id;
  end loop;
end;
$$;

revoke all on function public.aivanta_claim_marketing_publications(integer) from public, anon, authenticated;
grant execute on function public.aivanta_claim_marketing_publications(integer) to service_role;

-- Hold the first claimant's row lock so the second session overlaps the transaction.
create or replace function public.test_slow_claim_update()
returns trigger language plpgsql as $$
begin
  if old.status = 'queued' and new.status = 'publishing' then
    perform pg_sleep(0.8);
  end if;
  return new;
end;
$$;
create trigger test_slow_claim_update
before update on public.marketing_publications
for each row execute function public.test_slow_claim_update();
