-- One-time, workspace-scoped Meta OAuth state records.
-- Access is restricted to trusted Netlify functions using the Supabase service role.
create table if not exists public.meta_oauth_states (
  state_hash text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  client_id uuid not null references public.workspace_clients(id) on delete cascade,
  provider text not null check (provider in ('instagram_login','facebook_login')),
  redirect_uri text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists meta_oauth_states_expiry_idx
  on public.meta_oauth_states(expires_at);
alter table public.meta_oauth_states enable row level security;
revoke all on public.meta_oauth_states from public, anon, authenticated;
grant all on public.meta_oauth_states to service_role;
