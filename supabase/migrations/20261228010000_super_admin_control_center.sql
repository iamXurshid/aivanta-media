-- AIVANTA Super Admin Control Center — Minimum Safe Schema Additions
-- Repository migration ONLY. Do NOT apply to production/staging without explicit owner approval.
-- Strict least-privilege design:
--   * super_admin_audit_logs, super_admin_auth_attempts, platform_operational_expenses:
--       RLS enabled + ALL privileges revoked from PUBLIC, anon, authenticated (service_role only).
--   * user_presence:
--       RLS enabled; authenticated users may only read/upsert their own heartbeat row via (select auth.uid()).

-- 1. User presence heartbeat (distinguishes currently online <= 5m vs recently active <= 30m)
CREATE TABLE IF NOT EXISTS public.user_presence (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id uuid REFERENCES public.workspaces(id) ON DELETE SET NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  last_path text,
  client_kind text NOT NULL DEFAULT 'web' CHECK (client_kind IN ('web', 'mobile', 'api')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_presence_last_seen_at
  ON public.user_presence (last_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_user_presence_workspace_last_seen
  ON public.user_presence (workspace_id, last_seen_at DESC)
  WHERE workspace_id IS NOT NULL;

ALTER TABLE public.user_presence ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.user_presence FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.user_presence TO authenticated;

DROP POLICY IF EXISTS user_presence_select_own ON public.user_presence;
CREATE POLICY user_presence_select_own
  ON public.user_presence
  FOR SELECT
  TO authenticated
  USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS user_presence_insert_own ON public.user_presence;
CREATE POLICY user_presence_insert_own
  ON public.user_presence
  FOR INSERT
  TO authenticated
  WITH CHECK (
  (select auth.uid()) = user_id
  AND (workspace_id IS NULL OR EXISTS (
    SELECT 1 FROM public.workspace_members wm
    WHERE wm.workspace_id = user_presence.workspace_id
      AND wm.user_id = (select auth.uid())
  ))
  );

DROP POLICY IF EXISTS user_presence_update_own ON public.user_presence;
CREATE POLICY user_presence_update_own
  ON public.user_presence
  FOR UPDATE
  TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK (
  (select auth.uid()) = user_id
  AND (workspace_id IS NULL OR EXISTS (
    SELECT 1 FROM public.workspace_members wm
    WHERE wm.workspace_id = user_presence.workspace_id
      AND wm.user_id = (select auth.uid())
  ))
  );

-- 2. Super Admin immutable audit log (service_role only; zero client/workspace access)
CREATE TABLE IF NOT EXISTS public.super_admin_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_email text NOT NULL,
  action text NOT NULL CHECK (char_length(action) BETWEEN 2 AND 120),
  target_type text NOT NULL CHECK (char_length(target_type) BETWEEN 2 AND 80),
  target_id text,
  outcome text NOT NULL DEFAULT 'success' CHECK (outcome IN ('success', 'denied', 'error')),
  ip_hash text,
  user_agent text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_super_admin_audit_logs_created_at
  ON public.super_admin_audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_super_admin_audit_logs_action_created
  ON public.super_admin_audit_logs (action, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_super_admin_audit_logs_outcome_created
  ON public.super_admin_audit_logs (outcome, created_at DESC);

ALTER TABLE public.super_admin_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.super_admin_audit_logs FROM PUBLIC, anon, authenticated;

-- 3. Super Admin authentication attempt log for server-side brute-force protection (service_role only)
CREATE TABLE IF NOT EXISTS public.super_admin_auth_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identifier_hash text NOT NULL CHECK (char_length(identifier_hash) BETWEEN 16 AND 128),
  ip_hash text NOT NULL CHECK (char_length(ip_hash) BETWEEN 16 AND 128),
  succeeded boolean NOT NULL DEFAULT false,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_super_admin_auth_attempts_identifier_created
  ON public.super_admin_auth_attempts (identifier_hash, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_super_admin_auth_attempts_ip_created
  ON public.super_admin_auth_attempts (ip_hash, created_at DESC);

ALTER TABLE public.super_admin_auth_attempts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.super_admin_auth_attempts FROM PUBLIC, anon, authenticated;

-- 4. Platform operational expenses ledger (verified actual costs only; service_role only)
CREATE TABLE IF NOT EXISTS public.platform_operational_expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category text NOT NULL CHECK (category IN (
    'ai_provider', 'video_rendering', 'storage', 'infrastructure', 'payment_fees', 'other'
  )),
  provider text NOT NULL CHECK (char_length(provider) BETWEEN 1 AND 120),
  description text NOT NULL DEFAULT '',
  amount_usd numeric(14, 6) NOT NULL CHECK (amount_usd >= 0),
  currency char(3) NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  is_direct_cogs boolean NOT NULL DEFAULT true,
  occurred_on date NOT NULL,
  reference_id text,
  recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_platform_operational_expenses_occurred_on
  ON public.platform_operational_expenses (occurred_on DESC);

CREATE INDEX IF NOT EXISTS idx_platform_operational_expenses_category_date
  ON public.platform_operational_expenses (category, occurred_on DESC);

ALTER TABLE public.platform_operational_expenses ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.platform_operational_expenses FROM PUBLIC, anon, authenticated;

-- Explicit backend privileges: do not depend on project default privileges.
GRANT SELECT, INSERT, UPDATE ON TABLE public.user_presence TO service_role;
GRANT SELECT, INSERT ON TABLE public.super_admin_audit_logs TO service_role;
GRANT SELECT, INSERT ON TABLE public.super_admin_auth_attempts TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.platform_operational_expenses TO service_role;

-- Audit history is append-only for the application role.
REVOKE ALL ON TABLE public.super_admin_audit_logs FROM service_role;
GRANT SELECT, INSERT ON TABLE public.super_admin_audit_logs TO service_role;
