-- Safe minimal migration for AUD-03: restore authenticated column-level INSERT/UPDATE
-- grants on public.social_posts.media_thumbnail_url without changing RLS or other grants.
alter table public.social_posts
  add column if not exists media_thumbnail_url text;

grant insert (media_thumbnail_url)
  on public.social_posts to authenticated;
grant update (media_thumbnail_url)
  on public.social_posts to authenticated;
