-- Privacy and review rules for the creator network, messages, AI chat and post approval.
-- Additive and safe to run again. No customer row is changed or deleted.

-- 1. The approver's confirmation of channel-specific text (written by marketing-publisher).
alter table public.marketing_posts add column if not exists approved_overrides_hash text;
comment on column public.marketing_posts.approved_overrides_hash is
  'SHA-256 of the channel-specific text that was shown to the approver.';

-- 2. Profiles: signed-in members only, and the city is never selectable directly.
drop policy if exists "social profiles are publicly readable" on public.social_profiles;
drop policy if exists "members can read social profiles" on public.social_profiles;
create policy "members can read social profiles" on public.social_profiles
  for select to authenticated using (true);
revoke select on public.social_profiles from public, anon, authenticated;
grant select (user_id, username, display_name, bio, avatar_url, website_url, is_verified,
  discover_nearby, created_at, updated_at) on public.social_profiles to authenticated;

create or replace function public.aivanta_my_location_city()
returns text language sql stable security definer set search_path = ''
as $$ select p.location_city from public.social_profiles p where p.user_id = (select auth.uid()); $$;

-- People who turned Nearby on and share the caller's own city.
create or replace function public.aivanta_nearby_creators()
returns table (user_id uuid) language sql stable security definer set search_path = ''
as $$
  select other.user_id
  from public.social_profiles me
  join public.social_profiles other on other.location_city = me.location_city
  where me.user_id = (select auth.uid())
    and me.location_city is not null
    and other.user_id <> me.user_id
    and other.discover_nearby
  order by other.created_at desc
  limit 100;
$$;

-- New accounts get a neutral name. Nothing is taken from the email address.
create or replace function public.aivanta_social_profile_bootstrap()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  chosen text := nullif(btrim(new.raw_user_meta_data->>'display_name'), '');
begin
  if chosen is not null and (position('@' in chosen) > 0
      or lower(chosen) = lower(split_part(coalesce(new.email, ''), '@', 1))) then
    chosen := null;
  end if;
  insert into public.social_profiles(user_id, username, display_name)
  values (new.id,
    'creator_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
    left(coalesce(chosen, 'AIVANTA Creator'), 60))
  on conflict (user_id) do nothing;
  return new;
end;
$$;

-- 3. A post taken down by a moderator stays down: authors only move between draft and published.
drop policy if exists "authenticated users can create their own posts" on public.social_posts;
create policy "authenticated users can create their own posts" on public.social_posts
  for insert to authenticated
  with check (author_id = (select auth.uid()) and status in ('draft', 'published'));
drop policy if exists "authors can update their own posts" on public.social_posts;
create policy "authors can update their own posts" on public.social_posts
  for update to authenticated
  using (author_id = (select auth.uid()) and status in ('draft', 'published'))
  with check (author_id = (select auth.uid()) and status in ('draft', 'published'));

-- 4. Blocks apply to follows, likes, comments and saved posts.
create or replace function public.aivanta_social_blocked_with(p_other uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.social_user_blocks b
    where (b.blocker_id = p_other and b.blocked_id = (select auth.uid()))
       or (b.blocker_id = (select auth.uid()) and b.blocked_id = p_other)
  );
$$;

create or replace function public.aivanta_social_can_interact(p_post uuid, p_parent uuid default null)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.social_posts p
    where p.id = p_post
      and p.status = 'published'
      and not public.aivanta_social_blocked_with(p.author_id)
      and (p.visibility = 'public' or p.author_id = (select auth.uid())
        or (p.visibility = 'followers' and exists (
          select 1 from public.social_follows f
          where f.follower_id = (select auth.uid()) and f.following_id = p.author_id)))
  ) and (p_parent is null or exists (
    select 1 from public.social_comments c
    where c.id = p_parent and c.post_id = p_post and not public.aivanta_social_blocked_with(c.author_id)
  ));
$$;

drop policy if exists "users can create their own comments" on public.social_comments;
create policy "users can create their own comments" on public.social_comments
  for insert to authenticated
  with check (author_id = (select auth.uid()) and status = 'published'
    and public.aivanta_social_can_interact(post_id, parent_id));

