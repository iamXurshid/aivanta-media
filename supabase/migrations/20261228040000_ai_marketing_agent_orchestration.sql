-- Wave 2: Autonomous AI Marketing Agent Orchestration Schema (Staging-validated, idempotent)
-- Adds least-privilege, workspace-isolated tables for agent runs, structured task queues, and audit logs.
-- Strictly adheres to AIVANTA ACL hardening: NO anon access, NO TRUNCATE/REFERENCES/TRIGGER/MAINTAIN for authenticated.

CREATE TABLE IF NOT EXISTS public.ai_agent_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  client_id uuid REFERENCES public.workspace_clients(id) ON DELETE SET NULL,
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  instruction text NOT NULL CHECK (char_length(trim(instruction)) > 0),
  language text NOT NULL DEFAULT 'uz',
  status text NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned', 'queued', 'running', 'awaiting_approval', 'approved', 'completed', 'partial_failure', 'failed', 'cancelled')),
  plan_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  approval_status text NOT NULL DEFAULT 'pending'
    CHECK (approval_status IN ('not_required', 'pending', 'approved', 'rejected')),
  approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  estimated_cost_usd numeric(12,6) NOT NULL DEFAULT 0 CHECK (estimated_cost_usd >= 0),
  actual_cost_usd numeric(12,6) NOT NULL DEFAULT 0 CHECK (actual_cost_usd >= 0),
  usage_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ai_agent_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.ai_agent_runs(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  step_order integer NOT NULL CHECK (step_order > 0),
  task_type text NOT NULL
    CHECK (task_type IN ('strategy_plan', 'generate_copy', 'generate_media', 'validate_media', 'request_approval', 'schedule_publish')),
  platform text NOT NULL DEFAULT 'multi',
  title text NOT NULL CHECK (char_length(trim(title)) > 0),
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  output_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  media_validation_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'awaiting_approval', 'approved', 'completed', 'retry_scheduled', 'failed', 'skipped')),
  retry_count integer NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  max_retries integer NOT NULL DEFAULT 3 CHECK (max_retries >= 0 AND max_retries <= 10),
  next_retry_at timestamptz,
  requires_approval boolean NOT NULL DEFAULT false,
  approved_at timestamptz,
  scheduled_post_id uuid REFERENCES public.marketing_posts(id) ON DELETE SET NULL,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, step_order)
);

CREATE TABLE IF NOT EXISTS public.ai_agent_audit_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  run_id uuid NOT NULL REFERENCES public.ai_agent_runs(id) ON DELETE CASCADE,
  task_id uuid REFERENCES public.ai_agent_tasks(id) ON DELETE SET NULL,
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  event_type text NOT NULL CHECK (char_length(trim(event_type)) > 0),
  details_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Performance & FK indexes (Supabase Postgres Best Practices)
