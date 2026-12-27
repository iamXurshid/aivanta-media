-- Rollback for supabase/migrations/20261226150000_optimize_rls_auth_function_initplans.sql
-- Restores the exact 25 production public RLS policies captured from project jmeiqyktdzbrcbbrbdtl
-- on 2026-12-27 (read-only pg_policies snapshot) to their pre-migration auth.uid() expressions.
-- Apply only with explicit owner approval if rollback is needed after running 20261226150000.

BEGIN;

-- 1. admin_users
ALTER POLICY "admin can read own access" ON public.admin_users
  USING (user_id = auth.uid());

-- 2. aivanta_user_preferences
ALTER POLICY "users manage their own AIVANTA preferences" ON public.aivanta_user_preferences
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- 3. reward_ledger
ALTER POLICY "users can read their reward ledger" ON public.reward_ledger
  USING ((user_id = auth.uid()) AND aivanta_is_workspace_member(workspace_id));

-- 4-6. social_bookmarks
ALTER POLICY "users can read their own bookmarks" ON public.social_bookmarks
  USING (user_id = auth.uid());

ALTER POLICY "users can remove their own bookmarks" ON public.social_bookmarks
  USING (user_id = auth.uid());

ALTER POLICY "users can save their own bookmarks" ON public.social_bookmarks
  WITH CHECK (user_id = auth.uid());

-- 7-9. social_comments
ALTER POLICY "authors can remove their own comments" ON public.social_comments
  USING (author_id = auth.uid());

ALTER POLICY "published comments are readable" ON public.social_comments
  USING (
    ((status = 'published'::text) AND (EXISTS (
      SELECT 1 FROM public.social_posts p WHERE p.id = social_comments.post_id
    )))
    OR (author_id = auth.uid())
  );

ALTER POLICY "users can create their own comments" ON public.social_comments
  WITH CHECK (
    (author_id = auth.uid()) AND (EXISTS (
      SELECT 1 FROM public.social_posts p
      WHERE p.id = social_comments.post_id AND p.status = 'published'::text
    ))
  );

-- 10. social_creator_preferences
ALTER POLICY "creators manage own preferences" ON public.social_creator_preferences
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- 11-12. social_follows
ALTER POLICY "users can follow as themselves" ON public.social_follows
  WITH CHECK ((follower_id = auth.uid()) AND (follower_id <> following_id));

ALTER POLICY "users can unfollow as themselves" ON public.social_follows
  USING (follower_id = auth.uid());

-- 13-14. social_likes
ALTER POLICY "users can like as themselves" ON public.social_likes
  WITH CHECK (user_id = auth.uid());

ALTER POLICY "users can unlike as themselves" ON public.social_likes
  USING (user_id = auth.uid());

-- 15-16. social_notifications
ALTER POLICY "users can mark their own notifications read" ON public.social_notifications
  USING (recipient_id = auth.uid())
  WITH CHECK (recipient_id = auth.uid());

ALTER POLICY "users can read their own notifications" ON public.social_notifications
  USING (recipient_id = auth.uid());

-- 17-20. social_posts
ALTER POLICY "authenticated users can create their own posts" ON public.social_posts
  WITH CHECK (author_id = auth.uid());

ALTER POLICY "authors can delete their own posts" ON public.social_posts
  USING (author_id = auth.uid());

ALTER POLICY "authors can update their own posts" ON public.social_posts
  USING (author_id = auth.uid())
  WITH CHECK (author_id = auth.uid());

ALTER POLICY "public can read public published posts" ON public.social_posts
  USING (
    ((status = 'published'::text) AND (visibility = 'public'::text))
    OR (author_id = auth.uid())
    OR (
      (status = 'published'::text)
      AND (visibility = 'followers'::text)
      AND (EXISTS (
        SELECT 1 FROM public.social_follows f
        WHERE f.follower_id = auth.uid() AND f.following_id = social_posts.author_id
      ))
    )
  );

-- 21-22. social_profiles
ALTER POLICY "users can create their own social profile" ON public.social_profiles
  WITH CHECK (user_id = auth.uid());

ALTER POLICY "users can update their own social profile" ON public.social_profiles
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- 23-24. social_recommendation_events
ALTER POLICY "users read their own recommendation events" ON public.social_recommendation_events
  USING (user_id = auth.uid());

ALTER POLICY "users write their own recommendation events" ON public.social_recommendation_events
  WITH CHECK (
    (user_id = auth.uid()) AND (EXISTS (
      SELECT 1 FROM public.social_posts p
      WHERE p.id = social_recommendation_events.post_id AND p.status = 'published'::text
    ))
  );

-- 25. workspace_members
ALTER POLICY "users can read their memberships" ON public.workspace_members
  USING (user_id = auth.uid());

COMMIT;
