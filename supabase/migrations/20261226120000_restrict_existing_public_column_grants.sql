-- Remove residual column-level ACLs left behind by table-level REVOKE.
-- Snapshot the exact pre-change column grants so rollback can restore them.
-- This migration changes privileges only; it does not alter rows or RLS policies.

CREATE SCHEMA IF NOT EXISTS aivanta_acl_migration_backup;
REVOKE ALL ON SCHEMA aivanta_acl_migration_backup FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS aivanta_acl_migration_backup.column_privileges_20261226120000 (
  table_schema text NOT NULL,
  table_name text NOT NULL,
  column_name text NOT NULL,
  grantee text NOT NULL,
  privilege_type text NOT NULL,
  is_grantable boolean NOT NULL,
  PRIMARY KEY (table_schema, table_name, column_name, grantee, privilege_type)
);
REVOKE ALL ON TABLE aivanta_acl_migration_backup.column_privileges_20261226120000
  FROM PUBLIC, anon, authenticated;

INSERT INTO aivanta_acl_migration_backup.column_privileges_20261226120000
  (table_schema, table_name, column_name, grantee, privilege_type, is_grantable)
SELECT table_schema, table_name, column_name, grantee, privilege_type, is_grantable = 'YES'
FROM information_schema.column_privileges
WHERE table_schema = 'public'
  AND grantee IN ('anon', 'authenticated')
  AND table_name IN (
    'admin_users', 'agent_runs', 'ai_agents', 'articles', 'content_assets',
    'reward_ledger', 'social_bookmarks', 'social_comments', 'social_follows',
    'social_likes', 'social_notifications', 'social_posts', 'social_profiles',
    'social_recommendation_events', 'workspace_members', 'workspaces'
  )
  AND NOT EXISTS (
    SELECT 1 FROM aivanta_acl_migration_backup.column_privileges_20261226120000
  )
ON CONFLICT DO NOTHING;

DO $$
DECLARE
  item record;
BEGIN
  FOR item IN
    SELECT table_schema, table_name, grantee,
           string_agg(format('%I', column_name), ', ' ORDER BY column_name) AS columns
    FROM (
      SELECT DISTINCT table_schema, table_name, grantee, column_name
      FROM aivanta_acl_migration_backup.column_privileges_20261226120000
    ) AS grants_to_remove
    GROUP BY table_schema, table_name, grantee
  LOOP
    EXECUTE format(
      'REVOKE ALL PRIVILEGES (%s) ON TABLE %I.%I FROM %I',
      item.columns, item.table_schema, item.table_name, item.grantee
    );
  END LOOP;
END
$$;

-- Re-establish only the documented authenticated column-scoped write paths.
GRANT INSERT (author_id, body, media_mime, media_path, media_size,
              media_thumbnail_url, media_url, post_type, source_url,
              status, title, visibility),
      UPDATE (body, media_mime, media_path, media_size, media_thumbnail_url,
              media_url, post_type, source_url, status, title, visibility)
  ON TABLE public.social_posts TO authenticated;

GRANT INSERT (avatar_url, bio, display_name, user_id, username, website_url),
      UPDATE (avatar_url, bio, discover_nearby, display_name, location_city,
              username, website_url)
  ON TABLE public.social_profiles TO authenticated;

GRANT UPDATE (is_read)
  ON TABLE public.social_notifications TO authenticated;
