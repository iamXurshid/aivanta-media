-- AIVANTA Super Admin ACL hardening follow-up.
-- Removes project/default-role privilege drift observed in the 2027-01-01
-- read-only staging audit. This migration is repository-only until separately approved.

-- user_presence needs SELECT + INSERT/UPDATE for heartbeat upserts only.
REVOKE ALL ON TABLE public.user_presence FROM service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.user_presence TO service_role;

-- Auth attempt rows are read for rate limiting and inserted after attempts.
REVOKE ALL ON TABLE public.super_admin_auth_attempts FROM service_role;
GRANT SELECT, INSERT ON TABLE public.super_admin_auth_attempts TO service_role;

-- Operational expenses are read for reporting and inserted as verified costs.
-- No UPDATE/DELETE/TRUNCATE is required by the current API.
REVOKE ALL ON TABLE public.platform_operational_expenses FROM service_role;
GRANT SELECT, INSERT ON TABLE public.platform_operational_expenses TO service_role;

-- super_admin_audit_logs is already restricted to SELECT/INSERT by the
-- original migration; keep its append-only grant unchanged.
