-- ROLLBACK for supabase/migrations/202612220003_restrict_aivanta_client_workspace_execute.sql
-- NOT APPLIED. Restores the direct EXECUTE grants held by anon and authenticated
-- on production on 2026-12-22. PUBLIC had no EXECUTE.

grant execute on function public.aivanta_client_workspace(uuid) to anon, authenticated;
