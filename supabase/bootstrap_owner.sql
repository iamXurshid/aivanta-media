-- Run AFTER supabase/migrations/202612150001_aivanta_core.sql
-- and after the authorized administrator exists in Supabase Auth.
-- This creates the initial AIVANTA workspace and grants its owner membership.
-- Change the email below if your authorized admin account uses another address.

create table if not exists public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.admin_users enable row level security;
drop policy if exists "admin can read own access" on public.admin_users;
create policy "admin can read own access" on public.admin_users
  for select to authenticated using (user_id = auth.uid());
grant select on public.admin_users to authenticated;

do $$
declare
  owner_id uuid;
  workspace_id uuid;
begin
  select id into owner_id
  from auth.users
  where lower(email) = lower('xurshid@aivanta.com')
  limit 1;

  if owner_id is null then
    raise exception 'Administrator Auth user not found. Create the user first or update the email in this script.';
  end if;

  insert into public.admin_users (user_id)
  values (owner_id)
  on conflict (user_id) do nothing;

  insert into public.workspaces (name, slug, status)
  values ('AIVANTA', 'aivanta', 'active')
  on conflict (slug) do update set updated_at = now()
  returning id into workspace_id;

  insert into public.workspace_members (workspace_id, user_id, role)
  values (workspace_id, owner_id, 'owner')
  on conflict (workspace_id, user_id) do update set role = 'owner';
end $$;
