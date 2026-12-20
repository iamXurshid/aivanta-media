create table if not exists public.social_oauth_states (
 state_hash text primary key,
 user_id uuid not null references auth.users(id) on delete cascade,
 client_id uuid not null references public.workspace_clients(id) on delete cascade,
 provider text not null check (provider in ('youtube','tiktok','linkedin','x','threads')),
 redirect_uri text not null, code_verifier text,
 expires_at timestamptz not null, used_at timestamptz,
 created_at timestamptz not null default now()
);
create index if not exists social_oauth_states_expiry_idx on public.social_oauth_states(expires_at);
alter table public.social_oauth_states enable row level security;
revoke all on public.social_oauth_states from public, anon, authenticated;
grant all on public.social_oauth_states to service_role;