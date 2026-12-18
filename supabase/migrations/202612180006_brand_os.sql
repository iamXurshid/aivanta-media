-- AIVANTA Brand OS: versioned visual identity systems and creative asset registry.
create table if not exists public.brand_identity_versions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.workspace_clients(id) on delete cascade,
  version integer not null check (version > 0),
  identity jsonb not null,
  input_snapshot jsonb not null default '{}'::jsonb,
  status text not null default 'draft' check (status in ('draft','approved','archived')),
  created_by uuid references auth.users(id) on delete set null,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  unique(client_id,version)
);
create index if not exists brand_identity_versions_client_idx
  on public.brand_identity_versions(client_id,version desc);
alter table public.brand_identity_versions enable row level security;
drop policy if exists "client members read brand identities" on public.brand_identity_versions;
create policy "client members read brand identities" on public.brand_identity_versions
  for select to authenticated using (public.aivanta_is_client_member(client_id));
revoke all on public.brand_identity_versions from public,anon,authenticated;
grant select on public.brand_identity_versions to authenticated;
grant all on public.brand_identity_versions to service_role;

create table if not exists public.brand_assets (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.workspace_clients(id) on delete cascade,
  identity_version_id uuid references public.brand_identity_versions(id) on delete set null,
  asset_type text not null check (asset_type in ('logo','logo_variant','brandbook','social_template','banner','product_image','ad_creative','font','other')),
  title text not null,
  status text not null default 'brief' check (status in ('brief','queued','generating','review','approved','rejected','failed','archived')),
  prompt text not null default '',
  storage_path text,
  public_url text,
  provider text,
  provider_job_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists brand_assets_client_created_idx
  on public.brand_assets(client_id,created_at desc);
alter table public.brand_assets enable row level security;
drop policy if exists "client members read brand assets" on public.brand_assets;
create policy "client members read brand assets" on public.brand_assets
  for select to authenticated using (public.aivanta_is_client_member(client_id));
revoke all on public.brand_assets from public,anon,authenticated;
grant select on public.brand_assets to authenticated;
grant all on public.brand_assets to service_role;
