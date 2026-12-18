-- Per-client bring-your-own-credentials support.
-- Values are encrypted in Netlify Functions before reaching Supabase.
alter table public.social_accounts
  add column if not exists auth_method text not null default 'manual_token'
    check (auth_method in ('manual_token','oauth')),
  add column if not exists credential_format text not null default 'json'
    check (credential_format in ('json','bearer','api_key','oauth_bundle')),
  add column if not exists credential_label text,
  add column if not exists connected_at timestamptz not null default now(),
  add column if not exists last_used_at timestamptz;

create index if not exists social_accounts_client_status_idx
  on public.social_accounts(client_id, status, platform);

comment on column public.social_accounts.access_token_ciphertext is
  'AES-256-GCM encrypted JSON credential bundle. Decrypt only in trusted server functions; never return to browsers or agents.';
comment on column public.social_accounts.refresh_token_ciphertext is
  'Optional separately encrypted refresh token. Never return to browsers or agents.';
