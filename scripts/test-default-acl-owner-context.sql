-- Disposable PostgreSQL integration test for owner-scoped public default ACLs.
-- Runs inside a transaction and rolls back all roles, grants, and objects.
begin;

create role anon nologin;
create role authenticated nologin;
create role supabase_admin nologin;
grant create on schema public to supabase_admin;

-- Seed the same broad owner-scoped defaults discovered in production.
alter default privileges for role postgres in schema public grant all on tables to anon, authenticated;
alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated;
alter default privileges for role postgres in schema public grant execute on functions to anon, authenticated;

alter default privileges for role supabase_admin in schema public grant all on tables to anon, authenticated;
alter default privileges for role supabase_admin in schema public grant all on sequences to anon, authenticated;
alter default privileges for role supabase_admin in schema public grant execute on functions to anon, authenticated;

-- PostgreSQL grants EXECUTE on newly-created functions to PUBLIC by default.
-- A schema-level revoke cannot cancel that global default, so remove it per owner first.
alter default privileges for role postgres revoke execute on functions from public;
alter default privileges for role supabase_admin revoke execute on functions from public;

-- Revoke only the owner-specific public-schema defaults for client API roles.
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;

alter default privileges for role supabase_admin in schema public revoke all on tables from anon, authenticated;
alter default privileges for role supabase_admin in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role supabase_admin in schema public revoke execute on functions from anon, authenticated;

-- Create objects under each owner after its defaults have been narrowed.
set role postgres;
create table public.acl_owner_postgres_table (id bigint);
create sequence public.acl_owner_postgres_seq;
create function public.acl_owner_postgres_fn() returns integer language sql as 'select 1';
reset role;

set role supabase_admin;
create table public.acl_owner_admin_table (id bigint);
create sequence public.acl_owner_admin_seq;
create function public.acl_owner_admin_fn() returns integer language sql as 'select 1';
reset role;

do $$
declare
  owner_name text;
  suffix text;
begin
  foreach owner_name in array array['postgres', 'supabase_admin'] loop
    suffix := case when owner_name = 'postgres' then 'postgres' else 'admin' end;

    if has_table_privilege('anon', 'public.acl_owner_' || suffix || '_table', 'select')
       or has_table_privilege('authenticated', 'public.acl_owner_' || suffix || '_table', 'select') then
      raise exception 'Client table privileges leaked from % default ACL', owner_name;
    end if;

    if has_sequence_privilege('anon', 'public.acl_owner_' || suffix || '_seq', 'usage')
       or has_sequence_privilege('authenticated', 'public.acl_owner_' || suffix || '_seq', 'usage') then
      raise exception 'Client sequence privileges leaked from % default ACL', owner_name;
    end if;

    if has_function_privilege('anon', 'public.acl_owner_' || suffix || '_fn()', 'execute')
       or has_function_privilege('authenticated', 'public.acl_owner_' || suffix || '_fn()', 'execute') then
      raise exception 'Client function privileges leaked from % default ACL', owner_name;
    end if;
  end loop;

  if exists (
    select 1
    from pg_default_acl d
    cross join lateral aclexplode(d.defaclacl) a
    where d.defaclnamespace = 'public'::regnamespace
      and d.defaclrole in ('postgres'::regrole, 'supabase_admin'::regrole)
      and a.grantee in ('anon'::regrole, 'authenticated'::regrole)
  ) then
    raise exception 'Client-role entries remain in owner-scoped public default ACLs';
  end if;
end
$$;

rollback;
