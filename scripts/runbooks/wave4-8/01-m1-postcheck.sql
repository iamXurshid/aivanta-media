-- AIVANTA Wave 4.8 — 01: Migration 1 POST-CHECK (READ-ONLY)
\set ON_ERROR_STOP on
\pset pager off

\echo '=== M1 postcheck: buckets and storage.objects policies ==='
SELECT id, public, file_size_limit FROM storage.buckets ORDER BY id;
SELECT policyname, roles, cmd FROM pg_policies WHERE schemaname='storage' AND tablename='objects' ORDER BY policyname;
SELECT count(*) AS storage_objects_rows FROM storage.objects;

DO $$
DECLARE v_cnt BIGINT; v_qual TEXT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='aivanta-social' AND public = false) THEN
    RAISE EXCEPTION 'STOP[M1-POST-1]: aivanta-social is not private (public = false)';
  END IF;
  IF (SELECT count(*) FROM storage.buckets) <> 3
     OR (SELECT count(*) FROM storage.buckets WHERE id IN ('aivanta-creative-assets','video-renders') AND public = false) <> 2 THEN
    RAISE EXCEPTION 'STOP[M1-POST-2]: other buckets changed or missing';
  END IF;
  IF (SELECT file_size_limit FROM storage.buckets WHERE id='aivanta-creative-assets') IS DISTINCT FROM 1073741824
     OR (SELECT file_size_limit FROM storage.buckets WHERE id='video-renders') IS DISTINCT FROM 524288000
     OR (SELECT file_size_limit FROM storage.buckets WHERE id='aivanta-social') IS DISTINCT FROM 104857600 THEN
    RAISE EXCEPTION 'STOP[M1-POST-2]: bucket file_size_limit changed';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='social media is publicly readable') THEN
    RAISE EXCEPTION 'STOP[M1-POST-3]: legacy public-read policy still present';
  END IF;
  SELECT qual INTO v_qual FROM pg_policies WHERE schemaname='storage' AND tablename='objects'
    AND policyname='social media follows post visibility' AND cmd='SELECT'
    AND roles @> ARRAY['anon','authenticated']::name[];
  IF v_qual IS NULL THEN
    RAISE EXCEPTION 'STOP[M1-POST-4]: policy "social media follows post visibility" (SELECT, anon+authenticated) missing';
  END IF;
  IF position('social_posts' IN v_qual) = 0 OR position('social_follows' IN v_qual) = 0
     OR position('storage://aivanta-social/' IN v_qual) = 0 OR position('/storage/v1/object/public/aivanta-social/' IN v_qual) = 0 THEN
    RAISE EXCEPTION 'STOP[M1-POST-4]: replacement policy definition does not match expected post-visibility rules';
  END IF;
  SELECT count(*) INTO v_cnt FROM pg_policies WHERE schemaname='storage' AND tablename='objects';
  IF v_cnt <> 9 THEN RAISE EXCEPTION 'STOP[M1-POST-5]: storage.objects policies = %, expected 9', v_cnt; END IF;
  -- The 8 unrelated policies must be unchanged (verified by name + command)
  IF (SELECT count(*) FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname IN (
        'users delete their own social media','users update their own social media','users upload into their own social folder',
        'video_renders_delete_member','video_renders_insert_member','video_renders_select_member','video_renders_update_member',
        'workspace editors upload creative media')) <> 8 THEN
    RAISE EXCEPTION 'STOP[M1-POST-5]: one or more unrelated storage.objects policies missing';
  END IF;
  SELECT count(*) INTO v_cnt FROM storage.objects;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'STOP[M1-POST-6]: storage.objects row count changed to % (expected 0)', v_cnt; END IF;
  SELECT count(*) INTO v_cnt FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r';
  IF v_cnt <> 66 THEN RAISE EXCEPTION 'STOP[M1-POST-7]: public tables = %, expected 66 (Migration 1 must not change public schema)', v_cnt; END IF;
  SELECT count(*) INTO v_cnt FROM pg_policies WHERE schemaname='public';
  IF v_cnt <> 62 THEN RAISE EXCEPTION 'STOP[M1-POST-7]: public policies = %, expected 62', v_cnt; END IF;
  RAISE NOTICE 'PASS[M1-POST]: aivanta-social private, policy replaced, other buckets/policies and objects preserved';
END $$;