drop policy if exists "users can follow as themselves" on public.social_follows;
create policy "users can follow as themselves" on public.social_follows
  for insert to authenticated
  with check (follower_id = (select auth.uid()) and follower_id <> following_id
    and not public.aivanta_social_blocked_with(following_id));

drop policy if exists "users can save their own bookmarks" on public.social_bookmarks;
create policy "users can save their own bookmarks" on public.social_bookmarks
  for insert to authenticated
  with check (user_id = (select auth.uid()) and public.aivanta_social_can_interact(post_id));

-- 5. Likes follow the visibility of the post; follow lists belong to the two people involved.
-- Visitors keep the table grants because the public post policy reads social_follows; no policy
-- gives them rows here.
drop policy if exists "users can like as themselves" on public.social_likes;
create policy "users can like as themselves" on public.social_likes
  for insert to authenticated
  with check (user_id = (select auth.uid()) and public.aivanta_social_can_interact(post_id));
drop policy if exists "likes are publicly readable" on public.social_likes;
drop policy if exists "likes are readable with their post" on public.social_likes;
create policy "likes are readable with their post" on public.social_likes
  for select to authenticated
  using (user_id = (select auth.uid()) or exists (select 1 from public.social_posts p where p.id = post_id));

drop policy if exists "follows are publicly readable" on public.social_follows;
drop policy if exists "people can read their own follows" on public.social_follows;
create policy "people can read their own follows" on public.social_follows
  for select to authenticated
  using (follower_id = (select auth.uid()) or following_id = (select auth.uid()));

create or replace function public.aivanta_follow_counts(p_user uuid)
returns table (followers bigint, following bigint) language sql stable security definer set search_path = ''
as $$
  select (select count(*) from public.social_follows f where f.following_id = p_user),
         (select count(*) from public.social_follows f where f.follower_id = p_user);
$$;

-- 6. Direct messages: no messages across a block, and a limit that parallel requests cannot pass.
create index if not exists social_messages_sender_idx on public.social_messages (sender_id, created_at desc);

create or replace function public.aivanta_social_message_guard()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if exists (
    select 1 from public.social_conversation_members m
    join public.social_user_blocks b
      on (b.blocker_id = m.user_id and b.blocked_id = new.sender_id)
      or (b.blocker_id = new.sender_id and b.blocked_id = m.user_id)
    where m.conversation_id = new.conversation_id and m.user_id <> new.sender_id
  ) then
    raise exception 'MESSAGE_BLOCKED';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('aivanta_social_message:' || new.sender_id::text, 0));
  if (select count(*) from public.social_messages m
      where m.sender_id = new.sender_id and m.created_at > now() - interval '1 minute') >= 20
    or (select count(*) from public.social_messages m
      where m.sender_id = new.sender_id and m.created_at > now() - interval '1 hour') >= 200 then
    raise exception 'MESSAGE_RATE_LIMIT';
  end if;
  return new;
end;
$$;
drop trigger if exists social_message_guard on public.social_messages;
create trigger social_message_guard before insert on public.social_messages
  for each row execute function public.aivanta_social_message_guard();

-- 7. AI chat history is written by the server only.
drop policy if exists ai_chat_messages_insert_writer on public.ai_chat_messages;
revoke insert, update, delete on public.ai_chat_messages from public, anon, authenticated;

-- 8. Function access.
revoke all on function public.aivanta_my_location_city(), public.aivanta_nearby_creators(),
  public.aivanta_social_blocked_with(uuid), public.aivanta_social_can_interact(uuid, uuid),
  public.aivanta_follow_counts(uuid), public.aivanta_social_message_guard(),
  public.aivanta_social_profile_bootstrap() from public, anon, authenticated;
grant execute on function public.aivanta_my_location_city(), public.aivanta_nearby_creators(),
  public.aivanta_social_blocked_with(uuid), public.aivanta_social_can_interact(uuid, uuid),
  public.aivanta_follow_counts(uuid) to authenticated;

notify pgrst, 'reload schema';
