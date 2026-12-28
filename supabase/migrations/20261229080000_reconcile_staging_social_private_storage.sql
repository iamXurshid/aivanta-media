-- Wave 4.7 (Phase 1 / Order 1): Reconcile Staging aivanta-social private Storage visibility
-- Aligns Staging (avzwtwbwzbzsbaknpoxm) with Production 20261226050829_social_private_media_visibility.sql.
-- Strictly forward-only, idempotent, non-destructive:
--   - Affects ONLY the 'aivanta-social' bucket (sets public = false).
--   - Preserves 'aivanta-creative-assets', 'video-renders', and all existing storage.objects rows.
--   - Replaces the overly permissive public-read SELECT policy with post-visibility RLS
--     so signed URLs work only for authorized viewers (author, published+public, or published+followers).

UPDATE storage.buckets
SET public = false
WHERE id = 'aivanta-social'
  AND public IS DISTINCT FROM false;

DROP POLICY IF EXISTS "social media is publicly readable" ON storage.objects;
DROP POLICY IF EXISTS "social media follows post visibility" ON storage.objects;

CREATE POLICY "social media follows post visibility"
ON storage.objects
FOR SELECT
TO anon, authenticated
USING (
  bucket_id = 'aivanta-social'
  AND EXISTS (
    SELECT 1
    FROM public.social_posts p
    WHERE (
      p.media_path = storage.objects.name
      OR split_part(coalesce(p.media_thumbnail_url, ''), '/storage/v1/object/public/aivanta-social/', 2) = storage.objects.name
      OR split_part(coalesce(p.media_thumbnail_url, ''), 'storage://aivanta-social/', 2) = storage.objects.name
    )
    AND (
      p.author_id = (SELECT auth.uid())
      OR (
        p.status = 'published'
        AND p.visibility = 'public'
      )
      OR (
        p.status = 'published'
        AND p.visibility = 'followers'
        AND EXISTS (
          SELECT 1
          FROM public.social_follows f
          WHERE f.follower_id = (SELECT auth.uid())
            AND f.following_id = p.author_id
        )
      )
    )
  )
);

COMMENT ON POLICY "social media follows post visibility" ON storage.objects IS
'Allows signed URL creation only when the associated social post is visible under social_posts privacy rules.';
