-- Rollback for 202612200004_restrict_workspace_table_grants.sql
-- Restores the exact grants recorded before the change:
--   {postgres=arwdDxtm/postgres,anon=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}
grant insert, update, delete, truncate, references, trigger, maintain
  on table public.workspaces, public.workspace_members
  to anon, authenticated;
