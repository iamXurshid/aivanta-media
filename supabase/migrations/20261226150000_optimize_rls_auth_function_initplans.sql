-- Optimize row-level security policy evaluation by evaluating request identity once
-- per statement instead of once per candidate row. Policy semantics are unchanged.
DO $$
DECLARE
  policy_row record;
  using_expr text;
  check_expr text;
  alter_sql text;
BEGIN
  FOR policy_row IN
    SELECT schemaname, tablename, policyname, qual, with_check
    FROM pg_policies
    WHERE schemaname = 'public'
      AND (
        coalesce(qual, '') ~* 'auth\.(uid|jwt)\s*\('
        OR coalesce(with_check, '') ~* 'auth\.(uid|jwt)\s*\('
      )
  LOOP
    using_expr := policy_row.qual;
    check_expr := policy_row.with_check;

    -- Normalize wrappers created by this migration before rewriting every call.
    -- pg_get_expr may render scalar subqueries with an AS uid/jwt output alias.
    IF using_expr IS NOT NULL THEN
      using_expr := regexp_replace(
        using_expr,
        '\(\s*select\s+auth\.(uid|jwt)\s*\(\s*\)(\s+AS\s+[a-zA-Z_][a-zA-Z_0-9]*)?\s*\)',
        'auth.\1()',
        'gi'
      );
      using_expr := regexp_replace(
        using_expr,
        'auth\.(uid|jwt)\s*\(\s*\)',
        '(select auth.\1())',
        'gi'
      );
    END IF;

    IF check_expr IS NOT NULL THEN
      check_expr := regexp_replace(
        check_expr,
        '\(\s*select\s+auth\.(uid|jwt)\s*\(\s*\)(\s+AS\s+[a-zA-Z_][a-zA-Z_0-9]*)?\s*\)',
        'auth.\1()',
        'gi'
      );
      check_expr := regexp_replace(
        check_expr,
        'auth\.(uid|jwt)\s*\(\s*\)',
        '(select auth.\1())',
        'gi'
      );
    END IF;

    alter_sql := format(
      'ALTER POLICY %I ON %I.%I%s%s',
      policy_row.policyname,
      policy_row.schemaname,
      policy_row.tablename,
      CASE WHEN using_expr IS NOT NULL
        THEN format(' USING (%s)', using_expr) ELSE '' END,
      CASE WHEN check_expr IS NOT NULL
        THEN format(' WITH CHECK (%s)', check_expr) ELSE '' END
    );

    EXECUTE alter_sql;
  END LOOP;
END
$$;
