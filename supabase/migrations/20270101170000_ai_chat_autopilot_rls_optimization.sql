-- Optimize AI Chat and Autopilot RLS policies without changing workspace authorization.
-- Wrap auth.uid() in scalar SELECTs so Postgres evaluates it once per statement.
-- Split Autopilot write policy from FOR ALL to avoid duplicate permissive SELECT policies.

DROP POLICY IF EXISTS ai_chat_messages_select_member ON public.ai_chat_messages;
CREATE POLICY ai_chat_messages_select_member
  ON public.ai_chat_messages
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.workspace_members wm
      JOIN public.workspace_clients wc ON wc.id = ai_chat_messages.client_id
      WHERE wm.workspace_id = ai_chat_messages.workspace_id
        AND wc.workspace_id = ai_chat_messages.workspace_id
        AND wm.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS ai_chat_messages_insert_writer ON public.ai_chat_messages;
CREATE POLICY ai_chat_messages_insert_writer
  ON public.ai_chat_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.workspace_members wm
      JOIN public.workspace_clients wc ON wc.id = ai_chat_messages.client_id
      WHERE wm.workspace_id = ai_chat_messages.workspace_id
        AND wc.workspace_id = ai_chat_messages.workspace_id
        AND wm.user_id = (SELECT auth.uid())
        AND wm.role IN ('owner', 'admin', 'editor')
    )
  );

DROP POLICY IF EXISTS ai_autopilot_settings_select_member ON public.ai_autopilot_settings;
DROP POLICY IF EXISTS ai_autopilot_settings_write_admin ON public.ai_autopilot_settings;

CREATE POLICY ai_autopilot_settings_select_member
  ON public.ai_autopilot_settings
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.workspace_members wm
      JOIN public.workspace_clients wc ON wc.id = ai_autopilot_settings.client_id
      WHERE wm.workspace_id = ai_autopilot_settings.workspace_id
        AND wc.workspace_id = ai_autopilot_settings.workspace_id
        AND wm.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY ai_autopilot_settings_insert_admin
  ON public.ai_autopilot_settings
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.workspace_members wm
      JOIN public.workspace_clients wc ON wc.id = ai_autopilot_settings.client_id
      WHERE wm.workspace_id = ai_autopilot_settings.workspace_id
        AND wc.workspace_id = ai_autopilot_settings.workspace_id
        AND wm.user_id = (SELECT auth.uid())
        AND wm.role IN ('owner', 'admin')
    )
  );

CREATE POLICY ai_autopilot_settings_update_admin
  ON public.ai_autopilot_settings
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.workspace_members wm
      JOIN public.workspace_clients wc ON wc.id = ai_autopilot_settings.client_id
      WHERE wm.workspace_id = ai_autopilot_settings.workspace_id
        AND wc.workspace_id = ai_autopilot_settings.workspace_id
        AND wm.user_id = (SELECT auth.uid())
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
        AND wm.user_id = (SELECT auth.uid())
        AND wm.role IN ('owner', 'admin')
    )
  );
