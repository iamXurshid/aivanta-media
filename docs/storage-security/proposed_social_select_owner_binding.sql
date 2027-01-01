-- PROPOSAL ONLY. Not a migration. Do NOT apply without separate explicit approval.
-- Phase 4: Production aivanta-social SELECT policy lacks the author-folder binding that Staging has.
-- Adds: the object must be in the post author's folder.
begin;
drop policy if exists "social media follows post visibility" on storage.objects;
create policy "social media follows post visibility"
on storage.objects for select
to anon, authenticated
using (
  bucket_id = 'aivanta-social'
  and exists (
    select 1 from public.social_posts p
    where (storage.foldername(storage.objects.name))[1] = p.author_id::text
      and (
        p.media_path = storage.objects.name
        or split_part(split_part(coalesce(p.media_url, ''), '?', 1), '/storage/v1/object/public/aivanta-social/', 2) = storage.objects.name
        or split_part(split_part(coalesce(p.media_url, ''), '?', 1), '/storage/v1/object/sign/aivanta-social/', 2) = storage.objects.name
        or split_part(coalesce(p.media_url, ''), 'storage://aivanta-social/', 2) = storage.objects.name
        or split_part(split_part(coalesce(p.media_thumbnail_url, ''), '?', 1), '/storage/v1/object/public/aivanta-social/', 2) = storage.objects.name
        or split_part(split_part(coalesce(p.media_thumbnail_url, ''), '?', 1), '/storage/v1/object/sign/aivanta-social/', 2) = storage.objects.name
        or split_part(coalesce(p.media_thumbnail_url, ''), 'storage://aivanta-social/', 2) = storage.objects.name
      )
      and (
        p.author_id = (select auth.uid())
        or (p.status = 'published' and p.visibility = 'public')
        or (p.status = 'published' and p.visibility = 'followers' and exists (
          select 1 from public.social_follows f
          where f.follower_id = (select auth.uid()) and f.following_id = p.author_id))
      )
  )
);
commit;
