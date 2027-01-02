-- Remove client-role EXECUTE defaults for functions created by postgres.
-- This is a forward-only, idempotent privilege correction. It does not alter
-- existing function ACLs or Supabase-managed role defaults.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
