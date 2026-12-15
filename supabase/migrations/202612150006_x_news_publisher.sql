-- AIVANTA X News Publisher: one publication record per article.
create table if not exists public.x_publications (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references public.articles(id) on delete cascade,
  status text not null default 'queued' check (status in ('queued','publishing','published','failed')),
  article_url text,
  x_post_id text unique,
  permalink text,
  attempts integer not null default 0 check (attempts >= 0),
  error text,
  started_at timestamptz,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(article_id)
);
create index if not exists x_publications_status_created_idx
  on public.x_publications(status, created_at desc);
alter table public.x_publications enable row level security;
revoke all on public.x_publications from anon, authenticated;
grant all on public.x_publications to service_role;
