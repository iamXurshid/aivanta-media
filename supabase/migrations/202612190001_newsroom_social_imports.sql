-- Link a published Newsroom article to one client-scoped Marketing Studio draft.
-- Additive, service-role-only import ledger. Apply with the rest of the pending migrations.
create table if not exists public.newsroom_social_imports (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.workspace_clients(id) on delete cascade,
  article_id uuid not null references public.articles(id) on delete cascade,
  marketing_post_id uuid not null references public.marketing_posts(id) on delete cascade,
  imported_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (client_id, article_id),
  unique (marketing_post_id)
);
create index if not exists newsroom_social_imports_client_created_idx
  on public.newsroom_social_imports(client_id, created_at desc);
alter table public.newsroom_social_imports enable row level security;
revoke all on public.newsroom_social_imports from anon, authenticated;
grant all on public.newsroom_social_imports to service_role;
