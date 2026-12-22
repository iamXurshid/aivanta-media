-- Restrict client access to server-only tables and SECURITY DEFINER routines.
-- Tables below have RLS enabled but intentionally have no client policies; the
-- application accesses them through trusted server-side code only.
REVOKE ALL PRIVILEGES ON TABLE
  public.audit_events,
  public.news_submissions,
  public.revenue_events,
  public.video_jobs,
  public.video_platform_tokens,
  public.video_publications,
  public.youtube_oauth_states,
  public.youtube_private_test_uploads
FROM PUBLIC, anon, authenticated;

-- These are trigger-only routines. PostgreSQL trigger execution does not require
-- the invoking client role to retain direct EXECUTE permission.
REVOKE EXECUTE ON FUNCTION public.aivanta_social_comment_count() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.aivanta_social_like_count() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.aivanta_social_notify() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.aivanta_social_profile_bootstrap() FROM PUBLIC, anon, authenticated;

-- Preserve authenticated execution because these helpers are called by RLS
-- policies and/or authenticated application RPCs. Anonymous execution is not needed.
REVOKE EXECUTE ON FUNCTION public.aivanta_is_client_member(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.aivanta_is_workspace_member(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.aivanta_is_conversation_member(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.aivanta_create_personal_workspace(text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.get_creator_analytics(integer) FROM PUBLIC, anon;
