-- Wave 5.3 (M1 revision): make Staging aivanta-social private and gate reads by post visibility.
--
-- STATUS: PROPOSED ONLY. DO NOT APPLY without separate explicit owner approval
-- (Staging reconciliation Phase B is not approved). Never apply to Production:
-- Production (jmeiqyktdzbrcbbrbdtl) already has a private aivanta-social bucket and the
-- "social media follows post visibility" policy from 20261226050829.
--
-- Why a revision: the Wave 4.7 M1 (20261229080000_reconcile_staging_social_private_storage.sql)
-- calls (SELECT auth.uid()) inside a storage.objects policy. supautils runs storage policy DDL
-- as the table owner supabase_storage_admin, which has no USAGE on schema auth, so that
-- CREATE POLICY fails with "permission denied for schema auth" (Wave 4.10, reproduced locally).
--
-- This revision never references the auth schema in storage policy DDL. Instead the policy
-- asks whether the requesting role can see a social_posts row that references the object.
-- The EXISTS subquery on public.social_posts is evaluated with the REQUESTING role's rights,
-- so the existing social_posts SELECT policy (public published / author / follower) decides.
-- Verified on a local PostgreSQL 17.12 + supautils 4.0.1 simulation that mirrors Staging
-- (scripts/test-wave5-3-storage-privacy-migration.js).
--
-- Extra hardening vs 20261226050829: the object must live in the post author's folder
-- ((storage.foldername(name))[1] = author_id). Uploads are already restricted to the
-- uploader's own folder, so legitimate media is unaffected, but a user can no longer expose
-- someone else's private object by creating a public post that points at its path.
-- Legacy references are matched too: media_url / media_thumbnail_url stored as a full
-- /storage/v1/object/public/aivanta-social/... URL, a /storage/v1/object/sign/... URL, or
-- storage://aivanta-social/....
--
-- Objects that no post references (uploaded but never attached, i.e. pending uploads, or
-- leftovers of deleted posts) are readable by nobody through the API roles.
--
-- Runs as a migration (postgres): everything below.
-- Dashboard/Support: not required for this revision if the local result holds on hosted
-- Staging; if CREATE POLICY still fails there, the transaction rolls back and the
-- Dashboard/Support path in docs/wave5-3-storage-privacy-plan.md applies.
-- Write policies are already ownership-based and are NOT changed:
--   "users upload into their own social folder" (INSERT, folder = auth.uid())
--   "users update their own social media" / "users delete their own social media" (owner = auth.uid())

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'aivanta-social') THEN
    RAISE EXCEPTION 'STOP[W53-M1]: bucket aivanta-social does not exist';
  END IF;
END $$;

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
    WHERE (storage.foldername(storage.objects.name))[1] = p.author_id::text
      AND (
        p.media_path = storage.objects.name
        OR split_part(split_part(coalesce(p.media_url, ''), '?', 1), '/storage/v1/object/public/aivanta-social/', 2) = storage.objects.name
        OR split_part(split_part(coalesce(p.media_url, ''), '?', 1), '/storage/v1/object/sign/aivanta-social/', 2) = storage.objects.name
        OR split_part(coalesce(p.media_url, ''), 'storage://aivanta-social/', 2) = storage.objects.name
        OR split_part(split_part(coalesce(p.media_thumbnail_url, ''), '?', 1), '/storage/v1/object/public/aivanta-social/', 2) = storage.objects.name
        OR split_part(split_part(coalesce(p.media_thumbnail_url, ''), '?', 1), '/storage/v1/object/sign/aivanta-social/', 2) = storage.objects.name
        OR split_part(coalesce(p.media_thumbnail_url, ''), 'storage://aivanta-social/', 2) = storage.objects.name
      )
  )
);

COMMENT ON POLICY "social media follows post visibility" ON storage.objects IS
'Wave 5.3: read (and signed URL creation) only when a social_posts row visible to the requester references the object and the object is in the post author folder. No auth schema reference in policy DDL.';
