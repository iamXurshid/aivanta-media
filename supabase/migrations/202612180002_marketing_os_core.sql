-- AIVANTA Marketing OS foundation: agency clients, channel accounts, campaigns and publishing.
-- Additive only. Keeps the existing Newsroom, Social MVP and legacy video publisher intact.
-- Apply after the Core foundation (202612150001_aivanta_core.sql).

create extension if not exists pgcrypto;

create table if not exists public.workspace_clients (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 160),
  slug text not null check (slug ~ '^[a-z0-9]+([_-][a-z0-9]+)*$'),
  status text not null default 'active' check (status in ('active','paused','archived')),
  timezone text not null default 'UTC',
  brand_profile jsonb not null default '{}'::jsonb,
  approval_required boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, slug),
  unique (id, workspace_id)
);
create index if not exists workspace_clients_workspace_idx
  on public.workspace_clients(workspace_id, status, created_at desc);

-- Tokens are encrypted by the server before insert. Never store provider tokens in plaintext.
-- The encryption key must be held only in Netlify environment variables.
create table if not exists public.social_accounts (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.workspace_clients(id) on delete cascade,
  platform text not null check (platform in ('instagram','facebook','threads','tiktok','youtube','telegram','linkedin','x')),
  external_account_id text not null,
  account_name text not null,
  account_handle text,
  account_url text,
  avatar_url text,
  scopes text[] not null default '{}',
  access_token_ciphertext text not null,
  refresh_token_ciphertext text,
  token_expires_at timestamptz,
  refresh_expires_at timestamptz,
  encryption_key_version text not null default 'v1',
  status text not null default 'connected' check (status in ('connected','expiring','reauthorization_required','disconnected','error')),
  last_verified_at timestamptz,
  last_error_code text,
  connected_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_id, platform, external_account_id),
  unique (id, client_id),
  unique (id, client_id, platform)
);
create index if not exists social_accounts_client_platform_idx
  on public.social_accounts(client_id, platform, status);

create table if not exists public.marketing_campaigns (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.workspace_clients(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 180),
  objective text,
  brief text not null default '',
  start_at timestamptz,
  end_at timestamptz,
  status text not null default 'draft' check (status in ('draft','active','paused','completed','archived')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, client_id),
  check (end_at is null or start_at is null or end_at >= start_at)
);
create index if not exists marketing_campaigns_client_idx
  on public.marketing_campaigns(client_id, status, created_at desc);

create table if not exists public.marketing_posts (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.workspace_clients(id) on delete cascade,
  campaign_id uuid,
  title text not null default '',
  content text not null default '',
  media jsonb not null default '[]'::jsonb,
  platform_variants jsonb not null default '{}'::jsonb,
  content_type text not null default 'post' check (content_type in ('post','story','reel','short','video','carousel','article')),
  status text not null default 'draft' check (status in ('draft','in_review','approved','scheduled','publishing','published','rejected','archived')),
  approval_status text not null default 'pending' check (approval_status in ('not_required','pending','approved','rejected')),
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, client_id),
  foreign key (campaign_id, client_id)
    references public.marketing_campaigns(id, client_id) on delete set null (campaign_id)
);
create index if not exists marketing_posts_client_created_idx
  on public.marketing_posts(client_id, created_at desc);
create index if not exists marketing_posts_campaign_idx
  on public.marketing_posts(campaign_id, created_at desc) where campaign_id is not null;

create table if not exists public.marketing_publications (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.workspace_clients(id) on delete cascade,
  post_id uuid not null,
  social_account_id uuid not null,
  platform text not null check (platform in ('instagram','facebook','threads','tiktok','youtube','telegram','linkedin','x')),
  scheduled_at timestamptz,
  status text not null default 'queued' check (status in ('queued','awaiting_approval','publishing','published','failed','review_required','cancelled')),
  idempotency_key text not null unique,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  external_post_id text,
  permalink text,
  published_at timestamptz,
  last_error_code text,
  last_error_message text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (post_id, client_id)
    references public.marketing_posts(id, client_id) on delete cascade,
  foreign key (social_account_id, client_id, platform)
    references public.social_accounts(id, client_id, platform) on delete restrict,
  unique (post_id, social_account_id)
);
create index if not exists marketing_publications_due_idx
  on public.marketing_publications(status, scheduled_at)
  where status in ('queued','awaiting_approval');
