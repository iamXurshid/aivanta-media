-- READ-ONLY production public-schema ACL inventory.
-- Run in Supabase SQL Editor. This file contains SELECT statements only.
-- It does not grant/revoke privileges, alter policies, read secrets, or modify data.
with principals(role_name) as (
  values ('anon'::text), ('authenticated'::text), ('service_role'::text)
),
table_privileges(privilege_name) as (
  values ('SELECT'::text), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')
),
sequence_privileges(privilege_name) as (
  values ('USAGE'::text), ('SELECT'), ('UPDATE')
),
default_acl_rows as (
  select
    'default_acl'::text as audit_area,
    coalesce(n.nspname, '<global>') || ' / ' ||
      case d.defaclobjtype when 'r' then 'tables' when 'S' then 'sequences'
        when 'f' then 'functions' when 'T' then 'types' else d.defaclobjtype::text end as object_name,
    pg_get_userbyid(d.defaclrole) as owner_role,
    case x.grantee when 0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end as principal,
    x.privilege_type as privilege,
    x.is_grantable as grantable,
    null::boolean as effective,
    'default ACL entry'::text as detail
  from pg_default_acl d
  left join pg_namespace n on n.oid = d.defaclnamespace
  cross join lateral aclexplode(d.defaclacl) x
  where d.defaclnamespace = 'public'::regnamespace
),
table_acl_rows as (
  select
    'effective_table_privilege'::text as audit_area,
    c.relname as object_name,
    pg_get_userbyid(c.relowner) as owner_role,
    p.role_name as principal,
    v.privilege_name as privilege,
    null::boolean as grantable,
    has_table_privilege(p.role_name, c.oid, v.privilege_name) as effective,
    case when c.relrowsecurity then 'RLS enabled' else 'RLS disabled' end ||
      case when exists (select 1 from pg_policy pol where pol.polrelid=c.oid)
        then '; has policies' else '; no policies' end as detail
  from pg_class c
  join pg_namespace n on n.oid=c.relnamespace
  cross join principals p
  cross join table_privileges v
  where n.nspname='public' and c.relkind in ('r','p')
),
sequence_acl_rows as (
  select
    'effective_sequence_privilege'::text as audit_area,
    s.relname as object_name,
    pg_get_userbyid(s.relowner) as owner_role,
    p.role_name as principal,
    v.privilege_name as privilege,
    null::boolean as grantable,
    has_sequence_privilege(p.role_name, s.oid, v.privilege_name) as effective,
    'sequence privilege'::text as detail
  from pg_class s
  join pg_namespace n on n.oid=s.relnamespace
  cross join principals p
  cross join sequence_privileges v
  where n.nspname='public' and s.relkind='S'
),
column_acl_rows as (
  select
    'effective_column_privilege'::text as audit_area,
    table_name || '.' || column_name as object_name,
    null::text as owner_role,
    grantee as principal,
    privilege_type as privilege,
    (is_grantable = 'YES') as grantable,
    true as effective,
    'information_schema.column_privileges'::text as detail
  from information_schema.column_privileges
  where table_schema='public'
    and grantee in ('anon','authenticated','service_role')
),
function_acl_rows as (
  select
    'effective_function_execute'::text as audit_area,
    p.oid::regprocedure::text as object_name,
    pg_get_userbyid(p.proowner) as owner_role,
    pr.role_name as principal,
    'EXECUTE'::text as privilege,
    null::boolean as grantable,
    has_function_privilege(pr.role_name, p.oid, 'EXECUTE') as effective,
    case when p.prosecdef then 'SECURITY DEFINER' else 'invoker' end ||
      '; settings=' || coalesce(array_to_string(p.proconfig, ','), '<default>') as detail
  from pg_proc p
  join pg_namespace n on n.oid=p.pronamespace
  cross join principals pr
  where n.nspname='public'
),
role_context as (
  select
    'role_context'::text as audit_area,
    'current_user'::text as object_name,
    current_user::text as owner_role,
    'session'::text as principal,
    'MEMBER OF supabase_admin'::text as privilege,
    null::boolean as grantable,
    pg_has_role(current_user, 'supabase_admin', 'MEMBER') as effective,
    'Check whether this connection can alter supabase_admin-owned default privileges'::text as detail
)
select audit_area, object_name, owner_role, principal, privilege, grantable, effective, detail
from default_acl_rows
union all
select audit_area, object_name, owner_role, principal, privilege, grantable, effective, detail
from table_acl_rows
union all
select audit_area, object_name, owner_role, principal, privilege, grantable, effective, detail
from sequence_acl_rows
union all
select audit_area, object_name, owner_role, principal, privilege, grantable, effective, detail
from column_acl_rows
union all
select audit_area, object_name, owner_role, principal, privilege, grantable, effective, detail
from function_acl_rows
union all
select audit_area, object_name, owner_role, principal, privilege, grantable, effective, detail
from role_context
order by audit_area, object_name, principal, privilege;
