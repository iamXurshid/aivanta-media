-- Prevent future public-schema tables and sequences created by the postgres
-- migration role from inheriting broad browser-role privileges. Existing object
-- grants are intentionally unchanged. Supabase-managed supabase_admin defaults
-- require elevated role membership and are not changed by this migration.

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM anon, authenticated;
