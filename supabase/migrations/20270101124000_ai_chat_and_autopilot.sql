-- AIVANTA AI Chat & Workspace Autopilot settings
-- NOTE: New migration file created for feat/ai-chat-autopilot. NOT applied automatically.
-- Review and apply to Staging first with explicit owner approval.

CREATE TABLE IF NOT EXISTS public.ai_chat_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.workspace_clients(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  mode text NOT NULL DEFAULT 'assistant' CHECK (mode IN ('assistant', 'manual')),
  content text NOT NULL DEFAULT '',
  attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
  actions jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_chat_messages_ws_client_created
  ON public.ai_chat_messages (workspace_id, client_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.ai_autopilot_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.workspace_clients(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  max_posts_per_day integer NOT NULL DEFAULT 1 CHECK (max_posts_per_day BETWEEN 1 AND 5),
  allowed_networks text[] NOT NULL DEFAULT ARRAY[]::text[],
  allowed_categories text[] NOT NULL DEFAULT ARRAY[]::text[],
  quiet_hours_start smallint NOT NULL DEFAULT 22 CHECK (quiet_hours_start BETWEEN 0 AND 23),
  quiet_hours_end smallint NOT NULL DEFAULT 8 CHECK (quiet_hours_end BETWEEN 0 AND 23),
  timezone text NOT NULL DEFAULT 'Asia/Tashkent',
  require_approval boolean NOT NULL DEFAULT true,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, client_id)
);

CREATE INDEX IF NOT EXISTS idx_ai_autopilot_settings_ws_client
  ON public.ai_autopilot_settings (workspace_id, client_id);

-- Row Level Security (fail-closed, workspace-isolated)
ALTER TABLE public.ai_chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_autopilot_settings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.ai_chat_messages FROM anon;
REVOKE ALL ON public.ai_autopilot_settings FROM anon;
GRANT SELECT, INSERT, DELETE ON public.ai_chat_messages TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.ai_autopilot_settings TO authenticated;
GRANT ALL ON public.ai_chat_messages TO service_role;
GRANT ALL ON public.ai_autopilot_settings TO service_role;

DROP POLICY IF EXISTS ai_chat_messages_select_member ON public.ai_chat_messages;
CREATE POLICY ai_chat_messages_select_member
  ON public.ai_chat_messages
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.workspace_members wm
      JOIN public.workspace_clients wc ON wc.id = ai_chat_messages.client_id
      WHERE wm.workspace_id = ai_chat_messages.workspace_id
        AND wc.workspace_id = ai_chat_messages.workspace_id
        AND wm.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS ai_chat_messages_insert_writer ON public.ai_chat_messages;
CREATE POLICY ai_chat_messages_insert_writer
  ON public.ai_chat_messages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.workspace_members wm
      JOIN public.workspace_clients wc ON wc.id = ai_chat_messages.client_id
      WHERE wm.workspace_id = ai_chat_messages.workspace_id
        AND wc.workspace_id = ai_chat_messages.workspace_id
        AND wm.user_id = auth.uid()
        AND wm.role IN ('owner', 'admin', 'editor')
    )
  );

DROP POLICY IF EXISTS ai_autopilot_settings_select_member ON public.ai_autopilot_settings;
CREATE POLICY ai_autopilot_settings_select_member
  ON public.ai_autopilot_settings
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.workspace_members wm
      JOIN public.workspace_clients wc ON wc.id = ai_autopilot_settings.client_id
      WHERE wm.workspace_id = ai_autopilot_settings.workspace_id
        AND wc.workspace_id = ai_autopilot_settings.workspace_id
        AND wm.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS ai_autopilot_settings_write_admin ON public.ai_autopilot_settings;
CREATE POLICY ai_autopilot_settings_write_admin
  ON public.ai_autopilot_settings
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.workspace_members wm
      JOIN public.workspace_clients wc ON wc.id = ai_autopilot_settings.client_id
      WHERE wm.workspace_id = ai_autopilot_settings.workspace_id
        AND wc.workspace_id = ai_autopilot_settings.workspace_id
        AND wm.user_id = auth.uid()
        AND wm.role IN ('owner', 'admin')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.workspace_members wm
      JOIN public.workspace_clients wc ON wc.id = ai_autopilot_settings.client_id
      WHERE wm.workspace_id = ai_autopilot_settings.workspace_id
        AND wc.workspace_id = ai_autopilot_settings.workspace_id
        AND wm.user_id = auth.uid()
        AND wm.role IN ('owner', 'admin')
    )
  );
