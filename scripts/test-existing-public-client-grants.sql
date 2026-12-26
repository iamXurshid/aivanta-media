\set ON_ERROR_STOP on
BEGIN;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;

CREATE TABLE public.admin_users(id bigint);
CREATE TABLE public.agent_runs(id bigint);
CREATE TABLE public.ai_agents(id bigint);
CREATE TABLE public.articles(id bigint);
CREATE TABLE public.content_assets(id bigint);
CREATE TABLE public.reward_ledger(id bigint);
CREATE TABLE public.social_bookmarks(id bigint);
CREATE TABLE public.social_comments(id bigint);
CREATE TABLE public.social_follows(id bigint);
CREATE TABLE public.social_likes(id bigint);
CREATE TABLE public.social_notifications(id bigint, is_read boolean);
CREATE TABLE public.social_posts(id bigint, author_id uuid, body text, media_mime text, media_path text, media_size bigint, media_thumbnail_url text, media_url text, post_type text, source_url text, status text, title text, visibility text);
CREATE TABLE public.social_profiles(id bigint, display_name text, discover_nearby boolean);
CREATE TABLE public.social_recommendation_events(id bigint);
CREATE TABLE public.workspace_members(user_id uuid, workspace_id uuid, role text, created_at timestamptz);
CREATE TABLE public.workspaces(id uuid, name text, slug text, status text, created_at timestamptz, updated_at timestamptz);
CREATE SEQUENCE public.audit_events_id_seq;
CREATE SEQUENCE public.marketing_publication_attempts_id_seq;
CREATE SEQUENCE public.social_recommendation_events_id_seq;

-- Seed the excessive grants found in the production audit.
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO anon, authenticated;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;

-- Workspace tables have authenticated SELECT policies only; anon has no policy.
GRANT ALL PRIVILEGES ON TABLE public.workspace_members, public.workspaces TO anon, authenticated;
GRANT SELECT (user_id, workspace_id, role, created_at) ON public.workspace_members TO anon, authenticated;
GRANT SELECT (id, name, slug, status, created_at, updated_at) ON public.workspaces TO anon, authenticated;

-- Match the narrower existing grants and explicit column-level exceptions.
REVOKE INSERT, UPDATE ON public.social_posts FROM authenticated;
GRANT INSERT (author_id, body, media_mime, media_path, media_size, media_thumbnail_url, media_url, post_type, source_url, status, title, visibility), UPDATE (body, media_mime, media_path, media_size, media_thumbnail_url, media_url, post_type, source_url, status, title, visibility) ON public.social_posts TO authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public.social_notifications FROM authenticated;
GRANT UPDATE (is_read) ON public.social_notifications TO authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON public.social_profiles FROM authenticated;
GRANT INSERT (display_name), UPDATE (display_name, discover_nearby) ON public.social_profiles TO authenticated;

\ir ../supabase/migrations/20261226110000_restrict_existing_public_client_grants.sql

