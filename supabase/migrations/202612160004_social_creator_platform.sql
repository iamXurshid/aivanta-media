-- AIVANTA Social Platform — additive user-generated content foundation
-- Apply after the existing AIVANTA core migrations. Does not alter newsroom tables.

create extension if not exists pgcrypto;

create table if not exists public.social_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_]{3,24}$'),
  display_name text not null default 'AIVANTA Creator' check (char_length(display_name) between 1 and 60),
  bio text not null default '' check (char_length(bio) <= 280),
  avatar_url text,
  website_url text,
  is_verified boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.social_posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references auth.users(id) on delete cascade,
  post_type text not null default 'text' check (post_type in ('text','photo','reel','video','article')),
  body text not null default '' check (char_length(body) <= 20000),
  title text check (title is null or char_length(title) <= 180),
  media_path text,
  media_url text,
  media_mime text,
  media_size bigint check (media_size is null or media_size >= 0),
  source_url text,
  visibility text not null default 'public' check (visibility in ('public','followers','private')),
  status text not null default 'published' check (status in ('draft','published','hidden','removed')),
  like_count integer not null default 0 check (like_count >= 0),
  comment_count integer not null default 0 check (comment_count >= 0),
  view_count bigint not null default 0 check (view_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz not null default now(),
  constraint social_post_media_type_check check (
    (post_type in ('text','article') and (media_mime is null or media_mime like 'image/%'))
    or post_type in ('photo','reel','video')
  )
);

create table if not exists public.social_follows (
  follower_id uuid not null references auth.users(id) on delete cascade,
  following_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, following_id),
  constraint social_no_self_follow check (follower_id <> following_id)
);

