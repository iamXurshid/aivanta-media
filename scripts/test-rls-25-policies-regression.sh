#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL must be set}"

MIGRATION="supabase/migrations/20261226150000_optimize_rls_auth_function_initplans.sql"
ROLLBACK_SQL="supabase/rollback/rollback_20261226150000_optimize_rls_auth_function_initplans.sql"

echo "=== [1/6] Setting up isolated 13-table / 25-policy production-mirror schema ==="
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
END
$$;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;

CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb
LANGUAGE sql STABLE
AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$;

GRANT USAGE ON SCHEMA auth TO anon, authenticated;
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION auth.jwt() TO anon, authenticated;

DROP TABLE IF EXISTS
  public.social_recommendation_events,
  public.social_notifications,
  public.social_bookmarks,
  public.social_likes,
  public.social_comments,
  public.social_follows,
  public.social_posts,
  public.social_profiles,
  public.social_creator_preferences,
  public.reward_ledger,
  public.workspace_members,
  public.aivanta_user_preferences,
  public.admin_users
CASCADE;

CREATE TABLE public.admin_users (
  user_id uuid PRIMARY KEY,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE public.aivanta_user_preferences (
  user_id uuid PRIMARY KEY,
  locale text NOT NULL DEFAULT 'en',
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE public.workspace_members (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  role text NOT NULL DEFAULT 'member',
  created_at timestamptz DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);

CREATE TABLE public.reward_ledger (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  entry_type text NOT NULL DEFAULT 'credit',
  amount numeric NOT NULL DEFAULT 0,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE public.social_profiles (
  user_id uuid PRIMARY KEY,
  username text NOT NULL,
  display_name text NOT NULL DEFAULT '',
  bio text DEFAULT '',
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE public.social_posts (
  id uuid PRIMARY KEY,
  author_id uuid NOT NULL,
  post_type text NOT NULL DEFAULT 'text',
  body text NOT NULL DEFAULT '',
  title text DEFAULT '',
  visibility text NOT NULL DEFAULT 'public',
  status text NOT NULL DEFAULT 'published',
  media_thumbnail_url text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE public.social_follows (
  follower_id uuid NOT NULL,
  following_id uuid NOT NULL,
  created_at timestamptz DEFAULT now(),
  PRIMARY KEY (follower_id, following_id)
);

CREATE TABLE public.social_bookmarks (
  user_id uuid NOT NULL,
  post_id uuid NOT NULL REFERENCES public.social_posts(id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now(),
  PRIMARY KEY (user_id, post_id)
);

CREATE TABLE public.social_comments (
  id uuid PRIMARY KEY,
  post_id uuid NOT NULL REFERENCES public.social_posts(id) ON DELETE CASCADE,
  author_id uuid NOT NULL,
  body text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'published',
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE public.social_creator_preferences (
  user_id uuid PRIMARY KEY,
  personalized_feed_enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE public.social_likes (
  post_id uuid NOT NULL REFERENCES public.social_posts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  created_at timestamptz DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE public.social_notifications (
  id uuid PRIMARY KEY,
  recipient_id uuid NOT NULL,
  actor_id uuid,
  post_id uuid,
  notification_type text NOT NULL DEFAULT 'like',
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE public.social_recommendation_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL,
  post_id uuid NOT NULL REFERENCES public.social_posts(id) ON DELETE CASCADE,
  event_type text NOT NULL DEFAULT 'view_3s',
  watch_ms integer DEFAULT 3000,
  created_at timestamptz DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.aivanta_is_workspace_member(target_workspace uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.workspace_members wm
    WHERE wm.workspace_id = target_workspace
      AND wm.user_id = auth.uid()
  );
$$;

REVOKE ALL ON FUNCTION public.aivanta_is_workspace_member(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aivanta_is_workspace_member(uuid) TO authenticated;

-- Mirror production table & column grants for anon and authenticated
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.social_comments, public.social_follows, public.social_likes, public.social_posts, public.social_profiles TO anon;

GRANT SELECT ON public.admin_users, public.reward_ledger, public.workspace_members TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.aivanta_user_preferences, public.social_creator_preferences TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.social_bookmarks, public.social_comments, public.social_follows, public.social_likes TO authenticated;
GRANT SELECT, INSERT ON public.social_recommendation_events TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
GRANT SELECT ON public.social_notifications TO authenticated;
GRANT UPDATE (is_read) ON public.social_notifications TO authenticated;
GRANT SELECT, DELETE ON public.social_posts TO authenticated;
GRANT INSERT (id, author_id, post_type, body, title, visibility, status, media_thumbnail_url) ON public.social_posts TO authenticated;
GRANT UPDATE (body, title, visibility, status, media_thumbnail_url) ON public.social_posts TO authenticated;
GRANT SELECT ON public.social_profiles TO authenticated;
GRANT INSERT (user_id, username, display_name, bio) ON public.social_profiles TO authenticated;
GRANT UPDATE (username, display_name, bio) ON public.social_profiles TO authenticated;

-- Enable RLS on all 13 tables
ALTER TABLE public.admin_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.aivanta_user_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reward_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_follows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_bookmarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_creator_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_likes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_recommendation_events ENABLE ROW LEVEL SECURITY;

-- Companion public-read policies present on production
CREATE POLICY "follows are publicly readable" ON public.social_follows FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "likes are publicly readable" ON public.social_likes FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "social profiles are publicly readable" ON public.social_profiles FOR SELECT TO anon, authenticated USING (true);

-- Exact 25 production policies (pre-migration unwrapped auth.uid())
CREATE POLICY "admin can read own access" ON public.admin_users FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "users manage their own AIVANTA preferences" ON public.aivanta_user_preferences FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "users can read their reward ledger" ON public.reward_ledger FOR SELECT TO authenticated USING ((user_id = auth.uid()) AND aivanta_is_workspace_member(workspace_id));
CREATE POLICY "users can read their own bookmarks" ON public.social_bookmarks FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "users can remove their own bookmarks" ON public.social_bookmarks FOR DELETE TO authenticated USING (user_id = auth.uid());
CREATE POLICY "users can save their own bookmarks" ON public.social_bookmarks FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY "authors can remove their own comments" ON public.social_comments FOR DELETE TO authenticated USING (author_id = auth.uid());
CREATE POLICY "published comments are readable" ON public.social_comments FOR SELECT TO anon, authenticated USING (((status = 'published'::text) AND (EXISTS (SELECT 1 FROM public.social_posts p WHERE p.id = social_comments.post_id))) OR (author_id = auth.uid()));
CREATE POLICY "users can create their own comments" ON public.social_comments FOR INSERT TO authenticated WITH CHECK ((author_id = auth.uid()) AND (EXISTS (SELECT 1 FROM public.social_posts p WHERE p.id = social_comments.post_id AND p.status = 'published'::text)));
CREATE POLICY "creators manage own preferences" ON public.social_creator_preferences FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "users can follow as themselves" ON public.social_follows FOR INSERT TO authenticated WITH CHECK ((follower_id = auth.uid()) AND (follower_id <> following_id));
CREATE POLICY "users can unfollow as themselves" ON public.social_follows FOR DELETE TO authenticated USING (follower_id = auth.uid());
CREATE POLICY "users can like as themselves" ON public.social_likes FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY "users can unlike as themselves" ON public.social_likes FOR DELETE TO authenticated USING (user_id = auth.uid());
CREATE POLICY "users can mark their own notifications read" ON public.social_notifications FOR UPDATE TO authenticated USING (recipient_id = auth.uid()) WITH CHECK (recipient_id = auth.uid());
CREATE POLICY "users can read their own notifications" ON public.social_notifications FOR SELECT TO authenticated USING (recipient_id = auth.uid());
CREATE POLICY "authenticated users can create their own posts" ON public.social_posts FOR INSERT TO authenticated WITH CHECK (author_id = auth.uid());
CREATE POLICY "authors can delete their own posts" ON public.social_posts FOR DELETE TO authenticated USING (author_id = auth.uid());
CREATE POLICY "authors can update their own posts" ON public.social_posts FOR UPDATE TO authenticated USING (author_id = auth.uid()) WITH CHECK (author_id = auth.uid());
CREATE POLICY "public can read public published posts" ON public.social_posts FOR SELECT TO anon, authenticated USING (((status = 'published'::text) AND (visibility = 'public'::text)) OR (author_id = auth.uid()) OR ((status = 'published'::text) AND (visibility = 'followers'::text) AND (EXISTS (SELECT 1 FROM public.social_follows f WHERE f.follower_id = auth.uid() AND f.following_id = social_posts.author_id))));
CREATE POLICY "users can create their own social profile" ON public.social_profiles FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY "users can update their own social profile" ON public.social_profiles FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "users read their own recommendation events" ON public.social_recommendation_events FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "users write their own recommendation events" ON public.social_recommendation_events FOR INSERT TO authenticated WITH CHECK ((user_id = auth.uid()) AND (EXISTS (SELECT 1 FROM public.social_posts p WHERE p.id = social_recommendation_events.post_id AND p.status = 'published'::text)));
CREATE POLICY "users can read their memberships" ON public.workspace_members FOR SELECT TO authenticated USING (user_id = auth.uid());

-- Seed deterministic test data (owner, follower, outsider, workspace)
-- Owner:    11111111-1111-1111-1111-111111111111
-- Follower: 22222222-2222-2222-2222-222222222222
-- Outsider: 33333333-3333-3333-3333-333333333333
-- WS1:      aaaa1111-1111-1111-1111-111111111111
-- WS2:      aaaa2222-2222-2222-2222-222222222222
INSERT INTO public.admin_users(user_id) VALUES ('11111111-1111-1111-1111-111111111111');
INSERT INTO public.aivanta_user_preferences(user_id, locale) VALUES
  ('11111111-1111-1111-1111-111111111111', 'uz'),
  ('22222222-2222-2222-2222-222222222222', 'en');
INSERT INTO public.workspace_members(workspace_id, user_id, role) VALUES
  ('aaaa1111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', 'owner'),
  ('aaaa2222-2222-2222-2222-222222222222', '22222222-2222-2222-2222-222222222222', 'owner');
INSERT INTO public.reward_ledger(id, workspace_id, user_id, amount) VALUES
  ('bbbb1111-1111-1111-1111-111111111111', 'aaaa1111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', 100),
  ('bbbb2222-2222-2222-2222-222222222222', 'aaaa2222-2222-2222-2222-222222222222', '11111111-1111-1111-1111-111111111111', 50);
INSERT INTO public.social_profiles(user_id, username, display_name) VALUES
  ('11111111-1111-1111-1111-111111111111', 'owner_user', 'Owner'),
  ('22222222-2222-2222-2222-222222222222', 'follower_user', 'Follower');
INSERT INTO public.social_posts(id, author_id, body, visibility, status) VALUES
  ('cccc1111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', 'public post', 'public', 'published'),
  ('cccc2222-2222-2222-2222-222222222222', '11111111-1111-1111-1111-111111111111', 'followers post', 'followers', 'published'),
  ('cccc3333-3333-3333-3333-333333333333', '11111111-1111-1111-1111-111111111111', 'private draft', 'private', 'draft');
INSERT INTO public.social_follows(follower_id, following_id) VALUES
  ('22222222-2222-2222-2222-222222222222', '11111111-1111-1111-1111-111111111111');
INSERT INTO public.social_bookmarks(user_id, post_id) VALUES
  ('11111111-1111-1111-1111-111111111111', 'cccc1111-1111-1111-1111-111111111111');
INSERT INTO public.social_comments(id, post_id, author_id, body, status) VALUES
  ('dddd1111-1111-1111-1111-111111111111', 'cccc1111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', 'pub comment', 'published'),
  ('dddd2222-2222-2222-2222-222222222222', 'cccc1111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', 'hidden comment', 'hidden');
INSERT INTO public.social_creator_preferences(user_id, personalized_feed_enabled) VALUES
  ('11111111-1111-1111-1111-111111111111', true);
INSERT INTO public.social_likes(post_id, user_id) VALUES
  ('cccc1111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111');
INSERT INTO public.social_notifications(id, recipient_id, actor_id, post_id, is_read) VALUES
  ('eeee1111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222', 'cccc1111-1111-1111-1111-111111111111', false);
INSERT INTO public.social_recommendation_events(user_id, post_id, event_type) VALUES
  ('11111111-1111-1111-1111-111111111111', 'cccc1111-1111-1111-1111-111111111111', 'view_3s');
SQL

# Reusable behavioral test suite covering all 25 policies across owner, non-owner, follower, auth-no-sub, and anon
run_behavioral_suite() {
  local PHASE="$1"
  echo "=== Running 25-policy behavioral suite [$PHASE] ==="
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v phase="$PHASE" <<'SQL'
DO $$
DECLARE
  v_owner uuid := '11111111-1111-1111-1111-111111111111';
  v_follower uuid := '22222222-2222-2222-2222-222222222222';
  v_outsider uuid := '33333333-3333-3333-3333-333333333333';
  v_pub_post uuid := 'cccc1111-1111-1111-1111-111111111111';
  v_draft_post uuid := 'cccc3333-3333-3333-3333-333333333333';
  v_cnt integer;
  v_blocked boolean;
BEGIN
  -- 1. admin_users::admin can read own access [SELECT]
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
  SELECT count(*) INTO v_cnt FROM public.admin_users;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'P01 FAIL: owner expected 1, got %', v_cnt; END IF;
  PERFORM set_config('request.jwt.claim.sub', v_outsider::text, true);
  SELECT count(*) INTO v_cnt FROM public.admin_users;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'P01 FAIL: non-owner expected 0, got %', v_cnt; END IF;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  SELECT count(*) INTO v_cnt FROM public.admin_users;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'P01 FAIL: auth-no-sub expected 0, got %', v_cnt; END IF;
  SET LOCAL ROLE anon;
  v_blocked := false;
  BEGIN
    PERFORM count(*) FROM public.admin_users;
  EXCEPTION WHEN insufficient_privilege THEN v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'P01 FAIL: anon should lack privilege on admin_users'; END IF;
  RAISE NOTICE 'PASS [01/25] admin_users::admin can read own access';

  -- 2. aivanta_user_preferences::users manage their own AIVANTA preferences [ALL]
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
  SELECT count(*) INTO v_cnt FROM public.aivanta_user_preferences;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'P02 FAIL: owner SELECT expected 1, got %', v_cnt; END IF;
  UPDATE public.aivanta_user_preferences SET locale = 'uz' WHERE user_id = v_owner;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'P02 FAIL: owner UPDATE expected 1, got %', v_cnt; END IF;
  UPDATE public.aivanta_user_preferences SET locale = 'ru' WHERE user_id = v_follower;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'P02 FAIL: non-owner UPDATE should affect 0 rows, got %', v_cnt; END IF;
  v_blocked := false;
  BEGIN
    INSERT INTO public.aivanta_user_preferences(user_id, locale) VALUES (v_outsider, 'en');
  EXCEPTION WHEN insufficient_privilege THEN v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'P02 FAIL: owner inserting for outsider should fail RLS'; END IF;
  SET LOCAL ROLE anon;
  v_blocked := false;
  BEGIN
    PERFORM count(*) FROM public.aivanta_user_preferences;
  EXCEPTION WHEN insufficient_privilege THEN v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'P02 FAIL: anon should lack privilege'; END IF;
  RAISE NOTICE 'PASS [02/25] aivanta_user_preferences::users manage their own AIVANTA preferences';

  -- 3. reward_ledger::users can read their reward ledger [SELECT]
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
  SELECT count(*) INTO v_cnt FROM public.reward_ledger;
  -- Owner has 2 rows in reward_ledger, but is only a member of WS1 -> must see exactly 1!
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'P03 FAIL: owner should see only member workspace row (1), got %', v_cnt; END IF;
  PERFORM set_config('request.jwt.claim.sub', v_follower::text, true);
  SELECT count(*) INTO v_cnt FROM public.reward_ledger;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'P03 FAIL: non-owner expected 0, got %', v_cnt; END IF;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  SELECT count(*) INTO v_cnt FROM public.reward_ledger;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'P03 FAIL: auth-no-sub expected 0, got %', v_cnt; END IF;
  SET LOCAL ROLE anon;
  v_blocked := false;
  BEGIN PERFORM count(*) FROM public.reward_ledger; EXCEPTION WHEN insufficient_privilege THEN v_blocked := true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'P03 FAIL: anon should lack privilege'; END IF;
  RAISE NOTICE 'PASS [03/25] reward_ledger::users can read their reward ledger';

  -- 4, 5, 6. social_bookmarks [SELECT, DELETE, INSERT]
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
  SELECT count(*) INTO v_cnt FROM public.social_bookmarks;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'P04 FAIL: owner SELECT expected 1, got %', v_cnt; END IF;
  PERFORM set_config('request.jwt.claim.sub', v_outsider::text, true);
  SELECT count(*) INTO v_cnt FROM public.social_bookmarks;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'P04 FAIL: non-owner SELECT expected 0, got %', v_cnt; END IF;
  DELETE FROM public.social_bookmarks WHERE user_id = v_owner;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'P05 FAIL: non-owner DELETE should affect 0, got %', v_cnt; END IF;
  v_blocked := false;
  BEGIN
    INSERT INTO public.social_bookmarks(user_id, post_id) VALUES (v_owner, v_pub_post);
  EXCEPTION WHEN insufficient_privilege THEN v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'P06 FAIL: non-owner INSERT as owner should fail RLS'; END IF;
  INSERT INTO public.social_bookmarks(user_id, post_id) VALUES (v_outsider, v_pub_post);
  DELETE FROM public.social_bookmarks WHERE user_id = v_outsider AND post_id = v_pub_post;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'P05 FAIL: owner DELETE expected 1, got %', v_cnt; END IF;
  SET LOCAL ROLE anon;
  v_blocked := false;
  BEGIN PERFORM count(*) FROM public.social_bookmarks; EXCEPTION WHEN insufficient_privilege THEN v_blocked := true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'P04 FAIL: anon should lack privilege'; END IF;
  RAISE NOTICE 'PASS [04-06/25] social_bookmarks SELECT/DELETE/INSERT';

  -- 7, 8, 9. social_comments [DELETE, SELECT, INSERT]
  SET LOCAL ROLE anon;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  SELECT count(*) INTO v_cnt FROM public.social_comments;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'P08 FAIL: anon expected 1 published comment, got %', v_cnt; END IF;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
  SELECT count(*) INTO v_cnt FROM public.social_comments;
  IF v_cnt <> 2 THEN RAISE EXCEPTION 'P08 FAIL: owner expected 2 comments (published+hidden), got %', v_cnt; END IF;
  PERFORM set_config('request.jwt.claim.sub', v_outsider::text, true);
  SELECT count(*) INTO v_cnt FROM public.social_comments;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'P08 FAIL: outsider expected 1 published comment, got %', v_cnt; END IF;
  DELETE FROM public.social_comments WHERE author_id = v_owner;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'P07 FAIL: non-owner DELETE expected 0, got %', v_cnt; END IF;
  -- Outsider cannot insert comment on draft post or as another user
  v_blocked := false;
  BEGIN
    INSERT INTO public.social_comments(id, post_id, author_id, body) VALUES ('dddd9999-1111-1111-1111-111111111111', v_draft_post, v_outsider, 'bad');
  EXCEPTION WHEN insufficient_privilege THEN v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'P09 FAIL: comment on draft post should fail RLS'; END IF;
  INSERT INTO public.social_comments(id, post_id, author_id, body) VALUES ('dddd8888-1111-1111-1111-111111111111', v_pub_post, v_outsider, 'ok');
  DELETE FROM public.social_comments WHERE id = 'dddd8888-1111-1111-1111-111111111111';
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'P07 FAIL: author DELETE expected 1, got %', v_cnt; END IF;
  RAISE NOTICE 'PASS [07-09/25] social_comments DELETE/SELECT/INSERT';

  -- 10. social_creator_preferences [ALL]
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
  SELECT count(*) INTO v_cnt FROM public.social_creator_preferences;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'P10 FAIL: owner expected 1, got %', v_cnt; END IF;
  PERFORM set_config('request.jwt.claim.sub', v_outsider::text, true);
  SELECT count(*) INTO v_cnt FROM public.social_creator_preferences;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'P10 FAIL: non-owner expected 0, got %', v_cnt; END IF;
  v_blocked := false;
  BEGIN
    INSERT INTO public.social_creator_preferences(user_id) VALUES (v_owner);
  EXCEPTION WHEN insufficient_privilege THEN v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'P10 FAIL: non-owner INSERT should fail RLS'; END IF;
  SET LOCAL ROLE anon;
  v_blocked := false;
  BEGIN PERFORM count(*) FROM public.social_creator_preferences; EXCEPTION WHEN insufficient_privilege THEN v_blocked := true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'P10 FAIL: anon should lack privilege'; END IF;
  RAISE NOTICE 'PASS [10/25] social_creator_preferences::creators manage own preferences';

  -- 11, 12. social_follows [INSERT, DELETE]
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_outsider::text, true);
  -- Cannot self-follow
  v_blocked := false;
  BEGIN
    INSERT INTO public.social_follows(follower_id, following_id) VALUES (v_outsider, v_outsider);
  EXCEPTION WHEN insufficient_privilege THEN v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'P11 FAIL: self-follow should fail RLS'; END IF;
  -- Cannot follow as someone else
  v_blocked := false;
  BEGIN
    INSERT INTO public.social_follows(follower_id, following_id) VALUES (v_owner, v_follower);
  EXCEPTION WHEN insufficient_privilege THEN v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'P11 FAIL: follow as other user should fail RLS'; END IF;
  -- Cannot unfollow someone else's follow
  DELETE FROM public.social_follows WHERE follower_id = v_follower;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'P12 FAIL: non-owner DELETE expected 0, got %', v_cnt; END IF;
  -- Can follow and unfollow as self
  INSERT INTO public.social_follows(follower_id, following_id) VALUES (v_outsider, v_follower);
  DELETE FROM public.social_follows WHERE follower_id = v_outsider AND following_id = v_follower;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'P12 FAIL: owner DELETE expected 1, got %', v_cnt; END IF;
  RAISE NOTICE 'PASS [11-12/25] social_follows INSERT/DELETE';

  -- 13, 14. social_likes [INSERT, DELETE]
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_outsider::text, true);
  v_blocked := false;
  BEGIN
    INSERT INTO public.social_likes(post_id, user_id) VALUES (v_pub_post, v_owner);
  EXCEPTION WHEN insufficient_privilege THEN v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'P13 FAIL: like as other user should fail RLS'; END IF;
  DELETE FROM public.social_likes WHERE user_id = v_owner;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'P14 FAIL: non-owner unlike expected 0, got %', v_cnt; END IF;
  INSERT INTO public.social_likes(post_id, user_id) VALUES (v_pub_post, v_outsider);
  DELETE FROM public.social_likes WHERE post_id = v_pub_post AND user_id = v_outsider;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'P14 FAIL: owner unlike expected 1, got %', v_cnt; END IF;
  RAISE NOTICE 'PASS [13-14/25] social_likes INSERT/DELETE';

  -- 15, 16. social_notifications [UPDATE, SELECT]
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
  SELECT count(*) INTO v_cnt FROM public.social_notifications;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'P16 FAIL: recipient SELECT expected 1, got %', v_cnt; END IF;
  UPDATE public.social_notifications SET is_read = true WHERE id = 'eeee1111-1111-1111-1111-111111111111';
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'P15 FAIL: recipient UPDATE expected 1, got %', v_cnt; END IF;
  UPDATE public.social_notifications SET is_read = false WHERE id = 'eeee1111-1111-1111-1111-111111111111';
  PERFORM set_config('request.jwt.claim.sub', v_outsider::text, true);
  SELECT count(*) INTO v_cnt FROM public.social_notifications;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'P16 FAIL: non-recipient SELECT expected 0, got %', v_cnt; END IF;
  UPDATE public.social_notifications SET is_read = true WHERE id = 'eeee1111-1111-1111-1111-111111111111';
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'P15 FAIL: non-recipient UPDATE expected 0, got %', v_cnt; END IF;
  SET LOCAL ROLE anon;
  v_blocked := false;
  BEGIN PERFORM count(*) FROM public.social_notifications; EXCEPTION WHEN insufficient_privilege THEN v_blocked := true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'P16 FAIL: anon should lack privilege'; END IF;
  RAISE NOTICE 'PASS [15-16/25] social_notifications UPDATE/SELECT';

  -- 17, 18, 19, 20. social_posts [INSERT, DELETE, UPDATE, SELECT]
  SET LOCAL ROLE anon;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  SELECT count(*) INTO v_cnt FROM public.social_posts;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'P20 FAIL: anon expected 1 public post, got %', v_cnt; END IF;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_outsider::text, true);
  SELECT count(*) INTO v_cnt FROM public.social_posts;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'P20 FAIL: non-follower expected 1 public post, got %', v_cnt; END IF;
  PERFORM set_config('request.jwt.claim.sub', v_follower::text, true);
  SELECT count(*) INTO v_cnt FROM public.social_posts;
  IF v_cnt <> 2 THEN RAISE EXCEPTION 'P20 FAIL: follower expected 2 posts (public+followers), got %', v_cnt; END IF;
  PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
  SELECT count(*) INTO v_cnt FROM public.social_posts;
  IF v_cnt <> 3 THEN RAISE EXCEPTION 'P20 FAIL: author expected 3 posts (public+followers+draft), got %', v_cnt; END IF;
  -- Non-owner cannot insert/update/delete owner's post
  PERFORM set_config('request.jwt.claim.sub', v_outsider::text, true);
  v_blocked := false;
  BEGIN
    INSERT INTO public.social_posts(id, author_id, body) VALUES ('cccc9999-1111-1111-1111-111111111111', v_owner, 'forged');
  EXCEPTION WHEN insufficient_privilege THEN v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'P17 FAIL: non-owner INSERT as owner should fail RLS'; END IF;
  UPDATE public.social_posts SET body = 'hacked' WHERE id = v_pub_post;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'P19 FAIL: non-owner UPDATE expected 0, got %', v_cnt; END IF;
  DELETE FROM public.social_posts WHERE id = v_pub_post;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'P18 FAIL: non-owner DELETE expected 0, got %', v_cnt; END IF;
  -- Author can insert, update (including media_thumbnail_url), and delete own post
  INSERT INTO public.social_posts(id, author_id, body, media_thumbnail_url)
    VALUES ('cccc8888-1111-1111-1111-111111111111', v_outsider, 'mine', 'https://example.com/thumb.jpg');
  UPDATE public.social_posts SET body = 'mine-v2' WHERE id = 'cccc8888-1111-1111-1111-111111111111';
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'P19 FAIL: owner UPDATE expected 1, got %', v_cnt; END IF;
  DELETE FROM public.social_posts WHERE id = 'cccc8888-1111-1111-1111-111111111111';
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'P18 FAIL: owner DELETE expected 1, got %', v_cnt; END IF;
  RAISE NOTICE 'PASS [17-20/25] social_posts INSERT/DELETE/UPDATE/SELECT';

  -- 21, 22. social_profiles [INSERT, UPDATE]
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_outsider::text, true);
  v_blocked := false;
  BEGIN
    INSERT INTO public.social_profiles(user_id, username) VALUES (v_owner, 'forged');
  EXCEPTION WHEN insufficient_privilege THEN v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'P21 FAIL: non-owner profile INSERT should fail RLS'; END IF;
  UPDATE public.social_profiles SET display_name = 'Hacked' WHERE user_id = v_owner;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'P22 FAIL: non-owner profile UPDATE expected 0, got %', v_cnt; END IF;
  INSERT INTO public.social_profiles(user_id, username, display_name) VALUES (v_outsider, 'outsider_u', 'Out');
  UPDATE public.social_profiles SET display_name = 'Outsider' WHERE user_id = v_outsider;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'P22 FAIL: owner profile UPDATE expected 1, got %', v_cnt; END IF;
  RAISE NOTICE 'PASS [21-22/25] social_profiles INSERT/UPDATE';

  -- 23, 24. social_recommendation_events [SELECT, INSERT]
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
  SELECT count(*) INTO v_cnt FROM public.social_recommendation_events;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'P23 FAIL: owner SELECT expected 1, got %', v_cnt; END IF;
  PERFORM set_config('request.jwt.claim.sub', v_outsider::text, true);
  SELECT count(*) INTO v_cnt FROM public.social_recommendation_events;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'P23 FAIL: non-owner SELECT expected 0, got %', v_cnt; END IF;
  v_blocked := false;
  BEGIN
    INSERT INTO public.social_recommendation_events(user_id, post_id, event_type) VALUES (v_outsider, v_draft_post, 'view_3s');
  EXCEPTION WHEN insufficient_privilege THEN v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'P24 FAIL: event on draft post should fail RLS'; END IF;
  INSERT INTO public.social_recommendation_events(user_id, post_id, event_type) VALUES (v_outsider, v_pub_post, 'view_3s');
  SELECT count(*) INTO v_cnt FROM public.social_recommendation_events;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'P23/P24 FAIL: outsider own event expected 1, got %', v_cnt; END IF;
  SET LOCAL ROLE anon;
  v_blocked := false;
  BEGIN PERFORM count(*) FROM public.social_recommendation_events; EXCEPTION WHEN insufficient_privilege THEN v_blocked := true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'P23 FAIL: anon should lack privilege'; END IF;
  RAISE NOTICE 'PASS [23-24/25] social_recommendation_events SELECT/INSERT';

  -- 25. workspace_members [SELECT]
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
  SELECT count(*) INTO v_cnt FROM public.workspace_members;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'P25 FAIL: owner expected 1 membership, got %', v_cnt; END IF;
  PERFORM set_config('request.jwt.claim.sub', v_outsider::text, true);
  SELECT count(*) INTO v_cnt FROM public.workspace_members;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'P25 FAIL: outsider expected 0 memberships, got %', v_cnt; END IF;
  SET LOCAL ROLE anon;
  v_blocked := false;
  BEGIN PERFORM count(*) FROM public.workspace_members; EXCEPTION WHEN insufficient_privilege THEN v_blocked := true; END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'P25 FAIL: anon should lack privilege'; END IF;
  RAISE NOTICE 'PASS [25/25] workspace_members::users can read their memberships';

  -- Reset role and clean up outsider ephemeral rows created during suite
  RESET ROLE;
  DELETE FROM public.social_profiles WHERE user_id = v_outsider;
  DELETE FROM public.social_recommendation_events WHERE user_id = v_outsider;
END
$$;
SQL
}

# 1. Baseline behavioral run (pre-migration unwrapped auth.uid())
run_behavioral_suite "PRE-MIGRATION (UNWRAPPED)"

echo "=== [2/6] Testing transactional rollback (BEGIN; migration; ROLLBACK;) ==="
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v migration="$MIGRATION" <<'SQL'
BEGIN;
\i :migration
ROLLBACK;

DO $$
DECLARE v_wrapped integer;
BEGIN
  SELECT count(*) INTO v_wrapped
  FROM pg_policies
  WHERE schemaname = 'public'
    AND (coalesce(qual,'') ~* 'select\s+auth\.(uid|jwt)' OR coalesce(with_check,'') ~* 'select\s+auth\.(uid|jwt)');
  IF v_wrapped <> 0 THEN
    RAISE EXCEPTION 'Transactional rollback left % wrapped policies', v_wrapped;
  END IF;
  RAISE NOTICE 'PASS [TX-ROLLBACK] All 25 policies intact after BEGIN/ROLLBACK';
END
$$;
SQL

echo "=== [3/6] Testing mixed wrapped/unwrapped expression normalization ==="
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v migration="$MIGRATION" <<'SQL'
-- Deliberately put social_posts SELECT policy into a mixed wrapped + unwrapped state
ALTER POLICY "public can read public published posts" ON public.social_posts
  USING (
    ((status = 'published'::text) AND (visibility = 'public'::text))
    OR (author_id = (SELECT auth.uid()))
    OR (
      (status = 'published'::text)
      AND (visibility = 'followers'::text)
      AND (EXISTS (
        SELECT 1 FROM public.social_follows f
        WHERE f.follower_id = auth.uid() AND f.following_id = social_posts.author_id
      ))
    )
  );
\i :migration
DO $$
DECLARE v_qual text; v_wrapped_cnt integer;
BEGIN
  SELECT qual INTO v_qual FROM pg_policies
  WHERE schemaname='public' AND tablename='social_posts' AND policyname='public can read public published posts';
  IF v_qual ~* '\(\s*select\s+\(\s*select\s+auth\.uid' THEN
    RAISE EXCEPTION 'Mixed normalization produced nested subquery: %', v_qual;
  END IF;
  v_wrapped_cnt := (length(lower(v_qual)) - length(replace(lower(v_qual), 'select auth.uid()', ''))) / length('select auth.uid()');
  IF v_wrapped_cnt <> 2 THEN
    RAISE EXCEPTION 'Expected exactly 2 wrapped auth.uid() calls in mixed social_posts policy, got %: %', v_wrapped_cnt, v_qual;
  END IF;
  RAISE NOTICE 'PASS [MIXED-EXPR] social_posts mixed wrapped+unwrapped normalized to 2 single-wrapped initplan calls';
END
$$;
SQL

echo "=== [4/6] Testing explicit rollback SQL file ==="
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v rollback_sql="$ROLLBACK_SQL" <<'SQL'
\i :rollback_sql
DO $$
DECLARE v_wrapped integer; v_unwrapped integer;
BEGIN
  SELECT count(*) INTO v_wrapped
  FROM pg_policies
  WHERE schemaname = 'public'
    AND (coalesce(qual,'') ~* 'select\s+auth\.(uid|jwt)' OR coalesce(with_check,'') ~* 'select\s+auth\.(uid|jwt)');
  SELECT count(*) INTO v_unwrapped
  FROM pg_policies
  WHERE schemaname = 'public'
    AND (coalesce(qual,'') ~* 'auth\.uid\(' OR coalesce(with_check,'') ~* 'auth\.uid\(');
  IF v_wrapped <> 0 OR v_unwrapped <> 25 THEN
    RAISE EXCEPTION 'Explicit rollback SQL mismatch: wrapped=%, total_auth_uid=%', v_wrapped, v_unwrapped;
  END IF;
  RAISE NOTICE 'PASS [ROLLBACK-SQL] Explicit rollback restored all 25 policies to unwrapped auth.uid()';
END
$$;
SQL

echo "=== [5/6] Applying migration TWICE (idempotency & AST verification) ==="
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v migration="$MIGRATION" <<'SQL'
\i :migration
\i :migration
DO $$
DECLARE
  v_total integer;
  v_nested integer;
  v_unwrapped integer;
BEGIN
  SELECT count(*) INTO v_total
  FROM pg_policies
  WHERE schemaname = 'public'
    AND (coalesce(qual,'') ~* 'select\s+auth\.uid\(' OR coalesce(with_check,'') ~* 'select\s+auth\.uid\(');

  SELECT count(*) INTO v_nested
  FROM pg_policies
  WHERE schemaname = 'public'
    AND (coalesce(qual,'') ~* 'select\s*\(\s*select\s+auth\.' OR coalesce(with_check,'') ~* 'select\s*\(\s*select\s+auth\.');

  -- Detect any auth.uid() NOT immediately preceded by 'select '
  SELECT count(*) INTO v_unwrapped
  FROM pg_policies
  WHERE schemaname = 'public'
    AND (
      regexp_replace(coalesce(qual,''), 'select\s+auth\.uid\(\)', '', 'gi') ~* 'auth\.uid\(\)'
      OR regexp_replace(coalesce(with_check,''), 'select\s+auth\.uid\(\)', '', 'gi') ~* 'auth\.uid\(\)'
    );

  IF v_total <> 25 THEN RAISE EXCEPTION 'Expected 25 optimized policies, got %', v_total; END IF;
  IF v_nested <> 0 THEN RAISE EXCEPTION 'Idempotency failure: % policies have nested subqueries', v_nested; END IF;
  IF v_unwrapped <> 0 THEN RAISE EXCEPTION 'Incomplete optimization: % policies still have unwrapped auth.uid()', v_unwrapped; END IF;
  RAISE NOTICE 'PASS [IDEMPOTENCY] All 25 policies cleanly wrapped after 2x apply (0 nested, 0 unwrapped)';
END
$$;
SQL

echo "=== [6/6] Running 25-policy behavioral suite AFTER 2x migration apply ==="
run_behavioral_suite "POST-MIGRATION (WRAPPED 2x)"

echo "=== ALL 25 RLS POLICY REGRESSION TESTS PASSED ==="
