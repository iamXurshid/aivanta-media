-- PostgreSQL 17 regression: table-level REVOKE does not clear column ACLs.
\set ON_ERROR_STOP on
BEGIN;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;

CREATE TABLE public.admin_users (id bigint, user_id uuid);
CREATE TABLE public.articles (id bigint, title text);
CREATE TABLE public.social_posts (
  id bigint, author_id uuid, body text, media_mime text, media_path text,
  media_size bigint, media_thumbnail_url text, media_url text, post_type text,
  source_url text, status text, title text, visibility text
);
CREATE TABLE public.social_profiles (
  avatar_url text, bio text, display_name text, user_id uuid, username text,
  website_url text, discover_nearby boolean, location_city text
);
CREATE TABLE public.social_notifications (is_read boolean, id bigint);
CREATE TABLE public.workspace_members(user_id uuid, workspace_id uuid, role text, created_at timestamptz);
CREATE TABLE public.workspaces(id uuid, name text, slug text, status text, created_at timestamptz, updated_at timestamptz);

GRANT SELECT ON public.articles, public.social_posts, public.social_profiles TO anon, authenticated;
GRANT ALL PRIVILEGES (id, user_id) ON public.admin_users TO anon, authenticated;
GRANT ALL PRIVILEGES (id, title) ON public.articles TO anon, authenticated;
GRANT ALL PRIVILEGES (id, author_id, body, media_thumbnail_url)
  ON public.social_posts TO anon, authenticated;
GRANT ALL PRIVILEGES (is_read, id) ON public.social_notifications TO anon, authenticated;
GRANT ALL PRIVILEGES (display_name, username, avatar_url, website_url)
  ON public.social_profiles TO authenticated;
GRANT SELECT ON public.workspace_members, public.workspaces TO authenticated;

-- Simulate migration 2 first: table-level anon SELECT is removed.
REVOKE SELECT ON public.workspace_members, public.workspaces FROM anon;
-- Explicit column grants may remain independently of table-level grants.
-- Seed the residual column ACLs after the table-level revoke so this fixture isolates the exact PostgreSQL 17 rollback contract.
-- Seed them after the table-level revoke to model that residual ACL state.
GRANT SELECT (user_id, workspace_id, role, created_at) ON public.workspace_members TO anon, authenticated;
GRANT SELECT (id, name, slug, status, created_at, updated_at) ON public.workspaces TO anon, authenticated;

-- Existing approved contracts before the column-only cleanup.
REVOKE INSERT, UPDATE ON public.social_posts FROM authenticated;
GRANT INSERT (author_id, body, media_thumbnail_url), UPDATE (body, media_thumbnail_url)
  ON public.social_posts TO authenticated;
REVOKE INSERT, UPDATE ON public.social_profiles FROM authenticated;
-- Match the exact authenticated profile column grants observed in production.
GRANT INSERT (avatar_url, bio, display_name, user_id, username, website_url),
      UPDATE (avatar_url, bio, discover_nearby, display_name, location_city, username, website_url)
  ON public.social_profiles TO authenticated;
REVOKE INSERT ON public.social_notifications FROM authenticated;
GRANT UPDATE (is_read) ON public.social_notifications TO authenticated;

\ir ../supabase/migrations/20261226120000_restrict_existing_public_column_grants.sql

DO $$
BEGIN
  IF has_column_privilege('anon','public.admin_users','id','SELECT')
     OR has_column_privilege('anon','public.admin_users','id','INSERT')
     OR has_column_privilege('authenticated','public.admin_users','user_id','UPDATE') THEN
    RAISE EXCEPTION 'Private table column grants survived';
  END IF;
  IF has_column_privilege('anon','public.articles','id','INSERT')
     OR has_column_privilege('authenticated','public.articles','title','UPDATE') THEN
    RAISE EXCEPTION 'Article write column grants survived';
  END IF;
  IF has_column_privilege('anon','public.workspace_members','user_id','SELECT')
     OR has_column_privilege('anon','public.workspaces','id','SELECT') THEN
    RAISE EXCEPTION 'Anonymous workspace column grants survived';
  END IF;
  IF NOT has_table_privilege('authenticated','public.workspace_members','SELECT')
     OR NOT has_table_privilege('authenticated','public.workspaces','SELECT') THEN
    RAISE EXCEPTION 'Authenticated workspace SELECT was unexpectedly removed';
  END IF;
  IF NOT has_table_privilege('anon','public.articles','SELECT')
     OR NOT has_table_privilege('authenticated','public.social_posts','SELECT') THEN
    RAISE EXCEPTION 'Table-level public/read grants were unexpectedly changed';
  END IF;
  IF has_column_privilege('anon','public.social_posts','id','INSERT')
     OR has_column_privilege('authenticated','public.social_posts','id','INSERT')
     OR NOT has_column_privilege('authenticated','public.social_posts','author_id','INSERT')
     OR NOT has_column_privilege('authenticated','public.social_posts','body','UPDATE')
     OR NOT has_column_privilege('authenticated','public.social_posts','media_thumbnail_url','INSERT') THEN
    RAISE EXCEPTION 'social_posts column allowlist is incorrect';
  END IF;
  IF has_column_privilege('anon','public.social_notifications','is_read','UPDATE')
     OR has_column_privilege('authenticated','public.social_notifications','id','UPDATE')
     OR NOT has_column_privilege('authenticated','public.social_notifications','is_read','UPDATE') THEN
    RAISE EXCEPTION 'social_notifications column allowlist is incorrect';
  END IF;
  IF has_column_privilege('anon','public.social_profiles','display_name','INSERT')
     OR NOT has_column_privilege('authenticated','public.social_profiles','display_name','INSERT')
     OR NOT has_column_privilege('authenticated','public.social_profiles','website_url','INSERT')
     OR NOT has_column_privilege('authenticated','public.social_profiles','avatar_url','UPDATE')
     OR NOT has_column_privilege('authenticated','public.social_profiles','discover_nearby','UPDATE')
     OR NOT has_column_privilege('authenticated','public.social_profiles','location_city','UPDATE') THEN
    RAISE EXCEPTION 'social_profiles column allowlist does not match the production ACL snapshot';
  END IF;
END
$$;

\ir ../supabase/rollback/rollback_20261226120000_restrict_existing_public_column_grants.sql

DO $$
BEGIN
  IF NOT has_column_privilege('anon','public.admin_users','id','INSERT') THEN
    RAISE EXCEPTION 'Rollback failed: anon admin_users.id INSERT';
  END IF;
  IF NOT has_column_privilege('authenticated','public.admin_users','user_id','UPDATE') THEN
    RAISE EXCEPTION 'Rollback failed: authenticated admin_users.user_id UPDATE';
  END IF;
  IF NOT has_column_privilege('anon','public.social_posts','id','INSERT') THEN
    RAISE EXCEPTION 'Rollback failed: anon social_posts.id INSERT';
  END IF;
  IF NOT has_column_privilege('authenticated','public.social_profiles','website_url','INSERT') THEN
    RAISE EXCEPTION 'Rollback failed: authenticated social_profiles.website_url INSERT';
  END IF;
  IF NOT has_column_privilege('anon','public.workspace_members','user_id','SELECT') THEN
    RAISE EXCEPTION 'Rollback failed: anon workspace_members.user_id SELECT';
  END IF;
  IF NOT has_column_privilege('anon','public.workspaces','id','SELECT') THEN
    RAISE EXCEPTION 'Rollback failed: anon workspaces.id SELECT';
  END IF;
END
$$;
ROLLBACK;
