-- Restore the production ACL snapshot that preceded
-- 20261226110000_restrict_existing_public_client_grants.sql.
-- This intentionally restores only grants observed in the pre-migration audit.

GRANT ALL PRIVILEGES ON TABLE
  public.admin_users, public.agent_runs, public.ai_agents,
  public.articles, public.content_assets, public.reward_ledger,
  public.social_bookmarks, public.social_comments, public.social_follows,
  public.social_likes
TO anon, authenticated;

GRANT ALL PRIVILEGES ON TABLE public.social_notifications TO anon;
GRANT SELECT, DELETE ON TABLE public.social_notifications TO authenticated;

GRANT ALL PRIVILEGES ON TABLE public.social_posts, public.social_profiles TO anon;
GRANT SELECT, DELETE ON TABLE public.social_posts, public.social_profiles TO authenticated;

GRANT ALL PRIVILEGES ON TABLE public.social_recommendation_events TO anon;
GRANT SELECT, INSERT ON TABLE public.social_recommendation_events TO authenticated;

GRANT ALL PRIVILEGES ON SEQUENCE
  public.audit_events_id_seq,
  public.marketing_publication_attempts_id_seq
TO anon, authenticated;

GRANT ALL PRIVILEGES ON SEQUENCE public.social_recommendation_events_id_seq TO anon;
GRANT USAGE, SELECT, UPDATE ON SEQUENCE public.social_recommendation_events_id_seq TO authenticated;

-- Restore the pre-migration anonymous SELECT grants on workspace tables.
GRANT SELECT ON TABLE public.workspace_members, public.workspaces TO anon;
