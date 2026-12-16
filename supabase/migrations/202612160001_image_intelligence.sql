-- AIVANTA Image Intelligence provenance fields.
alter table public.articles add column if not exists image_credit text;
alter table public.articles add column if not exists image_source_url text;
alter table public.articles add column if not exists image_rights_status text not null default 'unverified';
alter table public.articles add column if not exists image_checked_at timestamptz;
create index if not exists articles_missing_image_idx on public.articles(published_at desc) where status='published' and image_url is null;
