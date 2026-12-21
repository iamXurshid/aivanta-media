-- PROPOSAL ONLY. NOT APPLIED TO PRODUCTION OR TEST.
-- Revokes anon EXECUTE on the 8 public SECURITY DEFINER functions that anon can execute today.
-- Prepared 2026-12-21 from read-only catalog queries on production jmeiqyktdzbrcbbrbdtl.
-- Does not change function bodies, policies, tables or data.

begin;

-- Internal helper. Only aivanta_is_client_member (SECURITY DEFINER, owner postgres) calls it.
revoke execute on function public.aivanta_client_workspace(uuid) from anon, authenticated;

-- Membership checks used by SELECT policies TO authenticated. Keep authenticated.
revoke execute on function public.aivanta_is_client_member(uuid) from anon;
revoke execute on function public.aivanta_is_workspace_member(uuid) from anon;

-- Trigger functions. Triggers do not need the caller to hold EXECUTE.
revoke execute on function public.aivanta_social_comment_count() from public, anon, authenticated;
revoke execute on function public.aivanta_social_like_count() from public, anon, authenticated;
revoke execute on function public.aivanta_social_notify() from public, anon, authenticated;
revoke execute on function public.aivanta_social_profile_bootstrap() from public, anon, authenticated;

-- Signed-in creator analytics. Keep authenticated.
revoke execute on function public.get_creator_analytics(integer) from anon;

-- Optional, separate decision: stop new functions created by postgres in public from being executable by anon.
-- alter default privileges for role postgres in schema public revoke execute on functions from anon;

commit;
