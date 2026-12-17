-- Optional creator-selected video cover image.
alter table public.social_posts
  add column if not exists media_thumbnail_url text;

-- social_posts uses column-level grants; explicitly allow this new optional field.
grant insert (media_thumbnail_url)
  on public.social_posts to authenticated;
grant update (media_thumbnail_url)
  on public.social_posts to authenticated;
