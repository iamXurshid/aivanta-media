-- Keep SECURITY DEFINER helpers used by RLS out of PostgREST's exposed public schema.
-- Policies still call these functions, but authenticated clients cannot invoke them as RPC endpoints.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;

create or replace function private.aivanta_social_blocked_with(p_other uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.social_user_blocks b
    where (b.blocker_id = p_other and b.blocked_id = (select auth.uid()))
       or (b.blocker_id = (select auth.uid()) and b.blocked_id = p_other)
  );
$$;

create or replace function private.aivanta_social_can_interact(p_post uuid, p_parent uuid default null)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.social_posts p
    where p.id = p_post
      and p.status = 'published'
      and not private.aivanta_social_blocked_with(p.author_id)
      and (p.visibility = 'public' or p.author_id = (select auth.uid())
        or (p.visibility = 'followers' and exists (
          select 1 from public.social_follows f
          where f.follower_id = (select auth.uid()) and f.following_id = p.author_id)))
  ) and (p_parent is null or exists (
    select 1 from public.social_comments c
    where c.id = p_parent and c.post_id = p_post
      and not private.aivanta_social_blocked_with(c.author_id)
  ));
$$;

revoke all on function private.aivanta_social_blocked_with(uuid) from public, anon, authenticated;
revoke all on function private.aivanta_social_can_interact(uuid, uuid) from public, anon, authenticated;
grant execute on function private.aivanta_social_blocked_with(uuid) to authenticated;
grant execute on function private.aivanta_social_can_interact(uuid, uuid) to authenticated;

drop policy if exists "users can follow as themselves" on public.social_follows;
create policy "users can follow as themselves" on public.social_follows
  for insert to authenticated
  with check (follower_id = (select auth.uid()) and follower_id <> following_id
    and not private.aivanta_social_blocked_with(following_id));

drop policy if exists "users can create their own comments" on public.social_comments;
create policy "users can create their own comments" on public.social_comments
  for insert to authenticated
  with check (author_id = (select auth.uid()) and status = 'published'
    and private.aivanta_social_can_interact(post_id, parent_id));

drop policy if exists "users can save their own bookmarks" on public.social_bookmarks;
create policy "users can save their own bookmarks" on public.social_bookmarks
  for insert to authenticated
  with check (user_id = (select auth.uid()) and private.aivanta_social_can_interact(post_id));

drop policy if exists "users can like as themselves" on public.social_likes;
create policy "users can like as themselves" on public.social_likes
  for insert to authenticated
  with check (user_id = (select auth.uid()) and private.aivanta_social_can_interact(post_id));

drop function if exists public.aivanta_social_can_interact(uuid, uuid);
drop function if exists public.aivanta_social_blocked_with(uuid);

notify pgrst, 'reload schema';
