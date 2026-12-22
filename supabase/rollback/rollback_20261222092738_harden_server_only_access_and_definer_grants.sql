-- Rollback for 20261222092738_harden_server_only_access_and_definer_grants.sql
-- Restores the pre-migration client table grants and function EXECUTE grants.
-- Intentionally does NOT restore TRUNCATE, which is separately revoked by the
-- earlier 202612220002 security migration.

GRANT SELECT, INSERT, UPDATE, DELETE, REFERENCES, TRIGGER ON TABLE
  public.audit_events,
  public.news_submissions,
  public.revenue_events,
  public.video_jobs,
  public.video_platform_tokens,
  public.video_publications,
  public.youtube_oauth_states,
  public.youtube_private_test_uploads
TO anon, authenticated;

GRANT EXECUTE ON FUNCTION public.aivanta_social_comment_count() TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aivanta_social_like_count() TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aivanta_social_notify() TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aivanta_social_profile_bootstrap() TO PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.aivanta_is_client_member(uuid) TO anon;
GRANT EXECUTE ON FUNCTION public.aivanta_is_workspace_member(uuid) TO anon;
GRANT EXECUTE ON FUNCTION public.get_creator_analytics(integer) TO anon;
