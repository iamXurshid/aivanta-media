-- Stage 6: private direct messaging. Conversations are private to their participants.
create table if not exists public.social_conversations (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references auth.users(id) on delete cascade,
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create table if not exists public.social_conversation_members (
  conversation_id uuid not null references public.social_conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  last_read_at timestamptz,
  joined_at timestamptz not null default now(),
  primary key (conversation_id,user_id)
);
create table if not exists public.social_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.social_conversations(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now(),
  edited_at timestamptz
);
create index if not exists social_conversation_members_user_idx on public.social_conversation_members(user_id,joined_at desc);
create index if not exists social_messages_conversation_idx on public.social_messages(conversation_id,created_at desc);
create or replace function public.aivanta_is_conversation_member(target_conversation uuid)
returns boolean language sql stable security definer set search_path=public,auth
as $$ select exists(select 1 from public.social_conversation_members m where m.conversation_id=target_conversation and m.user_id=auth.uid()); $$;
revoke all on function public.aivanta_is_conversation_member(uuid) from public,anon;
grant execute on function public.aivanta_is_conversation_member(uuid) to authenticated;
alter table public.social_conversations enable row level security;
alter table public.social_conversation_members enable row level security;
alter table public.social_messages enable row level security;
drop policy if exists "participants read conversations" on public.social_conversations;
create policy "participants read conversations" on public.social_conversations for select to authenticated using (public.aivanta_is_conversation_member(id));
drop policy if exists "participants read member list" on public.social_conversation_members;
create policy "participants read member list" on public.social_conversation_members for select to authenticated using (public.aivanta_is_conversation_member(conversation_id));
drop policy if exists "participants read messages" on public.social_messages;
create policy "participants read messages" on public.social_messages for select to authenticated using (public.aivanta_is_conversation_member(conversation_id));
-- All writes are server-mediated so a client cannot add arbitrary members or impersonate senders.
revoke all on public.social_conversations,public.social_conversation_members,public.social_messages from anon,authenticated;
grant select on public.social_conversations,public.social_conversation_members,public.social_messages to authenticated;

grant all on public.social_conversations,public.social_conversation_members,public.social_messages to service_role;
