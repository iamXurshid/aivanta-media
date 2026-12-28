-- Wave 3: Real Product Engine schema (Video Render Jobs, AI Community Manager, Payment Webhooks, Infrastructure Expense Ledger)
-- Least-privilege, idempotent, workspace-isolated RLS (anon = 0, TRUNCATE = 0).

CREATE OR REPLACE FUNCTION public.aivanta_wave3_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

-- 1. public.video_render_jobs
CREATE TABLE IF NOT EXISTS public.video_render_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  source_url TEXT NOT NULL,
  output_storage_path TEXT,
  preset TEXT NOT NULL DEFAULT 'reels_hd' CHECK (preset IN ('reels_hd', 'tiktok_hd', 'youtube_hd', 'square_feed', 'preview_fast')),
  aspect_ratio TEXT NOT NULL DEFAULT '9:16' CHECK (aspect_ratio IN ('9:16', '1:1', '16:9')),
  trim_start_sec NUMERIC(10,3) NOT NULL DEFAULT 0 CHECK (trim_start_sec >= 0),
  trim_end_sec NUMERIC(10,3) CHECK (trim_end_sec IS NULL OR trim_end_sec > trim_start_sec),
  subtitle_lang TEXT NOT NULL DEFAULT 'uz' CHECK (subtitle_lang IN ('uz', 'ru', 'en', 'none')),
  subtitles_srt TEXT,
  background_music_url TEXT,
  voiceover_url TEXT,
  normalize_audio BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'completed', 'retry_scheduled', 'failed', 'cancelled')),
  progress_pct INTEGER NOT NULL DEFAULT 0 CHECK (progress_pct >= 0 AND progress_pct <= 100),
  retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  max_retries INTEGER NOT NULL DEFAULT 3 CHECK (max_retries >= 0 AND max_retries <= 10),
  next_retry_at TIMESTAMPTZ,
  scene_timestamps_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  output_metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  estimated_cost_usd NUMERIC(10,4) NOT NULL DEFAULT 0 CHECK (estimated_cost_usd >= 0),
  actual_cost_usd NUMERIC(10,4) NOT NULL DEFAULT 0 CHECK (actual_cost_usd >= 0),
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_video_render_jobs_workspace_status
  ON public.video_render_jobs (workspace_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_video_render_jobs_queue_poll
  ON public.video_render_jobs (status, next_retry_at, created_at)
  WHERE status IN ('queued', 'retry_scheduled');

DROP TRIGGER IF EXISTS trg_video_render_jobs_updated_at ON public.video_render_jobs;
CREATE TRIGGER trg_video_render_jobs_updated_at
  BEFORE UPDATE ON public.video_render_jobs
  FOR EACH ROW EXECUTE FUNCTION public.aivanta_wave3_set_updated_at();

-- 2. public.community_inbox_items
CREATE TABLE IF NOT EXISTS public.community_inbox_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  social_account_id UUID,
  platform TEXT NOT NULL CHECK (platform IN ('instagram', 'facebook', 'threads', 'tiktok', 'youtube', 'telegram', 'x', 'linkedin', 'pinterest')),
  external_comment_id TEXT,
  author_handle TEXT NOT NULL,
  message_text TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'uz' CHECK (language IN ('uz', 'ru', 'en', 'kk', 'ky', 'tg', 'other')),
  sentiment TEXT NOT NULL DEFAULT 'neutral' CHECK (sentiment IN ('positive', 'neutral', 'negative', 'urgent')),
  spam_score NUMERIC(5,4) NOT NULL DEFAULT 0 CHECK (spam_score >= 0 AND spam_score <= 1),
  is_spam BOOLEAN NOT NULL DEFAULT FALSE,
  escalated BOOLEAN NOT NULL DEFAULT FALSE,
  escalation_reason TEXT,
  ai_draft_reply TEXT,
  approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'rejected', 'auto_sent', 'sent', 'spam_blocked')),
  auto_reply_allowed BOOLEAN NOT NULL DEFAULT FALSE,
  replied_at TIMESTAMPTZ,
  reply_text TEXT,
  history_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_community_inbox_workspace_status
  ON public.community_inbox_items (workspace_id, approval_status, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_community_inbox_external_unique
  ON public.community_inbox_items (workspace_id, platform, external_comment_id)
  WHERE external_comment_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_community_inbox_items_updated_at ON public.community_inbox_items;
CREATE TRIGGER trg_community_inbox_items_updated_at
  BEFORE UPDATE ON public.community_inbox_items
  FOR EACH ROW EXECUTE FUNCTION public.aivanta_wave3_set_updated_at();

-- 3. public.payment_webhook_events (server-only, no anon/authenticated grants)
CREATE TABLE IF NOT EXISTS public.payment_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL CHECK (provider IN ('click', 'payme', 'uzum', 'kaspi', 'stripe')),
  idempotency_key TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  workspace_id UUID REFERENCES public.workspaces(id) ON DELETE SET NULL,
  amount_minor BIGINT NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'UZS',
  signature_valid BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'processed', 'duplicate', 'rejected', 'refunded', 'failed')),
  payload_hash TEXT NOT NULL,
  processed_at TIMESTAMPTZ,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payment_webhook_events_provider_created
  ON public.payment_webhook_events (provider, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_payment_webhook_events_workspace
  ON public.payment_webhook_events (workspace_id, created_at DESC)
  WHERE workspace_id IS NOT NULL;

-- 4. public.infrastructure_expense_ledger (server-only / superadmin via service_role)
CREATE TABLE IF NOT EXISTS public.infrastructure_expense_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  month_key TEXT NOT NULL CHECK (month_key ~ '^[0-9]{4}-[0-9]{2}$'),
  provider TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('hosting', 'database', 'storage', 'cdn', 'video_render', 'monitoring', 'email', 'other')),
  amount_usd NUMERIC(12,4) NOT NULL CHECK (amount_usd >= 0),
  notes TEXT,
  recorded_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_infra_expense_ledger_month
  ON public.infrastructure_expense_ledger (month_key DESC, provider);

