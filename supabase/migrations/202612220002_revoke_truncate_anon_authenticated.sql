-- PROPOSAL ONLY. NOT APPLIED TO PRODUCTION OR TEST.
-- Security recovery phase 1, priority 2.
-- Revokes the table-level TRUNCATE privilege from anon and authenticated on the
-- 22 public tables where production still grants it (read-only inventory,
-- jmeiqyktdzbrcbbrbdtl, 2026-12-22).
-- The Data API (PostgREST) never issues TRUNCATE, and no application code,
-- Netlify function or automation script runs TRUNCATE, so no app path needs it.
-- Only TRUNCATE is touched: SELECT/INSERT/UPDATE/DELETE, column grants, RLS
-- policies, service_role and postgres are unchanged. No rows are changed.
-- Rollback: supabase/rollback/rollback_202612220002_revoke_truncate_anon_authenticated.sql

revoke truncate on table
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
from anon, authenticated;
