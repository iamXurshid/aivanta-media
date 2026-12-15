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

-- Register the dedicated AI agent in Agent Manager as soon as this migration is applied.
insert into public.ai_agents (
  workspace_id, agent_key, name, module, description, provider, model, config, status
)
select
  w.id,
  'x-news-publisher',
  'X News Publisher',
  'distribution',
  'Creates factual image-led X news posts that direct readers to full AIVANTA articles. Does not publish video.',
  'gemini',
  'gemini-3.8-flash',
  jsonb_build_object(
    'managed_workflow', true,
    'system_prompt', 'Act as AIVANTA News Publisher. Create concise, factual, image-led news teasers with a clear link to the full article. Never invent facts or imply old news is breaking.'
  ),
  'active'
from public.workspaces w
where w.slug = 'aivanta'
on conflict (workspace_id, agent_key) do update
set name = excluded.name,
    description = excluded.description,
    config = excluded.config,
    updated_at = now();
