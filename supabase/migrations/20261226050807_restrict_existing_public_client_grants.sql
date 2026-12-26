-- Remove excessive client grants from existing public tables.
-- Grants are narrowed to match the current RLS policy commands observed in
-- production. This does not change RLS policies, rows, service_role, or owners.
--
-- Public SELECT is preserved only for tables with an explicit anon read policy.
-- Authenticated column-level social_posts.media_thumbnail_url INSERT/UPDATE
-- grants are intentionally preserved by table-level REVOKE semantics.

-- No anonymous policy exists on these tables: no anon API privileges are needed.
REVOKE ALL PRIVILEGES ON TABLE
  public.admin_users,
  public.agent_runs,
  public.ai_agents,
  public.content_assets,
  public.reward_ledger,
  public.social_bookmarks,
  public.social_notifications,
  public.social_recommendation_events,
  public.workspace_members,
  public.workspaces
FROM anon;

-- Articles are publicly readable when published, but client writes are not allowed.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
  ON TABLE public.articles FROM anon, authenticated;

-- Public-read social tables: keep SELECT, remove all anonymous write/DDL-like rights.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
  ON TABLE
    public.social_comments,
    public.social_follows,
    public.social_likes,
    public.social_posts,
    public.social_profiles
FROM anon;

-- admin_users, agent_runs, ai_agents, content_assets and reward_ledger have
-- authenticated SELECT-only policies.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
  ON TABLE
    public.admin_users,
    public.agent_runs,
    public.ai_agents,
    public.content_assets,
    public.reward_ledger
FROM authenticated;

-- Bookmarks allow authenticated SELECT/INSERT/DELETE, but not UPDATE.
REVOKE UPDATE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
  ON TABLE public.social_bookmarks FROM authenticated;

-- Comments, follows and likes allow authenticated SELECT/INSERT/DELETE.
REVOKE UPDATE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
  ON TABLE
    public.social_comments,
    public.social_follows,
    public.social_likes
FROM authenticated;

-- Notifications expose SELECT and a policy-scoped UPDATE path only.
-- Preserve any existing column-level UPDATE grants for marking read.
REVOKE INSERT, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
  ON TABLE public.social_notifications FROM authenticated;

-- Posts: authenticated SELECT/DELETE plus the separately granted thumbnail
-- column INSERT/UPDATE path. Remove only excessive table-level extras.
REVOKE INSERT, UPDATE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
  ON TABLE public.social_posts FROM authenticated;

-- PostgreSQL table-level REVOKE also removes effective column privileges
-- inherited through that table ACL. Restore only the exact column-level
-- INSERT/UPDATE allowlist verified in the production catalog.
GRANT INSERT (author_id, body, media_mime, media_path, media_size, media_thumbnail_url, media_url, post_type, source_url, status, title, visibility),
      UPDATE (body, media_mime, media_path, media_size, media_thumbnail_url, media_url, post_type, source_url, status, title, visibility)
  ON TABLE public.social_posts TO authenticated;

-- Profiles: SELECT plus column-scoped INSERT/UPDATE only; no DELETE policy.
REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
  ON TABLE public.social_profiles FROM authenticated;

-- Recommendation events: authenticated SELECT/INSERT only.
REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
  ON TABLE public.social_recommendation_events FROM authenticated;

-- Backend-only sequences must not be callable/readable by client roles.
REVOKE ALL PRIVILEGES ON SEQUENCE
  public.audit_events_id_seq,
  public.marketing_publication_attempts_id_seq
FROM anon, authenticated;

-- Authenticated recommendation-event INSERT uses the table's sequence default.
-- Keep USAGE for nextval(); remove unnecessary direct inspection/manipulation.
REVOKE ALL PRIVILEGES ON SEQUENCE public.social_recommendation_events_id_seq FROM anon;
REVOKE SELECT, UPDATE ON SEQUENCE public.social_recommendation_events_id_seq FROM authenticated;