create table if not exists public.social_likes (
  post_id uuid not null references public.social_posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table if not exists public.social_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.social_posts(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  parent_id uuid references public.social_comments(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 3000),
  status text not null default 'published' check (status in ('published','hidden','removed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.social_bookmarks (
  user_id uuid not null references auth.users(id) on delete cascade,
  post_id uuid not null references public.social_posts(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);

create table if not exists public.social_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references auth.users(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  post_id uuid references public.social_posts(id) on delete cascade,
  comment_id uuid references public.social_comments(id) on delete cascade,
  notification_type text not null check (notification_type in ('like','comment','follow','reply')),
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists social_posts_feed_idx on public.social_posts(status, visibility, published_at desc);
create index if not exists social_posts_author_idx on public.social_posts(author_id, created_at desc);
create index if not exists social_comments_post_idx on public.social_comments(post_id, created_at asc);
create index if not exists social_follows_following_idx on public.social_follows(following_id, created_at desc);
create index if not exists social_notifications_inbox_idx on public.social_notifications(recipient_id, is_read, created_at desc);

create or replace function public.aivanta_social_profile_bootstrap()
returns trigger language plpgsql security definer set search_path = public, auth
as $$
declare
  base_name text;
  candidate text;
begin
  base_name := lower(regexp_replace(coalesce(split_part(new.email, '@', 1), 'creator'), '[^a-zA-Z0-9_]', '', 'g'));
  if length(base_name) < 3 then base_name := 'creator'; end if;
  candidate := left(base_name, 18) || '_' || substr(replace(new.id::text, '-', ''), 1, 5);
  insert into public.social_profiles(user_id, username, display_name)
  values (new.id, candidate, coalesce(nullif(new.raw_user_meta_data->>'display_name',''), nullif(split_part(new.email,'@',1),''), 'AIVANTA Creator'))
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists aivanta_social_profile_on_signup on auth.users;
create trigger aivanta_social_profile_on_signup
  after insert on auth.users
  for each row execute function public.aivanta_social_profile_bootstrap();

create or replace function public.aivanta_social_touch_updated_at()
returns trigger language plpgsql set search_path = public
as $$ begin new.updated_at = now(); return new; end; $$;

drop trigger if exists social_profiles_touch on public.social_profiles;
create trigger social_profiles_touch before update on public.social_profiles
for each row execute function public.aivanta_social_touch_updated_at();
drop trigger if exists social_posts_touch on public.social_posts;
create trigger social_posts_touch before update on public.social_posts
for each row execute function public.aivanta_social_touch_updated_at();

create or replace function public.aivanta_social_notify()
returns trigger language plpgsql security definer set search_path = public
as $$
declare target uuid;
begin
  if tg_table_name = 'social_likes' then
    select author_id into target from public.social_posts where id = new.post_id;
    if target is not null and target <> new.user_id then
      insert into public.social_notifications(recipient_id, actor_id, post_id, notification_type)
      values(target, new.user_id, new.post_id, 'like');
    end if;
  elsif tg_table_name = 'social_comments' then
    select author_id into target from public.social_posts where id = new.post_id;
    if target is not null and target <> new.author_id then
      insert into public.social_notifications(recipient_id, actor_id, post_id, comment_id, notification_type)
      values(target, new.author_id, new.post_id, new.id, case when new.parent_id is null then 'comment' else 'reply' end);
    end if;
  elsif tg_table_name = 'social_follows' then
    insert into public.social_notifications(recipient_id, actor_id, notification_type)
    values(new.following_id, new.follower_id, 'follow');
  end if;
  return new;
end;
$$;

drop trigger if exists social_like_notify on public.social_likes;
create trigger social_like_notify after insert on public.social_likes for each row execute function public.aivanta_social_notify();
drop trigger if exists social_comment_notify on public.social_comments;
create trigger social_comment_notify after insert on public.social_comments for each row execute function public.aivanta_social_notify();
drop trigger if exists social_follow_notify on public.social_follows;
create trigger social_follow_notify after insert on public.social_follows for each row execute function public.aivanta_social_notify();

create or replace function public.aivanta_social_like_count()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update public.social_posts set like_count = like_count + 1 where id = new.post_id;
    return new;
  else
    update public.social_posts set like_count = greatest(0, like_count - 1) where id = old.post_id;
    return old;
  end if;
end;
$$;
drop trigger if exists social_like_count_insert on public.social_likes;
create trigger social_like_count_insert after insert on public.social_likes for each row execute function public.aivanta_social_like_count();
drop trigger if exists social_like_count_delete on public.social_likes;
create trigger social_like_count_delete after delete on public.social_likes for each row execute function public.aivanta_social_like_count();

create or replace function public.aivanta_social_comment_count()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update public.social_posts set comment_count = comment_count + 1 where id = new.post_id;
    return new;
  else
    update public.social_posts set comment_count = greatest(0, comment_count - 1) where id = old.post_id;
    return old;
  end if;
end;
$$;
drop trigger if exists social_comment_count_insert on public.social_comments;
create trigger social_comment_count_insert after insert on public.social_comments for each row execute function public.aivanta_social_comment_count();
drop trigger if exists social_comment_count_delete on public.social_comments;
create trigger social_comment_count_delete after delete on public.social_comments for each row execute function public.aivanta_social_comment_count();

alter table public.social_profiles enable row level security;
alter table public.social_posts enable row level security;
alter table public.social_follows enable row level security;
alter table public.social_likes enable row level security;
alter table public.social_comments enable row level security;
alter table public.social_bookmarks enable row level security;
alter table public.social_notifications enable row level security;

drop policy if exists "social profiles are publicly readable" on public.social_profiles;
create policy "social profiles are publicly readable" on public.social_profiles for select to anon, authenticated using (true);
drop policy if exists "users can create their own social profile" on public.social_profiles;
create policy "users can create their own social profile" on public.social_profiles for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "users can update their own social profile" on public.social_profiles;
create policy "users can update their own social profile" on public.social_profiles for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "public can read public published posts" on public.social_posts;
create policy "public can read public published posts" on public.social_posts for select to anon, authenticated using (
  (status = 'published' and visibility = 'public')
  or author_id = auth.uid()
  or (status = 'published' and visibility = 'followers' and exists (
    select 1 from public.social_follows f where f.follower_id = auth.uid() and f.following_id = author_id
  ))
);
drop policy if exists "authenticated users can create their own posts" on public.social_posts;
create policy "authenticated users can create their own posts" on public.social_posts for insert to authenticated with check (author_id = auth.uid());
drop policy if exists "authors can update their own posts" on public.social_posts;
create policy "authors can update their own posts" on public.social_posts for update to authenticated using (author_id = auth.uid()) with check (author_id = auth.uid());
drop policy if exists "authors can delete their own posts" on public.social_posts;
create policy "authors can delete their own posts" on public.social_posts for delete to authenticated using (author_id = auth.uid());

drop policy if exists "follows are publicly readable" on public.social_follows;
create policy "follows are publicly readable" on public.social_follows for select to anon, authenticated using (true);
drop policy if exists "users can follow as themselves" on public.social_follows;
create policy "users can follow as themselves" on public.social_follows for insert to authenticated with check (follower_id = auth.uid() and follower_id <> following_id);
drop policy if exists "users can unfollow as themselves" on public.social_follows;
create policy "users can unfollow as themselves" on public.social_follows for delete to authenticated using (follower_id = auth.uid());

drop policy if exists "likes are publicly readable" on public.social_likes;
create policy "likes are publicly readable" on public.social_likes for select to anon, authenticated using (true);
drop policy if exists "users can like as themselves" on public.social_likes;
create policy "users can like as themselves" on public.social_likes for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "users can unlike as themselves" on public.social_likes;
create policy "users can unlike as themselves" on public.social_likes for delete to authenticated using (user_id = auth.uid());

drop policy if exists "published comments are readable" on public.social_comments;
create policy "published comments are readable" on public.social_comments for select to anon, authenticated using (
  (status = 'published' and exists (
    select 1 from public.social_posts p where p.id = post_id
  )) or author_id = auth.uid()
);
drop policy if exists "users can create their own comments" on public.social_comments;
create policy "users can create their own comments" on public.social_comments for insert to authenticated with check (
  author_id = auth.uid() and exists (
    select 1 from public.social_posts p where p.id = post_id and p.status = 'published'
  )
);
drop policy if exists "authors can remove their own comments" on public.social_comments;
create policy "authors can remove their own comments" on public.social_comments for delete to authenticated using (author_id = auth.uid());

drop policy if exists "users can read their own bookmarks" on public.social_bookmarks;
create policy "users can read their own bookmarks" on public.social_bookmarks for select to authenticated using (user_id = auth.uid());
drop policy if exists "users can save their own bookmarks" on public.social_bookmarks;
create policy "users can save their own bookmarks" on public.social_bookmarks for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "users can remove their own bookmarks" on public.social_bookmarks;
create policy "users can remove their own bookmarks" on public.social_bookmarks for delete to authenticated using (user_id = auth.uid());

drop policy if exists "users can read their own notifications" on public.social_notifications;
create policy "users can read their own notifications" on public.social_notifications for select to authenticated using (recipient_id = auth.uid());
drop policy if exists "users can mark their own notifications read" on public.social_notifications;
create policy "users can mark their own notifications read" on public.social_notifications for update to authenticated using (recipient_id = auth.uid()) with check (recipient_id = auth.uid());

-- Public media bucket; uploads are size/type constrained and scoped to each authenticated user's folder.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('aivanta-social', 'aivanta-social', true, 104857600, array['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm','video/quicktime'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "social media is publicly readable" on storage.objects;
create policy "social media is publicly readable" on storage.objects for select to anon, authenticated using (bucket_id = 'aivanta-social');
drop policy if exists "users upload into their own social folder" on storage.objects;
create policy "users upload into their own social folder" on storage.objects for insert to authenticated with check (
  bucket_id = 'aivanta-social' and (storage.foldername(name))[1] = auth.uid()::text
);
drop policy if exists "users update their own social media" on storage.objects;
create policy "users update their own social media" on storage.objects for update to authenticated using (
  bucket_id = 'aivanta-social' and owner = auth.uid()
) with check (bucket_id = 'aivanta-social' and owner = auth.uid());
drop policy if exists "users delete their own social media" on storage.objects;
create policy "users delete their own social media" on storage.objects for delete to authenticated using (
  bucket_id = 'aivanta-social' and owner = auth.uid()
);

grant select on public.social_profiles, public.social_posts, public.social_follows, public.social_likes, public.social_comments to anon, authenticated;

-- Column-level grants prevent users from forging verification flags or engagement counters.
revoke insert, update on public.social_profiles from authenticated;
grant insert (user_id, username, display_name, bio, avatar_url, website_url) on public.social_profiles to authenticated;
grant update (username, display_name, bio, avatar_url, website_url) on public.social_profiles to authenticated;

revoke insert, update, delete on public.social_posts from authenticated;
grant insert (author_id, post_type, body, title, media_path, media_url, media_mime, media_size, source_url, visibility, status) on public.social_posts to authenticated;
grant update (post_type, body, title, media_path, media_url, media_mime, media_size, source_url, visibility, status) on public.social_posts to authenticated;
grant delete on public.social_posts to authenticated;

grant select, insert, delete on public.social_follows, public.social_likes to authenticated;
grant select, insert, delete on public.social_comments to authenticated;
grant select, insert, delete on public.social_bookmarks to authenticated;
revoke update on public.social_notifications from authenticated;
grant update (is_read) on public.social_notifications to authenticated;
grant select on public.social_notifications to authenticated;
