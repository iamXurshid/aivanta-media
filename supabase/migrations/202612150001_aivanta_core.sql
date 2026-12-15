-- AIVANTA Core foundation
-- Additive migration: does not modify existing newsroom tables.
-- Apply through Supabase SQL Editor or the project's migration workflow.

create extension if not exists pgcrypto;

create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 120),
  slug text not null unique check (slug ~ '^[a-z0-9]+([_-][a-z0-9]+)*$'),
  status text not null default 'active' check (status in ('active', 'suspended', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'viewer' check (role in ('owner', 'admin', 'editor', 'analyst', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create table if not exists public.ai_agents (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  agent_key text not null,
  name text not null,
  module text not null check (module in ('newsroom', 'studio', 'distribution', 'analytics', 'trust', 'earn')),
  description text,
  provider text,
  model text,
  config jsonb not null default '{}'::jsonb,
  status text not null default 'draft' check (status in ('draft', 'active', 'paused', 'retired')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, agent_key)
);

create table if not exists public.agent_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  agent_id uuid references public.ai_agents(id) on delete set null,
  idempotency_key text,
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  trigger_type text not null default 'manual' check (trigger_type in ('manual', 'schedule', 'event', 'retry')),
  provider text,
  model text,
  input_summary jsonb not null default '{}'::jsonb,
  output_summary jsonb not null default '{}'::jsonb,
  error_code text,
  error_message text,
  started_at timestamptz,
  finished_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create unique index if not exists agent_runs_workspace_idempotency_idx
  on public.agent_runs(workspace_id, idempotency_key)
  where idempotency_key is not null;
create index if not exists agent_runs_workspace_created_idx
  on public.agent_runs(workspace_id, created_at desc);
create index if not exists ai_agents_workspace_module_idx
  on public.ai_agents(workspace_id, module, status);

create table if not exists public.content_assets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  asset_type text not null check (asset_type in ('article', 'script', 'image', 'audio', 'video', 'caption', 'other')),
  title text,
  status text not null default 'draft' check (status in ('draft', 'review', 'approved', 'published', 'archived', 'rejected')),
  storage_path text,
  public_url text,
  source_url text,
  metadata jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists content_assets_workspace_created_idx
  on public.content_assets(workspace_id, created_at desc);

-- Trusted server-side accounting inputs. No browser write policies are created.
create table if not exists public.revenue_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete restrict,
  source text not null,
  external_reference text,
  currency char(3) not null,
  gross_amount numeric(20, 6) not null check (gross_amount >= 0),
  eligible_amount numeric(20, 6) not null check (eligible_amount >= 0 and eligible_amount <= gross_amount),
  status text not null default 'pending' check (status in ('pending', 'verified', 'reversed', 'rejected')),
  occurred_at timestamptz not null,
  verified_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (workspace_id, source, external_reference)
);

create table if not exists public.reward_ledger (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete restrict,
  revenue_event_id uuid references public.revenue_events(id) on delete restrict,
  entry_type text not null check (entry_type in ('credit', 'debit', 'adjustment')),
  amount numeric(20, 6) not null check (amount > 0),
  currency char(3) not null,
  status text not null default 'pending' check (status in ('pending', 'available', 'paid', 'reversed')),
  policy_version text not null,
  idempotency_key text not null,
  description text,
  created_at timestamptz not null default now(),
  unique (workspace_id, idempotency_key)
);
create index if not exists reward_ledger_user_created_idx
  on public.reward_ledger(user_id, created_at desc);

create table if not exists public.audit_events (
  id bigint generated always as identity primary key,
  workspace_id uuid references public.workspaces(id) on delete set null,
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null,
  resource_type text not null,
  resource_id text,
  request_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists audit_events_workspace_created_idx
  on public.audit_events(workspace_id, created_at desc);

-- Membership helper: SECURITY DEFINER avoids recursive RLS evaluation on workspace_members.
create or replace function public.aivanta_is_workspace_member(target_workspace uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select exists (
    select 1
    from public.workspace_members wm
    where wm.workspace_id = target_workspace
      and wm.user_id = auth.uid()
  );
$$;

revoke all on function public.aivanta_is_workspace_member(uuid) from public;
grant execute on function public.aivanta_is_workspace_member(uuid) to authenticated;

alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.ai_agents enable row level security;
alter table public.agent_runs enable row level security;
alter table public.content_assets enable row level security;
alter table public.revenue_events enable row level security;
alter table public.reward_ledger enable row level security;
alter table public.audit_events enable row level security;

-- Read-only membership-scoped policies for the first foundation release.
drop policy if exists "members can read their workspaces" on public.workspaces;
create policy "members can read their workspaces"
  on public.workspaces for select to authenticated
  using (public.aivanta_is_workspace_member(id));

drop policy if exists "users can read their memberships" on public.workspace_members;
create policy "users can read their memberships"
  on public.workspace_members for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "members can read workspace agents" on public.ai_agents;
create policy "members can read workspace agents"
  on public.ai_agents for select to authenticated
  using (public.aivanta_is_workspace_member(workspace_id));

drop policy if exists "members can read workspace runs" on public.agent_runs;
create policy "members can read workspace runs"
  on public.agent_runs for select to authenticated
  using (public.aivanta_is_workspace_member(workspace_id));

drop policy if exists "members can read workspace assets" on public.content_assets;
create policy "members can read workspace assets"
  on public.content_assets for select to authenticated
  using (public.aivanta_is_workspace_member(workspace_id));

drop policy if exists "users can read their reward ledger" on public.reward_ledger;
create policy "users can read their reward ledger"
  on public.reward_ledger for select to authenticated
  using (
    user_id = auth.uid()
    and public.aivanta_is_workspace_member(workspace_id)
  );

-- revenue_events and audit_events intentionally have no authenticated policies.
-- Trusted server functions using the service role perform all writes.
