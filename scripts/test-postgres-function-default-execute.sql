-- PostgreSQL 17 regression test for postgres function default ACLs.
-- Disposable CI database only; all fixture roles/default ACLs are rolled back.
\\set ON_ERROR_STOP on
BEGIN;

CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;

-- Reproduce the outstanding production default grants.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres
  GRANT EXECUTE ON FUNCTIONS TO PUBLIC;

-- Apply the focused forward migration.
\\ir ../supabase/migrations/20270102050000_restrict_postgres_function_default_execute.sql

-- Verify functions created after remediation inherit only owner/service access.
CREATE FUNCTION public.future_function_acl_fixture() RETURNS integer
  LANGUAGE sql AS 'SELECT 42';

DO $$
BEGIN
  IF has_function_privilege('anon', 'public.future_function_acl_fixture()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.future_function_acl_fixture()', 'EXECUTE') THEN
    RAISE EXCEPTION 'Client role inherited EXECUTE on a future public function';
  END IF;

  IF NOT has_function_privilege('service_role', 'public.future_function_acl_fixture()', 'EXECUTE') THEN
    RAISE EXCEPTION 'service_role lost its existing postgres function default grant';
  END IF;
END
$$;

ROLLBACK;
