-- Rollback for supabase/migrations/20261229100000_social_media_private_storage.sql
-- STATUS: DO NOT EXECUTE without separate explicit owner approval.
-- Restores the Staging state BEFORE Wave 5.3 M1: bucket aivanta-social public = true and the
-- SELECT policy "social media is publicly readable" (anon + authenticated, whole bucket).
-- WARNING: this re-opens the public storage exposure. Use only to undo a failed rollout.
-- Never run on Production: Production was private before this migration.
-- Neither statement references the auth schema, so both can run as postgres via supautils.

DROP POLICY IF EXISTS "social media follows post visibility" ON storage.objects;
DROP POLICY IF EXISTS "social media is publicly readable" ON storage.objects;

CREATE POLICY "social media is publicly readable"
ON storage.objects
FOR SELECT
TO anon, authenticated
USING (bucket_id = 'aivanta-social');

UPDATE storage.buckets
SET public = true
WHERE id = 'aivanta-social'
  AND public IS DISTINCT FROM true;
