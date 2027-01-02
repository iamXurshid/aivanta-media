-- Trigger-only timestamp helpers do not need client EXECUTE privileges.
-- PostgreSQL checks EXECUTE when a trigger is created, not when it fires;
-- existing triggers continue to run for roles that can modify their tables.
-- Keep the owner and service_role grants intact.

REVOKE EXECUTE ON FUNCTION public.aivanta_social_touch_updated_at()
  FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION public.aivanta_touch_ai_agent_updated_at()
  FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION public.aivanta_wave3_set_updated_at()
  FROM PUBLIC, anon, authenticated;
