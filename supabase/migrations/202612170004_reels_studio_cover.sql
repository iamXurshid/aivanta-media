-- Optional creator-selected video cover image.
alter table public.social_posts
  add column if not exists media_thumbnail_url text;