create index if not exists marketing_publications_client_idx
  on public.marketing_publications(client_id, created_at desc);

create table if not exists public.marketing_publication_attempts (
  id bigint generated always as identity primary key,
  publication_id uuid not null references public.marketing_publications(id) on delete cascade,
  attempt_number integer not null check (attempt_number > 0),
  outcome text not null check (outcome in ('started','published','failed','ambiguous')),
  error_code text,
  error_message text,
  external_post_id text,
  permalink text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (publication_id, attempt_number)
);
create index if not exists marketing_publication_attempts_publication_idx
  on public.marketing_publication_attempts(publication_id, attempt_number desc);

-- Workspace lookup for RLS. SECURITY DEFINER avoids recursive membership-policy evaluation.
create or replace function public.aivanta_client_workspace(target_client_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select c.workspace_id
  from public.workspace_clients c
  where c.id = target_client_id
  limit 1;
$$;

create or replace function public.aivanta_is_client_member(target_client_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(public.aivanta_is_workspace_member(
    public.aivanta_client_workspace(target_client_id)
  ), false);
$$;

revoke all on function public.aivanta_client_workspace(uuid) from public;
revoke all on function public.aivanta_is_client_member(uuid) from public;
grant execute on function public.aivanta_client_workspace(uuid) to service_role;
grant execute on function public.aivanta_is_client_member(uuid) to authenticated, service_role;

alter table public.workspace_clients enable row level security;
alter table public.social_accounts enable row level security;
alter table public.marketing_campaigns enable row level security;
alter table public.marketing_posts enable row level security;
alter table public.marketing_publications enable row level security;
alter table public.marketing_publication_attempts enable row level security;

drop policy if exists "workspace members read clients" on public.workspace_clients;
create policy "workspace members read clients"
  on public.workspace_clients for select to authenticated
  using (public.aivanta_is_workspace_member(workspace_id));

drop policy if exists "client members read social accounts" on public.social_accounts;
create policy "client members read social accounts"
  on public.social_accounts for select to authenticated
  using (public.aivanta_is_client_member(client_id));

drop policy if exists "client members read campaigns" on public.marketing_campaigns;
create policy "client members read campaigns"
  on public.marketing_campaigns for select to authenticated
  using (public.aivanta_is_client_member(client_id));

drop policy if exists "client members read posts" on public.marketing_posts;
create policy "client members read posts"
  on public.marketing_posts for select to authenticated
  using (public.aivanta_is_client_member(client_id));

drop policy if exists "client members read publications" on public.marketing_publications;
create policy "client members read publications"
  on public.marketing_publications for select to authenticated
  using (public.aivanta_is_client_member(client_id));

drop policy if exists "client members read publication attempts" on public.marketing_publication_attempts;
create policy "client members read publication attempts"
  on public.marketing_publication_attempts for select to authenticated
  using (exists (
    select 1 from public.marketing_publications p
    where p.id = publication_id
      and public.aivanta_is_client_member(p.client_id)
  ));

-- Client writes go through authenticated Netlify APIs and the service role.
-- Browser users receive read-only access. Token ciphertext is never selectable by authenticated users.
revoke all on public.workspace_clients, public.social_accounts, public.marketing_campaigns,
  public.marketing_posts, public.marketing_publications, public.marketing_publication_attempts
  from public, anon, authenticated;
grant select on public.workspace_clients, public.marketing_campaigns,
  public.marketing_posts, public.marketing_publications, public.marketing_publication_attempts
  to authenticated;
grant select (
  id, client_id, platform, external_account_id, account_name, account_handle,
  account_url, avatar_url, scopes, token_expires_at, refresh_expires_at,
  encryption_key_version, status, last_verified_at, last_error_code,
  connected_by, created_at, updated_at
) on public.social_accounts to authenticated;

grant all on public.workspace_clients, public.social_accounts, public.marketing_campaigns,
  public.marketing_posts, public.marketing_publications, public.marketing_publication_attempts
  to service_role;
grant usage, select on sequence public.marketing_publication_attempts_id_seq to service_role;
