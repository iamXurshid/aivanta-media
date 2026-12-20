-- Restrict unused privileges on workspace tables.
-- Before: anon and authenticated held ALL (arwdDxtm) on public.workspaces and public.workspace_members,
-- inherited from default privileges in schema public. Only SELECT is used by the app (browser reads as
-- the signed-in user). Writes happen only through the SECURITY DEFINER function
-- public.aivanta_create_personal_workspace (owner postgres) or the service role.
-- RLS on both tables has SELECT-only policies, and TRUNCATE is not exposed by the Data API.
-- This migration removes no data and changes no policies. SELECT for anon/authenticated is kept.

revoke insert, update, delete, truncate, references, trigger, maintain
  on table public.workspaces, public.workspace_members
  from anon, authenticated;
