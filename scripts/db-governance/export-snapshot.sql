-- AIVANTA DB governance: read-only schema metadata export.
-- Every statement is a SELECT inside a READ ONLY transaction. No row data, no secrets.
BEGIN READ ONLY;
SELECT jsonb_build_object(
  'format', 'aivanta-db-governance-snapshot/v1',
  'captured_at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'read_only', current_setting('transaction_read_only'),
  'server_version', current_setting('server_version'),
  'history', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'version', m.version, 'name', m.name,
      'statements_count', COALESCE(array_length(m.statements, 1), 0),
      'sql_md5', CASE WHEN m.statements IS NULL THEN NULL ELSE md5(array_to_string(m.statements, E'\n')) END,
      'sql_norm_md5', CASE WHEN m.statements IS NULL THEN NULL ELSE md5(lower(regexp_replace(regexp_replace(array_to_string(m.statements, E'\n'), '--[^\n]*', '', 'g'), '\s+', ' ', 'g'))) END
    ) ORDER BY m.version) FROM supabase_migrations.schema_migrations m), '[]'::jsonb),
  'tables', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'schema', n.nspname, 'name', c.relname, 'kind', c.relkind,
      'rls', c.relrowsecurity, 'force_rls', c.relforcerowsecurity,
      'anon_select', has_table_privilege('anon', c.oid, 'SELECT'),
      'authenticated_select', has_table_privilege('authenticated', c.oid, 'SELECT')
    ) ORDER BY n.nspname, c.relname)
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r','p') AND (n.nspname = 'public' OR n.nspname LIKE 'aivanta\_%')), '[]'::jsonb),
  'columns', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'schema', n.nspname, 'table', c.relname, 'name', a.attname,
      'type', format_type(a.atttypid, a.atttypmod), 'not_null', a.attnotnull,
      'default', pg_get_expr(d.adbin, d.adrelid)
    ) ORDER BY n.nspname, c.relname, a.attname)
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE c.relkind IN ('r','p') AND a.attnum > 0 AND NOT a.attisdropped
      AND (n.nspname = 'public' OR n.nspname LIKE 'aivanta\_%')), '[]'::jsonb),
  'indexes', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'schema', schemaname, 'table', tablename, 'name', indexname, 'def', indexdef
    ) ORDER BY schemaname, tablename, indexname)
    FROM pg_indexes WHERE schemaname = 'public' OR schemaname LIKE 'aivanta\_%'), '[]'::jsonb),
  'functions', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'schema', n.nspname, 'name', p.proname, 'args', pg_get_function_identity_arguments(p.oid),
      'kind', p.prokind, 'security_definer', p.prosecdef, 'config', to_jsonb(p.proconfig),
      'def_md5', md5(pg_get_functiondef(p.oid)),
      'def_norm_md5', md5(lower(regexp_replace(regexp_replace(pg_get_functiondef(p.oid), '--[^\n]*', '', 'g'), '\s+', ' ', 'g'))),
      'anon_execute', has_function_privilege('anon', p.oid, 'EXECUTE'),
      'authenticated_execute', has_function_privilege('authenticated', p.oid, 'EXECUTE'),
      'service_role_execute', has_function_privilege('service_role', p.oid, 'EXECUTE')
    ) ORDER BY n.nspname, p.proname, pg_get_function_identity_arguments(p.oid))
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE p.prokind IN ('f','p') AND (n.nspname = 'public' OR n.nspname LIKE 'aivanta\_%')), '[]'::jsonb),
  'policies', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'schema', schemaname, 'table', tablename, 'name', policyname, 'permissive', permissive,
      'roles', to_jsonb(roles), 'cmd', cmd, 'qual', qual, 'with_check', with_check
    ) ORDER BY schemaname, tablename, policyname)
    FROM pg_policies WHERE schemaname = 'public' OR schemaname LIKE 'aivanta\_%'), '[]'::jsonb),
  'buckets', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', b.id, 'public', b.public, 'file_size_limit', b.file_size_limit,
      'allowed_mime_types', to_jsonb(b.allowed_mime_types)
    ) ORDER BY b.id) FROM storage.buckets b), '[]'::jsonb),
  'storage_policies', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'schema', schemaname, 'table', tablename, 'name', policyname, 'permissive', permissive,
      'roles', to_jsonb(roles), 'cmd', cmd, 'qual', qual, 'with_check', with_check
    ) ORDER BY tablename, policyname) FROM pg_policies WHERE schemaname = 'storage'), '[]'::jsonb),
  'storage_rls', COALESCE((SELECT jsonb_agg(jsonb_build_object('table', c.relname, 'rls', c.relrowsecurity) ORDER BY c.relname)
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'storage' AND c.relkind = 'r'), '[]'::jsonb)
) AS snapshot;
ROLLBACK;
