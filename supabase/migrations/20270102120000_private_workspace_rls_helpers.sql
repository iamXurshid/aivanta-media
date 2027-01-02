-- Keep RLS membership helpers outside the exposed public Data API schema.
-- Existing policies still evaluate the same auth.uid()-scoped membership checks.

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.aivanta_is_workspace_member(target_workspace uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.workspace_members wm
    where wm.workspace_id = target_workspace
      and wm.user_id = (select auth.uid())
  );
$$;

create or replace function private.aivanta_is_client_member(target_client_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select coalesce(
    private.aivanta_is_workspace_member(public.aivanta_client_workspace(target_client_id)),
    false
  );
$$;

create or replace function private.aivanta_is_conversation_member(target_conversation uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.social_conversation_members m
    where m.conversation_id = target_conversation
      and m.user_id = (select auth.uid())
  );
$$;

revoke all on function private.aivanta_is_workspace_member(uuid) from public, anon;
revoke all on function private.aivanta_is_client_member(uuid) from public, anon;
revoke all on function private.aivanta_is_conversation_member(uuid) from public, anon;
grant execute on function private.aivanta_is_workspace_member(uuid) to authenticated;
grant execute on function private.aivanta_is_client_member(uuid) to authenticated;
grant execute on function private.aivanta_is_conversation_member(uuid) to authenticated;

-- Workspace-scoped SELECT policies.
alter policy "members can read their workspaces" on public.workspaces
  using (private.aivanta_is_workspace_member(id));
alter policy "members can read workspace agents" on public.ai_agents
  using (private.aivanta_is_workspace_member(workspace_id));
alter policy "members can read workspace runs" on public.agent_runs
  using (private.aivanta_is_workspace_member(workspace_id));
alter policy "members can read workspace assets" on public.content_assets
  using (private.aivanta_is_workspace_member(workspace_id));
alter policy "users can read their reward ledger" on public.reward_ledger
  using (user_id = (select auth.uid()) and private.aivanta_is_workspace_member(workspace_id));
alter policy "workspace members read clients" on public.workspace_clients
  using (private.aivanta_is_workspace_member(workspace_id));

-- Client-scoped SELECT policies.
alter policy "client members read social accounts" on public.social_accounts
  using (private.aivanta_is_client_member(client_id));
alter policy "client members read campaigns" on public.marketing_campaigns
  using (private.aivanta_is_client_member(client_id));
alter policy "client members read posts" on public.marketing_posts
  using (private.aivanta_is_client_member(client_id));
alter policy "client members read publications" on public.marketing_publications
  using (private.aivanta_is_client_member(client_id));
alter policy "client members read publication attempts" on public.marketing_publication_attempts
  using (exists (
    select 1 from public.marketing_publications p
    where p.id = marketing_publication_attempts.publication_id
      and private.aivanta_is_client_member(p.client_id)
  ));
alter policy "client members read brand assets" on public.brand_assets
  using (private.aivanta_is_client_member(client_id));
alter policy "client members read brand identities" on public.brand_identity_versions
  using (private.aivanta_is_client_member(client_id));
alter policy "client members read content plans" on public.content_plans
  using (private.aivanta_is_client_member(client_id));
alter policy "client members read creative jobs" on public.creative_generation_jobs
  using (private.aivanta_is_client_member(client_id));
alter policy "client members read marketing strategies" on public.marketing_strategies
  using (private.aivanta_is_client_member(client_id));
alter policy "client members read media folders" on public.media_folders
  using (private.aivanta_is_client_member(client_id));
alter policy "client members read video batches" on public.video_generation_batches
  using (private.aivanta_is_client_member(client_id));

-- Conversation-scoped SELECT policies.
alter policy "participants read member list" on public.social_conversation_members
  using (private.aivanta_is_conversation_member(conversation_id));
alter policy "participants read conversations" on public.social_conversations
  using (private.aivanta_is_conversation_member(id));
alter policy "participants read messages" on public.social_messages
  using (private.aivanta_is_conversation_member(conversation_id));

-- All RLS policies now call the private-schema helpers; remove their public RPC surface.
drop function public.aivanta_is_client_member(uuid);
drop function public.aivanta_is_workspace_member(uuid);
drop function public.aivanta_is_conversation_member(uuid);

notify pgrst, 'reload schema';
