-- Restrict privileges automatically inherited by client roles on future public objects.
-- Existing object grants and RLS policies are intentionally unchanged.
--
-- Supabase reserves supabase_admin default privileges; this migration only
-- changes objects created by postgres. Extensions must remain outside public.
--
-- Keep service_role's existing schema-scoped defaults intact. The global
-- PUBLIC EXECUTE revoke prevents the PostgreSQL built-in function default
-- from leaking execute permission into any schema.

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
