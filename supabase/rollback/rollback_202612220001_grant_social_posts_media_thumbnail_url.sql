-- ROLLBACK for supabase/migrations/202612220001_grant_social_posts_media_thumbnail_url.sql
-- NOT APPLIED. Removes only the column-level INSERT/UPDATE grants on
-- public.social_posts.media_thumbnail_url from authenticated.
-- Does not drop the column (stored cover URLs are kept) and does not change RLS.

revoke insert (media_thumbnail_url) on public.social_posts from authenticated;
revoke update (media_thumbnail_url) on public.social_posts from authenticated;
