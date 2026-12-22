-- Rollback for 20261222092920_harden_security_definer_search_path.sql.
-- Restores each SECURITY DEFINER function's prior search_path setting.

ALTER FUNCTION public.aivanta_claim_agent_run() SET search_path = public, pg_temp;
ALTER FUNCTION public.aivanta_claim_marketing_publications(integer) SET search_path = public, pg_temp;
ALTER FUNCTION public.aivanta_claim_social_publication(text, text) SET search_path = public, pg_temp;
ALTER FUNCTION public.aivanta_client_workspace(uuid) SET search_path = public, pg_temp;
ALTER FUNCTION public.aivanta_create_personal_workspace(text) SET search_path = public, auth, pg_temp;
ALTER FUNCTION public.aivanta_is_client_member(uuid) SET search_path = public, pg_temp;
ALTER FUNCTION public.aivanta_is_conversation_member(uuid) SET search_path = public, auth;
ALTER FUNCTION public.aivanta_is_workspace_member(uuid) SET search_path = public, auth;
ALTER FUNCTION public.aivanta_social_comment_count() SET search_path = public;
ALTER FUNCTION public.aivanta_social_like_count() SET search_path = public;
ALTER FUNCTION public.aivanta_social_notify() SET search_path = public;
ALTER FUNCTION public.aivanta_social_profile_bootstrap() SET search_path = public, auth;
ALTER FUNCTION public.aivanta_submit_marketing_draft(uuid, uuid, uuid, text, text, text, uuid, jsonb, uuid[], timestamp with time zone, boolean) SET search_path = public, pg_temp;
ALTER FUNCTION public.get_creator_analytics(integer) SET search_path = public, pg_temp;
ALTER FUNCTION public.increment_article_views(text) SET search_path = public;
