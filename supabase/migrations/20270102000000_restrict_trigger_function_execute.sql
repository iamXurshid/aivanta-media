-- Trigger-only timestamp helpers do not need client EXECUTE privileges.
-- PostgreSQL checks EXECUTE when a trigger is created, not when it fires;
-- existing triggers continue to run for roles that can modify their tables.
-- Keep the owner and service_role grants intact.

-- The last two helpers exist only on databases that were set up before the migration
-- history, so a fresh database skips them.
REVOKE EXECUTE ON FUNCTION public.aivanta_social_touch_updated_at()
  FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF to_regprocedure('public.aivanta_touch_ai_agent_updated_at()') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.aivanta_touch_ai_agent_updated_at()
      FROM PUBLIC, anon, authenticated;
  END IF;
  IF to_regprocedure('public.aivanta_wave3_set_updated_at()') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.aivanta_wave3_set_updated_at()
      FROM PUBLIC, anon, authenticated;
  END IF;
END $$;
