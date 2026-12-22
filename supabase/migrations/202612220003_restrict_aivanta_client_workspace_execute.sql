-- PROPOSAL ONLY. NOT APPLIED TO PRODUCTION OR TEST.
-- Security recovery phase 1, priority 2.
-- public.aivanta_client_workspace(uuid) is SECURITY DEFINER (owner postgres) and maps
-- any client id to its workspace id without checking membership.
-- Migration 202612180002 revoked PUBLIC and granted only service_role, but default
-- privileges in schema public grant EXECUTE on new functions to anon and authenticated.
-- Production ACL on 2026-12-22: {postgres=X, anon=X, authenticated=X, service_role=X}.
--
-- Callers: only public.aivanta_is_client_member(uuid), which is SECURITY DEFINER owned
-- by postgres, so it keeps working after this revoke. RLS policies call
-- aivanta_is_client_member, never aivanta_client_workspace directly. No app code calls it.
--
-- Minimal EXECUTE policy: postgres (owner) and service_role only.
-- The function body is intentionally NOT changed: adding auth.uid() membership there
-- would make service_role calls (auth.uid() is null) return null. Membership is
-- enforced by aivanta_is_client_member -> aivanta_is_workspace_member.
-- Rollback: supabase/rollback/rollback_202612220003_restrict_aivanta_client_workspace_execute.sql

revoke execute on function public.aivanta_client_workspace(uuid) from public, anon, authenticated;