-- Enable Row Level Security on all 4 new tables
ALTER TABLE public.video_render_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_inbox_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.infrastructure_expense_ledger ENABLE ROW LEVEL SECURITY;

-- Workspace-isolated RLS policies for video_render_jobs
DROP POLICY IF EXISTS video_render_jobs_select_member ON public.video_render_jobs;
CREATE POLICY video_render_jobs_select_member ON public.video_render_jobs
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.workspace_members wm
      WHERE wm.workspace_id = video_render_jobs.workspace_id
        AND wm.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS video_render_jobs_insert_member ON public.video_render_jobs;
CREATE POLICY video_render_jobs_insert_member ON public.video_render_jobs
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.workspace_members wm
      WHERE wm.workspace_id = video_render_jobs.workspace_id
        AND wm.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS video_render_jobs_update_member ON public.video_render_jobs;
CREATE POLICY video_render_jobs_update_member ON public.video_render_jobs
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.workspace_members wm
      WHERE wm.workspace_id = video_render_jobs.workspace_id
        AND wm.user_id = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.workspace_members wm
      WHERE wm.workspace_id = video_render_jobs.workspace_id
        AND wm.user_id = (SELECT auth.uid())
    )
  );

-- Workspace-isolated RLS policies for community_inbox_items
DROP POLICY IF EXISTS community_inbox_items_select_member ON public.community_inbox_items;
CREATE POLICY community_inbox_items_select_member ON public.community_inbox_items
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.workspace_members wm
      WHERE wm.workspace_id = community_inbox_items.workspace_id
        AND wm.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS community_inbox_items_insert_member ON public.community_inbox_items;
CREATE POLICY community_inbox_items_insert_member ON public.community_inbox_items
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.workspace_members wm
      WHERE wm.workspace_id = community_inbox_items.workspace_id
        AND wm.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS community_inbox_items_update_member ON public.community_inbox_items;
CREATE POLICY community_inbox_items_update_member ON public.community_inbox_items
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.workspace_members wm
      WHERE wm.workspace_id = community_inbox_items.workspace_id
        AND wm.user_id = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.workspace_members wm
      WHERE wm.workspace_id = community_inbox_items.workspace_id
        AND wm.user_id = (SELECT auth.uid())
    )
  );

-- Note: payment_webhook_events and infrastructure_expense_ledger intentionally have NO anon/authenticated policies (default deny; service_role only).

-- Least-privilege ACLs: zero anon/PUBLIC access, zero TRUNCATE for authenticated
REVOKE ALL ON TABLE public.video_render_jobs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.community_inbox_items FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.payment_webhook_events FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.infrastructure_expense_ledger FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE ON TABLE public.video_render_jobs TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.community_inbox_items TO authenticated;

GRANT ALL ON TABLE public.video_render_jobs TO service_role;
GRANT ALL ON TABLE public.community_inbox_items TO service_role;
GRANT ALL ON TABLE public.payment_webhook_events TO service_role;
GRANT ALL ON TABLE public.infrastructure_expense_ledger TO service_role;
