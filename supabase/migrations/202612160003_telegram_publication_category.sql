-- Store the category on each Telegram publication so the publisher can rotate desks.
alter table public.telegram_article_publications
  add column if not exists category text;

create index if not exists telegram_article_publications_category_recent_idx
  on public.telegram_article_publications(category, published_at desc)
  where status = 'published';
