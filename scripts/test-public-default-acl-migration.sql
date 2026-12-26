-- PostgreSQL 17 integration test for the public default ACL migration.
-- Disposable CI database only. All test objects and roles are rolled back.
\set ON_ERROR_STOP on
BEGIN;

CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA storage;

-- Seed defaults matching the production inventory before remediation.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA storage
  GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA storage
  GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA storage
  GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;

-- Existing API object fixture: public read + authenticated thumbnail column write.
CREATE TABLE public.social_posts_fixture (id bigint, media_thumbnail_url text);
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.social_posts_fixture FROM anon, authenticated;
GRANT SELECT ON public.social_posts_fixture TO anon, authenticated;
GRANT INSERT (media_thumbnail_url) ON public.social_posts_fixture TO authenticated;
GRANT UPDATE (media_thumbnail_url) ON public.social_posts_fixture TO authenticated;

-- Apply the actual repository migration.
\ir ../supabase/migrations/20261226100000_restrict_public_default_acls.sql

-- Objects created after remediation in public must not inherit client grants.
CREATE TABLE public.future_acl_table (id bigint);
CREATE SEQUENCE public.future_acl_sequence;
CREATE FUNCTION public.future_acl_function() RETURNS integer
  LANGUAGE sql AS 'SELECT 1';

-- Global PUBLIC EXECUTE revoke also applies outside public.
CREATE FUNCTION storage.future_acl_function() RETURNS integer
  LANGUAGE sql AS 'SELECT 1';
CREATE TABLE storage.future_acl_table (id bigint);
CREATE SEQUENCE storage.future_acl_sequence;

DO $$
BEGIN
  IF has_table_privilege('anon', 'public.future_acl_table', 'select')
     OR has_table_privilege('authenticated', 'public.future_acl_table', 'select')
     OR has_table_privilege('anon', 'public.future_acl_table', 'insert')
     OR has_table_privilege('authenticated', 'public.future_acl_table', 'insert') THEN
    RAISE EXCEPTION 'Client table privileges leaked to future public table';
  END IF;

  IF has_sequence_privilege('anon', 'public.future_acl_sequence', 'usage')
     OR has_sequence_privilege('authenticated', 'public.future_acl_sequence', 'usage') THEN
    RAISE EXCEPTION 'Client sequence privileges leaked to future public sequence';
  END IF;

  IF has_function_privilege('anon', 'public.future_acl_function()', 'execute')
     OR has_function_privilege('authenticated', 'public.future_acl_function()', 'execute')
     OR has_function_privilege('anon', 'storage.future_acl_function()', 'execute')
     OR has_function_privilege('authenticated', 'storage.future_acl_function()', 'execute') THEN
    RAISE EXCEPTION 'Client/PUBLIC function EXECUTE leaked after global revoke';
  END IF;

  IF NOT has_table_privilege('service_role', 'public.future_acl_table', 'select')
     OR NOT has_sequence_privilege('service_role', 'public.future_acl_sequence', 'usage')
     OR NOT has_function_privilege('service_role', 'public.future_acl_function()', 'execute') THEN
    RAISE EXCEPTION 'service_role lost existing public default access';
  END IF;

  -- The migration is intentionally scoped to public schema table/sequence/function defaults.
  IF NOT has_table_privilege('anon', 'storage.future_acl_table', 'select')
     OR NOT has_sequence_privilege('authenticated', 'storage.future_acl_sequence', 'usage')
     OR NOT has_function_privilege('anon', 'storage.future_acl_function()', 'execute') THEN
    RAISE EXCEPTION 'Storage schema-scoped defaults changed unexpectedly';
  END IF;

  -- Existing table grants and the authenticated column-level write path survive.
  IF NOT has_table_privilege('anon', 'public.social_posts_fixture', 'select')
     OR NOT has_table_privilege('authenticated', 'public.social_posts_fixture', 'select')
     OR NOT has_column_privilege('authenticated', 'public.social_posts_fixture', 'media_thumbnail_url', 'INSERT')
     OR NOT has_column_privilege('authenticated', 'public.social_posts_fixture', 'media_thumbnail_url', 'UPDATE') THEN
    RAISE EXCEPTION 'Existing social_posts-style access was not preserved';
  END IF;

  IF has_table_privilege('anon', 'public.social_posts_fixture', 'insert')
     OR has_table_privilege('anon', 'public.social_posts_fixture', 'update')
     OR has_table_privilege('authenticated', 'public.social_posts_fixture', 'insert')
     OR has_table_privilege('authenticated', 'public.social_posts_fixture', 'update') THEN
    RAISE EXCEPTION 'Fixture unexpectedly has table-wide client write grants';
  END IF;
END
$$;

ROLLBACK;