DO $$
BEGIN
  -- Tables without anonymous policies are completely inaccessible to anon.
  IF has_table_privilege('anon','public.admin_users','select')
     OR has_table_privilege('anon','public.content_assets','select')
     OR has_table_privilege('anon','public.social_bookmarks','select')
     OR has_table_privilege('anon','public.social_notifications','select')
     OR has_table_privilege('anon','public.social_recommendation_events','select')
     OR has_table_privilege('anon','public.workspace_members','select')
     OR has_table_privilege('anon','public.workspaces','select') THEN
    RAISE EXCEPTION 'Anonymous access remains on private tables';
  END IF;

  -- Workspace membership and workspace rows are not readable by anon.
  -- Explicit column grants are removed by the follow-up column ACL migration.
  IF NOT has_column_privilege('anon','public.workspace_members','user_id','SELECT')
     OR NOT has_column_privilege('anon','public.workspaces','id','SELECT') THEN
    RAISE EXCEPTION 'Expected residual workspace column ACL fixture is missing';
  END IF;

  -- Published articles and public social feeds remain readable.
  IF NOT has_table_privilege('anon','public.articles','select')
     OR NOT has_table_privilege('anon','public.social_comments','select')
     OR NOT has_table_privilege('anon','public.social_follows','select')
     OR NOT has_table_privilege('anon','public.social_likes','select')
     OR NOT has_table_privilege('anon','public.social_posts','select')
     OR NOT has_table_privilege('anon','public.social_profiles','select') THEN
    RAISE EXCEPTION 'Public read access was removed';
  END IF;

  -- No anonymous writes survive.
  IF has_table_privilege('anon','public.articles','insert')
     OR has_table_privilege('anon','public.social_comments','insert')
     OR has_table_privilege('anon','public.social_posts','delete') THEN
    RAISE EXCEPTION 'Anonymous table writes survive';
  END IF;

  -- Authenticated SELECT-only tables lose unnecessary DML.
  IF has_table_privilege('authenticated','public.admin_users','insert')
     OR has_table_privilege('authenticated','public.agent_runs','update')
     OR has_table_privilege('authenticated','public.ai_agents','delete')
     OR has_table_privilege('authenticated','public.content_assets','insert')
     OR has_table_privilege('authenticated','public.reward_ledger','delete') THEN
    RAISE EXCEPTION 'Authenticated DML remains on read-only tables';
  END IF;

  -- User-facing social operations remain intact.
  IF NOT has_table_privilege('authenticated','public.social_bookmarks','insert')
     OR NOT has_table_privilege('authenticated','public.social_bookmarks','delete')
     OR NOT has_table_privilege('authenticated','public.social_comments','insert')
     OR NOT has_table_privilege('authenticated','public.social_follows','delete')
     OR NOT has_table_privilege('authenticated','public.social_likes','insert')
     OR NOT has_table_privilege('authenticated','public.social_notifications','select') THEN
    RAISE EXCEPTION 'Supported authenticated social operation was removed';
  END IF;

  IF has_table_privilege('authenticated','public.social_bookmarks','update')
     OR has_table_privilege('authenticated','public.social_comments','update')
     OR has_table_privilege('authenticated','public.social_follows','update')
     OR has_table_privilege('authenticated','public.social_likes','update') THEN
    RAISE EXCEPTION 'Unneeded authenticated UPDATE remains';
  END IF;

  -- Column-level write paths remain available, without table-wide DML.
  IF has_table_privilege('authenticated','public.social_posts','insert')
     OR has_table_privilege('authenticated','public.social_posts','update')
     OR NOT has_column_privilege('authenticated','public.social_posts','media_thumbnail_url','INSERT')
     OR NOT has_column_privilege('authenticated','public.social_posts','media_thumbnail_url','UPDATE')
     OR NOT has_column_privilege('authenticated','public.social_notifications','is_read','UPDATE')
     OR NOT has_column_privilege('authenticated','public.social_profiles','display_name','UPDATE')
     OR NOT has_column_privilege('authenticated','public.social_profiles','discover_nearby','UPDATE')
     OR NOT has_column_privilege('authenticated','public.social_posts','body','UPDATE')
     OR NOT has_column_privilege('authenticated','public.social_posts','media_mime','INSERT')
     OR NOT has_column_privilege('authenticated','public.social_posts','media_path','UPDATE')
     OR NOT has_column_privilege('authenticated','public.social_posts','visibility','UPDATE') THEN
    RAISE EXCEPTION 'Column-scoped write path changed';
  END IF;

  IF has_table_privilege('authenticated','public.social_profiles','delete')
     OR NOT has_table_privilege('authenticated','public.social_recommendation_events','insert') THEN
    RAISE EXCEPTION 'Profile or recommendation-event grants are incorrect';
  END IF;

  -- Backend sequences are private; authenticated can still generate recommendation IDs.
  IF has_sequence_privilege('anon','public.audit_events_id_seq','usage')
     OR has_sequence_privilege('authenticated','public.marketing_publication_attempts_id_seq','usage')
     OR has_sequence_privilege('anon','public.social_recommendation_events_id_seq','usage')
     OR NOT has_sequence_privilege('authenticated','public.social_recommendation_events_id_seq','usage')
     OR has_sequence_privilege('authenticated','public.social_recommendation_events_id_seq','update') THEN
    RAISE EXCEPTION 'Sequence privileges are incorrect';
  END IF;
END
$$;
ROLLBACK;
