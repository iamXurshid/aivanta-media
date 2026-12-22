-- ROLLBACK for supabase/migrations/202612220002_revoke_truncate_anon_authenticated.sql
-- NOT APPLIED. Restores TRUNCATE for anon and authenticated on the same 22 tables,
-- matching the production ACL read on 2026-12-22 (both roles held TRUNCATE).

grant truncate on table
  public.admin_users,
  public.agent_runs,
  public.ai_agents,
  public.articles,
  public.audit_events,
  public.content_assets,
  public.news_submissions,
  public.revenue_events,
  public.reward_ledger,
  public.social_bookmarks,
  public.social_comments,
  public.social_follows,
  public.social_likes,
  public.social_notifications,
  public.social_posts,
  public.social_profiles,
  public.social_recommendation_events,
  public.video_jobs,
  public.video_platform_tokens,
  public.video_publications,
  public.youtube_oauth_states,
  public.youtube_private_test_uploads
to anon, authenticated;
