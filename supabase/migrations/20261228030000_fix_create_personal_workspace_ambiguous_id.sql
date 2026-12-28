-- Fix SQLSTATE 42702 ("column reference 'id' is ambiguous") in
-- public.aivanta_create_personal_workspace(text).
-- Because the function uses RETURNS TABLE(id uuid, name text), PL/pgSQL exposes
-- an implicit OUT variable named "id". Qualifying the RETURNING clause with
-- table alias "w.id" resolves the ambiguity while preserving the exact
-- signature, SECURITY DEFINER attribute, hardened empty search_path, and grants.

create or replace function public.aivanta_create_personal_workspace(workspace_name text default 'My Agency')
returns table(id uuid, name text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  clean_name text := left(trim(coalesce(workspace_name, 'My Agency')), 120);
  new_workspace_id uuid;
  new_workspace_name text;
begin
  if actor is null then
    raise exception 'Authentication is required.' using errcode = '28000';
  end if;

  if char_length(clean_name) < 2 then
    clean_name := 'My Agency';
  end if;

  -- Serialize concurrent first-login requests for the same user.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor::text, 0));

  -- Idempotent: never create a second personal workspace for an existing member.
  return query
    select w.id, w.name
    from public.workspace_members wm
    join public.workspaces w on w.id = wm.workspace_id
    where wm.user_id = actor
    order by wm.created_at asc
    limit 1;
  if found then
    return;
  end if;

  new_workspace_name := clean_name;
  insert into public.workspaces as w(name, slug)
  values (
    new_workspace_name,
    'agency-' || replace(actor::text, '-', '')
  )
  returning w.id into new_workspace_id;

  insert into public.workspace_members(workspace_id, user_id, role)
  values (new_workspace_id, actor, 'owner')
  on conflict (workspace_id, user_id) do nothing;

  return query
    select w.id, w.name
    from public.workspaces w
    where w.id = new_workspace_id;
end;
$$;

revoke all on function public.aivanta_create_personal_workspace(text) from public, anon;
grant execute on function public.aivanta_create_personal_workspace(text) to authenticated, service_role;
