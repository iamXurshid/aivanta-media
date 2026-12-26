-- Restore the exact column-level ACL snapshot captured by
-- 20261226120000_restrict_existing_public_column_grants.sql.

DO $$
DECLARE
  item record;
  grant_option_sql text;
BEGIN
  -- Remove every column grant introduced by the forward migration before
  -- restoring the captured snapshot. Otherwise grants added by the migration
  -- but absent from the snapshot would survive rollback.
  FOR item IN
    SELECT table_schema, table_name, grantee,
           string_agg(format('%I', column_name), ', ' ORDER BY column_name) AS columns
    FROM (
      SELECT DISTINCT table_schema, table_name, grantee, column_name
      FROM information_schema.column_privileges
      WHERE table_schema = 'public'
        AND grantee IN ('anon', 'authenticated')
        AND table_name IN (
          'admin_users', 'agent_runs', 'ai_agents', 'articles', 'content_assets',
          'reward_ledger', 'social_bookmarks', 'social_comments', 'social_follows',
          'social_likes', 'social_notifications', 'social_posts', 'social_profiles',
          'social_recommendation_events', 'workspace_members', 'workspaces'
        )
    ) AS current_grants
    GROUP BY table_schema, table_name, grantee
  LOOP
    EXECUTE format(
      'REVOKE ALL PRIVILEGES (%s) ON TABLE %I.%I FROM %I',
      item.columns, item.table_schema, item.table_name, item.grantee
    );
  END LOOP;

  FOR item IN
    SELECT table_schema, table_name, grantee, privilege_type, is_grantable,
           string_agg(format('%I', column_name), ', ' ORDER BY column_name) AS columns
    FROM aivanta_acl_migration_backup.column_privileges_20261226120000
    GROUP BY table_schema, table_name, grantee, privilege_type, is_grantable
  LOOP
    grant_option_sql := CASE WHEN item.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END;
    EXECUTE format(
      'GRANT %s (%s) ON TABLE %I.%I TO %I%s',
      item.privilege_type, item.columns, item.table_schema, item.table_name,
      item.grantee, grant_option_sql
    );
  END LOOP;
END
$$;

DROP TABLE aivanta_acl_migration_backup.column_privileges_20261226120000;
DROP SCHEMA aivanta_acl_migration_backup;
