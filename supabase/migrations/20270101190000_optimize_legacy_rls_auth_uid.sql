-- Optimize legacy RLS policies by evaluating auth.uid() once per statement.
-- Policy predicates and role scope are preserved; only the auth.uid() call site is wrapped.

DO $$
DECLARE
  policy_row record;
  roles_sql text;
  using_sql text;
  check_sql text;
BEGIN
  FOR policy_row IN
    SELECT *
    FROM pg_policies
    WHERE schemaname = 'public'
      AND (
        regexp_replace(
          coalesce(qual, ''),
          '\(\s*SELECT\s+auth\.uid\(\)\s+AS\s+uid\s*\)',
          '',
          'gi'
        ) ~* 'auth\.uid\(\)'
        OR regexp_replace(
          coalesce(with_check, ''),
          '\(\s*SELECT\s+auth\.uid\(\)\s+AS\s+uid\s*\)',
          '',
          'gi'
        ) ~* 'auth\.uid\(\)'
      )
    ORDER BY tablename, policyname
  LOOP
    SELECT string_agg(
      CASE WHEN r.role_name = 'public' THEN 'public' ELSE quote_ident(r.role_name::text) END,
      ', '
    )
    INTO roles_sql
    FROM unnest(policy_row.roles) AS r(role_name);

    using_sql := CASE
      WHEN policy_row.qual IS NULL THEN NULL
      ELSE regexp_replace(policy_row.qual, 'auth\.uid\(\)', '(select auth.uid())', 'gi')
    END;

    check_sql := CASE
      WHEN policy_row.with_check IS NULL THEN NULL
      ELSE regexp_replace(policy_row.with_check, 'auth\.uid\(\)', '(select auth.uid())', 'gi')
    END;

    EXECUTE format(
      'DROP POLICY %I ON %I.%I',
      policy_row.policyname,
      policy_row.schemaname,
      policy_row.tablename
    );

    EXECUTE format(
      'CREATE POLICY %I ON %I.%I AS %s FOR %s TO %s%s%s',
      policy_row.policyname,
      policy_row.schemaname,
      policy_row.tablename,
      policy_row.permissive,
      policy_row.cmd,
      roles_sql,
      CASE WHEN using_sql IS NULL THEN '' ELSE ' USING (' || using_sql || ')' END,
      CASE WHEN check_sql IS NULL THEN '' ELSE ' WITH CHECK (' || check_sql || ')' END
    );
  END LOOP;
END;
$$;
