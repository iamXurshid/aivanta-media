-- Durable idempotency ledger for AIVANTA's text-and-image Telegram news channel.
create table if not exists public.telegram_article_publications (
  article_id uuid primary key references public.articles(id) on delete cascade,
  status text not null default 'sending'
    check (status in ('sending','published','review_required')),
  telegram_message_id bigint,
  telegram_chat_id text,
  permalink text,
  error_message text,
  created_at timestamptz not null default now(),
  published_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists telegram_article_publications_status_idx
  on public.telegram_article_publications(status, created_at);

alter table public.telegram_article_publications enable row level security;
revoke all on public.telegram_article_publications from anon, authenticated;
grant all on public.telegram_article_publications to service_role;
