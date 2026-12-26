alter table public.social_posts add column if not exists media_thumbnail_path text;

-- Keep Social Creator objects private; access is granted only when the parent post is visible to the requester.
-- Public posts remain viewable through short-lived signed URLs; follower/private posts require their matching relationship/author.
update storage.buckets
set public = false
where id = 'aivanta-social';

drop policy if exists "social media is publicly readable" on storage.objects;
drop policy if exists "social media follows post visibility" on storage.objects;
create policy "social media follows post visibility"
on storage.objects
for select
to anon, authenticated
using (
  bucket_id = 'aivanta-social'
  and exists (
    select 1
    from public.social_posts p
    where (p.media_path = storage.objects.name or p.media_thumbnail_path = storage.objects.name
        or split_part(coalesce(p.media_thumbnail_url, ''), '/storage/v1/object/public/aivanta-social/', 2) = storage.objects.name)
      and (
        p.author_id = (select auth.uid())
        or (
          p.status = 'published'
          and p.visibility = 'public'
        )
        or (
          p.status = 'published'
          and p.visibility = 'followers'
          and exists (
            select 1
            from public.social_follows f
            where f.follower_id = (select auth.uid())
              and f.following_id = p.author_id
          )
        )
      )
  )
);

comment on policy "social media follows post visibility" on storage.objects is
'Allows signed URL creation only when the associated social post is visible under social_posts privacy rules.';