CREATE INDEX IF NOT EXISTS idx_ai_agent_runs_workspace_created
  ON public.ai_agent_runs (workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_agent_runs_status
  ON public.ai_agent_runs (workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_ai_agent_tasks_run_step
  ON public.ai_agent_tasks (run_id, step_order);
CREATE INDEX IF NOT EXISTS idx_ai_agent_tasks_workspace_status
  ON public.ai_agent_tasks (workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_ai_agent_tasks_retry_queue
  ON public.ai_agent_tasks (next_retry_at)
  WHERE status = 'retry_scheduled' AND next_retry_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ai_agent_audit_logs_run_created
  ON public.ai_agent_audit_logs (run_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_agent_audit_logs_workspace_created
  ON public.ai_agent_audit_logs (workspace_id, created_at DESC);

-- Updated-at trigger helper (idempotent)
CREATE OR REPLACE FUNCTION public.aivanta_touch_ai_agent_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_ai_agent_runs_updated_at ON public.ai_agent_runs;
CREATE TRIGGER trg_ai_agent_runs_updated_at
  BEFORE UPDATE ON public.ai_agent_runs
  FOR EACH ROW EXECUTE FUNCTION public.aivanta_touch_ai_agent_updated_at();

DROP TRIGGER IF EXISTS trg_ai_agent_tasks_updated_at ON public.ai_agent_tasks;
CREATE TRIGGER trg_ai_agent_tasks_updated_at
  BEFORE UPDATE ON public.ai_agent_tasks
  FOR EACH ROW EXECUTE FUNCTION public.aivanta_touch_ai_agent_updated_at();

-- Enable Row Level Security
ALTER TABLE public.ai_agent_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_agent_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_agent_audit_logs ENABLE ROW LEVEL SECURITY;

-- Workspace-isolated RLS policies (using (SELECT auth.uid()) for initPlan caching)
DROP POLICY IF EXISTS ai_agent_runs_select_member ON public.ai_agent_runs;
CREATE POLICY ai_agent_runs_select_member ON public.ai_agent_runs
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.workspace_members wm
      WHERE wm.workspace_id = ai_agent_runs.workspace_id
        AND wm.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS ai_agent_runs_insert_member ON public.ai_agent_runs;
CREATE POLICY ai_agent_runs_insert_member ON public.ai_agent_runs
  FOR INSERT TO authenticated
  WITH CHECK (
    created_by = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.workspace_members wm
      WHERE wm.workspace_id = ai_agent_runs.workspace_id
        AND wm.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS ai_agent_runs_update_member ON public.ai_agent_runs;
CREATE POLICY ai_agent_runs_update_member ON public.ai_agent_runs
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.workspace_members wm
      WHERE wm.workspace_id = ai_agent_runs.workspace_id
        AND wm.user_id = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.workspace_members wm
      WHERE wm.workspace_id = ai_agent_runs.workspace_id
        AND wm.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS ai_agent_tasks_select_member ON public.ai_agent_tasks;
CREATE POLICY ai_agent_tasks_select_member ON public.ai_agent_tasks
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.workspace_members wm
      WHERE wm.workspace_id = ai_agent_tasks.workspace_id
        AND wm.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS ai_agent_tasks_insert_member ON public.ai_agent_tasks;
CREATE POLICY ai_agent_tasks_insert_member ON public.ai_agent_tasks
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.workspace_members wm
      WHERE wm.workspace_id = ai_agent_tasks.workspace_id
        AND wm.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS ai_agent_tasks_update_member ON public.ai_agent_tasks;
CREATE POLICY ai_agent_tasks_update_member ON public.ai_agent_tasks
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.workspace_members wm
      WHERE wm.workspace_id = ai_agent_tasks.workspace_id
        AND wm.user_id = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.workspace_members wm
      WHERE wm.workspace_id = ai_agent_tasks.workspace_id
        AND wm.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS ai_agent_audit_logs_select_member ON public.ai_agent_audit_logs;
CREATE POLICY ai_agent_audit_logs_select_member ON public.ai_agent_audit_logs
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.workspace_members wm
      WHERE wm.workspace_id = ai_agent_audit_logs.workspace_id
        AND wm.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS ai_agent_audit_logs_insert_member ON public.ai_agent_audit_logs;
CREATE POLICY ai_agent_audit_logs_insert_member ON public.ai_agent_audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.workspace_members wm
      WHERE wm.workspace_id = ai_agent_audit_logs.workspace_id
        AND wm.user_id = (SELECT auth.uid())
    )
  );

-- Least-privilege ACLs: zero anon/PUBLIC access, zero TRUNCATE/REFERENCES/TRIGGER/MAINTAIN for authenticated
REVOKE ALL ON TABLE public.ai_agent_runs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.ai_agent_tasks FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.ai_agent_audit_logs FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE ON TABLE public.ai_agent_runs TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.ai_agent_tasks TO authenticated;
GRANT SELECT, INSERT ON TABLE public.ai_agent_audit_logs TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.ai_agent_audit_logs_id_seq TO authenticated;

GRANT ALL ON TABLE public.ai_agent_runs TO service_role;
GRANT ALL ON TABLE public.ai_agent_tasks TO service_role;
GRANT ALL ON TABLE public.ai_agent_audit_logs TO service_role;
GRANT ALL ON SEQUENCE public.ai_agent_audit_logs_id_seq TO service_role;
