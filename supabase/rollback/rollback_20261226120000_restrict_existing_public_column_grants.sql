-- Restore the exact column-level ACL snapshot captured by
-- 20261226120000_restrict_existing_public_column_grants.sql.

DO $$
DECLARE
  item record;
  columns_sql text;
  grant_option_sql text;
BEGIN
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
