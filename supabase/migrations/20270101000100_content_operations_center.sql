-- Content Operations Center 2.0: backward-compatible schema additions.
-- Adds media_folders, content_plans, Media Library metadata columns on brand_assets,
-- and calendar/status/hashtag/plan fields on marketing_posts.
-- All tables enforce RLS with workspace isolation; browser access is read-only (SELECT).

-- 1. Media Library folders
create table if not exists public.media_folders (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.workspace_clients(id) on delete cascade,
  parent_id uuid references public.media_folders(id) on delete set null,
  name text not null check (char_length(trim(name)) between 1 and 120),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, client_id)
);

create index if not exists media_folders_client_name_idx
  on public.media_folders(client_id, name);
create index if not exists media_folders_parent_idx
  on public.media_folders(parent_id) where parent_id is not null;

alter table public.media_folders enable row level security;

drop policy if exists "client members read media folders" on public.media_folders;
create policy "client members read media folders"
  on public.media_folders for select to authenticated
  using (public.aivanta_is_client_member(client_id));

revoke all on public.media_folders from public, anon, authenticated;
grant select on public.media_folders to authenticated;
grant all on public.media_folders to service_role;

-- 2. Additive Media Library metadata columns on existing brand_assets table
alter table public.brand_assets
  add column if not exists folder_id uuid,
  add column if not exists tags text[] not null default '{}',
  add column if not exists is_favorite boolean not null default false,
  add column if not exists last_used_at timestamptz,
  add column if not exists file_size_bytes bigint,
  add column if not exists mime_type text,
  add column if not exists width integer,
  add column if not exists height integer,
  add column if not exists duration_seconds numeric(10,2);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'brand_assets_folder_client_fkey'
  ) then
    alter table public.brand_assets
      add constraint brand_assets_folder_client_fkey
      foreign key (folder_id, client_id)
      references public.media_folders(id, client_id)
      on delete set null (folder_id);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'brand_assets_file_size_nonneg_check'
  ) then
    alter table public.brand_assets
      add constraint brand_assets_file_size_nonneg_check
      check (file_size_bytes is null or file_size_bytes >= 0);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'brand_assets_dimensions_pos_check'
  ) then
    alter table public.brand_assets
      add constraint brand_assets_dimensions_pos_check
      check ((width is null or width > 0) and (height is null or height > 0));
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'brand_assets_duration_nonneg_check'
  ) then
    alter table public.brand_assets
      add constraint brand_assets_duration_nonneg_check
      check (duration_seconds is null or duration_seconds >= 0);
  end if;
end $$;

create index if not exists brand_assets_client_folder_idx
  on public.brand_assets(client_id, folder_id) where folder_id is not null;
create index if not exists brand_assets_client_favorite_idx
  on public.brand_assets(client_id, created_at desc) where is_favorite = true;
create index if not exists brand_assets_client_last_used_idx
  on public.brand_assets(client_id, last_used_at desc) where last_used_at is not null;
create index if not exists brand_assets_tags_gin_idx
  on public.brand_assets using gin(tags);

-- 3. Content Planning table (weekly/monthly plans + AI draft plans)
create table if not exists public.content_plans (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.workspace_clients(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 2 and 180),
  period_type text not null default 'weekly' check (period_type in ('weekly','monthly')),
  start_date date not null,
  end_date date not null,
  goals text not null default '',
  platform_targets jsonb not null default '{}'::jsonb,
  topics jsonb not null default '[]'::jsonb,
  frequency text not null default '',
  ai_prompt text not null default '',
  plan_items jsonb not null default '[]'::jsonb,
  status text not null default 'draft' check (status in ('draft','approved','archived')),
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date >= start_date),
  unique (id, client_id)
);

create index if not exists content_plans_client_period_idx
  on public.content_plans(client_id, start_date desc, end_date desc);

alter table public.content_plans enable row level security;

drop policy if exists "client members read content plans" on public.content_plans;
create policy "client members read content plans"
  on public.content_plans for select to authenticated
  using (public.aivanta_is_client_member(client_id));

revoke all on public.content_plans from public, anon, authenticated;
grant select on public.content_plans to authenticated;
grant all on public.content_plans to service_role;

-- 4. Backward-compatible Content Management & Calendar additions on marketing_posts
alter table public.marketing_posts
  add column if not exists scheduled_at timestamptz,
  add column if not exists hashtags text[] not null default '{}',
  add column if not exists target_platforms text[] not null default '{}',
  add column if not exists content_plan_id uuid;

do $$
declare
  c_name text;
begin
  -- Replace existing status check constraint to add 'in_progress' and 'failed'
  -- while preserving all existing status values.
  for c_name in
    select conname
    from pg_constraint
    where conrelid = 'public.marketing_posts'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%status%'
      and pg_get_constraintdef(oid) not ilike '%approval_status%'
  loop
    execute format('alter table public.marketing_posts drop constraint if exists %I', c_name);
  end loop;

  alter table public.marketing_posts
    add constraint marketing_posts_status_check
    check (status in (
      'draft',
      'in_progress',
      'in_review',
      'approved',
      'scheduled',
      'publishing',
      'published',
      'failed',
      'rejected',
      'archived'
    ));

  if not exists (
    select 1 from pg_constraint where conname = 'marketing_posts_content_plan_client_fkey'
  ) then
    alter table public.marketing_posts
      add constraint marketing_posts_content_plan_client_fkey
      foreign key (content_plan_id, client_id)
      references public.content_plans(id, client_id)
      on delete set null (content_plan_id);
  end if;
end $$;

create index if not exists marketing_posts_client_scheduled_idx
  on public.marketing_posts(client_id, scheduled_at) where scheduled_at is not null;
create index if not exists marketing_posts_client_status_updated_idx
  on public.marketing_posts(client_id, status, updated_at desc);
create index if not exists marketing_posts_content_plan_idx
  on public.marketing_posts(content_plan_id) where content_plan_id is not null;
