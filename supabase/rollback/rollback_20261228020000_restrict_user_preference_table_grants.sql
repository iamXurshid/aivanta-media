-- Rollback for 20261228020000_restrict_user_preference_table_grants.sql.
-- Restores the prior Supabase default table grants on preference tables if needed.

GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE
  public.aivanta_user_preferences,
  public.social_creator_preferences
TO anon, authenticated;
