-- AIVANTA Wave 4.8 — 01: Migration 1 PRE-CHECK (READ-ONLY)
-- Migration: supabase/migrations/20261229080000_reconcile_staging_social_private_storage.sql
-- Run immediately before 01-m1-exec.sql. Any STOP CONDITION raises an EXCEPTION.
\set ON_ERROR_STOP on
\pset pager off

\echo '=== M1 precheck: buckets and storage.objects policies ==='
SELECT id, public, file_size_limit FROM storage.buckets ORDER BY id;
SELECT policyname, roles, cmd FROM pg_policies WHERE schemaname='storage' AND tablename='objects' ORDER BY policyname;
SELECT count(*) AS storage_objects_rows FROM storage.objects;

DO $$
DECLARE v_cnt BIGINT;
BEGIN
  SELECT count(*) INTO v_cnt FROM storage.objects;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'STOP[M1-PRE-1]: storage.objects has % rows; private binary export + SHA-256 manifest required before Migration 1', v_cnt;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='aivanta-social' AND public = true) THEN
    RAISE EXCEPTION 'STOP[M1-PRE-2]: aivanta-social is not public = true (already migrated or drifted)';
  END IF;
  IF (SELECT count(*) FROM storage.buckets WHERE id IN ('aivanta-creative-assets','video-renders') AND public = false) <> 2 THEN
    RAISE EXCEPTION 'STOP[M1-PRE-3]: aivanta-creative-assets / video-renders not in expected private state';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='social media is publicly readable' AND cmd='SELECT') THEN
    RAISE EXCEPTION 'STOP[M1-PRE-4]: legacy SELECT policy "social media is publicly readable" missing';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='social media follows post visibility') THEN
    RAISE EXCEPTION 'STOP[M1-PRE-5]: replacement policy already present';
  END IF;
  SELECT count(*) INTO v_cnt FROM pg_policies WHERE schemaname='storage' AND tablename='objects';
  IF v_cnt <> 9 THEN RAISE EXCEPTION 'STOP[M1-PRE-6]: storage.objects policies = %, expected 9', v_cnt; END IF;
  IF to_regclass('public.social_posts') IS NULL OR to_regclass('public.social_follows') IS NULL THEN
    RAISE EXCEPTION 'STOP[M1-PRE-7]: public.social_posts / public.social_follows missing (policy dependency)';
  END IF;
  SELECT count(*) INTO v_cnt FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r';
  IF v_cnt <> 66 THEN RAISE EXCEPTION 'STOP[M1-PRE-8]: public tables = %, expected 66', v_cnt; END IF;
  RAISE NOTICE 'PASS[M1-PRE]: Migration 1 pre-check passed';
END $$;
