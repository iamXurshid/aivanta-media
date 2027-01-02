-- First sign-in could not create a workspace: "id" in the INSERT ... RETURNING clause
-- matched both the workspaces column and the function's own output column, so PostgreSQL
-- rejected the statement. The column is now qualified. Nothing else changes.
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
  perform pg_advisory_xact_lock(hashtextextended(actor::text, 0));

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
  insert into public.workspaces as created(name, slug)
  values (
    new_workspace_name,
    'agency-' || replace(actor::text, '-', '')
  )
  returning created.id into new_workspace_id;

  insert into public.workspace_members(workspace_id, user_id, role)
  values (new_workspace_id, actor, 'owner')
  on conflict (workspace_id, user_id) do nothing;

  return query select w.id, w.name
    from public.workspaces w
    where w.id = new_workspace_id;
end;
$$;

revoke all on function public.aivanta_create_personal_workspace(text) from public, anon;
grant execute on function public.aivanta_create_personal_workspace(text) to authenticated;
