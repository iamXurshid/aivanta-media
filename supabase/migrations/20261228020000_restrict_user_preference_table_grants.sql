-- Restrict client table grants on user preference tables that were omitted from
-- 202612220002_revoke_truncate_anon_authenticated.sql and
-- 20261226050807_restrict_existing_public_client_grants.sql.
-- Verified application usage:
--   - i18n.js: authenticated SELECT + UPSERT (INSERT/UPDATE) on public.aivanta_user_preferences
--   - social.js: authenticated SELECT + UPSERT (INSERT/UPDATE) on public.social_creator_preferences
-- Neither table is used by anon; neither requires DELETE, TRUNCATE, REFERENCES, TRIGGER, or MAINTAIN.
-- Idempotent: safe to re-run without altering rows or RLS policies.

REVOKE ALL ON TABLE
  public.aivanta_user_preferences,
  public.social_creator_preferences
FROM anon;

REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLE
  public.aivanta_user_preferences,
  public.social_creator_preferences
FROM authenticated;

GRANT SELECT, INSERT, UPDATE ON TABLE
  public.aivanta_user_preferences,
  public.social_creator_preferences
TO authenticated;
