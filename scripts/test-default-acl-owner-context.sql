-- Disposable PostgreSQL 17 integration test for Supabase default ACL remediation.
-- Runs inside a transaction and rolls back all roles, grants, schemas, and objects.
begin;

create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create role supabase_admin nologin;
create schema private;
grant usage on schema private to anon, authenticated, service_role;
grant create on schema public to supabase_admin;

-- Seed the broad defaults observed in production for both object owners.
alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant execute on functions to anon, authenticated, service_role;

alter default privileges for role supabase_admin in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges for role supabase_admin in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges for role supabase_admin in schema public grant execute on functions to anon, authenticated, service_role;

-- Apply the supported remediation for objects created by postgres.
-- The global function revoke is intentionally not schema-scoped.
alter default privileges for role postgres revoke execute on functions from public;
alter default privileges for role postgres grant execute on functions to service_role;
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;

-- Objects created by postgres in public no longer inherit client grants.
-- The service_role retains its explicit public-schema table/sequence/function defaults.
set role postgres;
create table public.acl_owner_postgres_table (id bigint);
create sequence public.acl_owner_postgres_seq;
create function public.acl_owner_postgres_fn() returns integer language sql as 'select 1';

-- The global PUBLIC EXECUTE revoke also applies outside public; service_role
-- receives an explicit global default so server-side functions remain callable.
create function private.acl_owner_postgres_private_fn() returns integer language sql as 'select 1';
reset role;

-- Supabase does not let postgres alter supabase_admin's defaults. Keep this
-- fixture to demonstrate that any supabase_admin-owned public object would
-- still inherit the API grants; production must keep extensions out of public.
set role supabase_admin;
create table public.acl_owner_admin_table (id bigint);
create sequence public.acl_owner_admin_seq;
create function public.acl_owner_admin_fn() returns integer language sql as 'select 1';
reset role;

do $$
begin
  if has_table_privilege('anon', 'public.acl_owner_postgres_table', 'select')
     or has_table_privilege('authenticated', 'public.acl_owner_postgres_table', 'select') then
    raise exception 'Client table privileges leaked from postgres defaults';
  end if;
  if has_sequence_privilege('anon', 'public.acl_owner_postgres_seq', 'usage')
     or has_sequence_privilege('authenticated', 'public.acl_owner_postgres_seq', 'usage') then
    raise exception 'Client sequence privileges leaked from postgres defaults';
  end if;
  if has_function_privilege('anon', 'public.acl_owner_postgres_fn()', 'execute')
     or has_function_privilege('authenticated', 'public.acl_owner_postgres_fn()', 'execute') then
    raise exception 'Client function privileges leaked from postgres defaults';
  end if;
  if has_function_privilege('anon', 'private.acl_owner_postgres_private_fn()', 'execute')
     or has_function_privilege('authenticated', 'private.acl_owner_postgres_private_fn()', 'execute') then
    raise exception 'Global PUBLIC EXECUTE remained on postgres-created private function';
  end if;

  if not has_table_privilege('service_role', 'public.acl_owner_postgres_table', 'select')
     or not has_sequence_privilege('service_role', 'public.acl_owner_postgres_seq', 'usage')
     or not has_function_privilege('service_role', 'public.acl_owner_postgres_fn()', 'execute')
     or not has_function_privilege('service_role', 'private.acl_owner_postgres_private_fn()', 'execute') then
    raise exception 'Service role lost an explicitly preserved default privilege';
  end if;

  if not has_table_privilege('anon', 'public.acl_owner_admin_table', 'select')
     or not has_sequence_privilege('authenticated', 'public.acl_owner_admin_seq', 'usage')
     or not has_function_privilege('anon', 'public.acl_owner_admin_fn()', 'execute') then
    raise exception 'supabase_admin default behavior changed unexpectedly in this fixture';
  end if;

  if exists (
    select 1
    from pg_default_acl d
    cross join lateral aclexplode(d.defaclacl) a
    where d.defaclrole = 'postgres'::regrole
      and d.defaclnamespace = 'public'::regnamespace
      and a.grantee in ('anon'::regrole, 'authenticated'::regrole)
  ) then
    raise exception 'Client-role entries remain in postgres public default ACLs';
  end if;

  if exists (
    select 1
    from pg_default_acl d
    cross join lateral aclexplode(d.defaclacl) a
    where d.defaclrole = 'postgres'::regrole
      and d.defaclnamespace = 0
      and d.defaclobjtype = 'f'
      and a.grantee = 0
      and a.privilege_type = 'EXECUTE'
  ) then
    raise exception 'Global PUBLIC EXECUTE remains in postgres function defaults';
  end if;
end
$$;

rollback;
