-- ROLLBACK for security_definer_anon_execute_revoke.proposal.sql. NOT APPLIED.
-- Restores the EXECUTE grants recorded live on 2026-12-21.

begin;
grant execute on function public.aivanta_client_workspace(uuid) to anon, authenticated;
grant execute on function public.aivanta_is_client_member(uuid) to anon;
grant execute on function public.aivanta_is_workspace_member(uuid) to anon;
grant execute on function public.aivanta_social_comment_count() to public, anon, authenticated;
grant execute on function public.aivanta_social_like_count() to public, anon, authenticated;
grant execute on function public.aivanta_social_notify() to public, anon, authenticated;
grant execute on function public.aivanta_social_profile_bootstrap() to public, anon, authenticated;
grant execute on function public.get_creator_analytics(integer) to anon;
commit;
