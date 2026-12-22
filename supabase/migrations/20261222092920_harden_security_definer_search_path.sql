-- SECURITY DEFINER routines must not resolve attacker-controlled objects.
-- All relations and non-built-in functions in these bodies are schema-qualified,
-- so an empty search_path is safe and follows Supabase's recommended pattern.
ALTER FUNCTION public.aivanta_claim_agent_run() SET search_path = '';
ALTER FUNCTION public.aivanta_claim_marketing_publications(integer) SET search_path = '';
ALTER FUNCTION public.aivanta_claim_social_publication(text, text) SET search_path = '';
ALTER FUNCTION public.aivanta_client_workspace(uuid) SET search_path = '';
ALTER FUNCTION public.aivanta_create_personal_workspace(text) SET search_path = '';
ALTER FUNCTION public.aivanta_is_client_member(uuid) SET search_path = '';
ALTER FUNCTION public.aivanta_is_conversation_member(uuid) SET search_path = '';
ALTER FUNCTION public.aivanta_is_workspace_member(uuid) SET search_path = '';
ALTER FUNCTION public.aivanta_social_comment_count() SET search_path = '';
ALTER FUNCTION public.aivanta_social_like_count() SET search_path = '';
ALTER FUNCTION public.aivanta_social_notify() SET search_path = '';
ALTER FUNCTION public.aivanta_social_profile_bootstrap() SET search_path = '';
ALTER FUNCTION public.aivanta_submit_marketing_draft(uuid, uuid, uuid, text, text, text, uuid, jsonb, uuid[], timestamp with time zone, boolean) SET search_path = '';
ALTER FUNCTION public.get_creator_analytics(integer) SET search_path = '';
ALTER FUNCTION public.increment_article_views(text) SET search_path = '';
