-- Isolated Postgres fixture for concurrent publication claim regression.
-- This schema is disposable CI-only and is never applied to Supabase.
create extension if not exists pgcrypto;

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

-- The claim RPC itself is loaded from the production migration by the test script.



-- Artificially hold the first claimant's row lock so the second session
-- overlaps the transaction and must use SKIP LOCKED rather than duplicate it.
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
