-- AIVANTA Brand Strategy: persistent AI-generated marketing plans per client.
create table if not exists public.marketing_strategies (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.workspace_clients(id) on delete cascade,
  version integer not null default 1 check (version > 0),
  model text not null,
  strategy jsonb not null,
  input_snapshot jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (client_id, version)
);
create index if not exists marketing_strategies_client_created_idx
  on public.marketing_strategies(client_id, created_at desc);
alter table public.marketing_strategies enable row level security;
drop policy if exists "client members read marketing strategies" on public.marketing_strategies;
create policy "client members read marketing strategies"
  on public.marketing_strategies for select to authenticated
  using (public.aivanta_is_client_member(client_id));
revoke all on public.marketing_strategies from public, anon, authenticated;
grant select on public.marketing_strategies to authenticated;
grant all on public.marketing_strategies to service_role;
