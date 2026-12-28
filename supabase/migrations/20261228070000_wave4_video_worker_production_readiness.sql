-- Wave 4.2: Production-Grade Video Worker (leases, heartbeats, audit events, atomic claim/reaper RPCs, private Storage bucket)
-- Staging-only additive, idempotent migration. NEVER apply to Production without explicit approval.

-- 1. Extend public.video_render_jobs idempotently
ALTER TABLE public.video_render_jobs
  ADD COLUMN IF NOT EXISTS worker_id text,
  ADD COLUMN IF NOT EXISTS lease_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS heartbeat_at timestamptz,
  ADD COLUMN IF NOT EXISTS stage text,
  ADD COLUMN IF NOT EXISTS started_at timestamptz,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS canceled_at timestamptz,
  ADD COLUMN IF NOT EXISTS idempotency_key text,
  ADD COLUMN IF NOT EXISTS cost_reservation_id uuid,
  ADD COLUMN IF NOT EXISTS cost_reference_key text,
  ADD COLUMN IF NOT EXISTS cost_reconciled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS error_category text,
  ADD COLUMN IF NOT EXISTS output_mime_type text,
  ADD COLUMN IF NOT EXISTS output_size_bytes bigint,
  ADD COLUMN IF NOT EXISTS render_duration_ms integer;

-- Update status CHECK constraint to support full Wave 4.2 lifecycle while keeping legacy compatibility
ALTER TABLE public.video_render_jobs
  DROP CONSTRAINT IF EXISTS video_render_jobs_status_check;

ALTER TABLE public.video_render_jobs
  ADD CONSTRAINT video_render_jobs_status_check
  CHECK (status = ANY (ARRAY[
    'queued'::text,
    'processing'::text,
    'uploading'::text,
    'completed'::text,
    'retrying'::text,
    'failed'::text,
    'canceled'::text,
    'retry_scheduled'::text,
    'cancelled'::text
  ]));

-- Non-negative output_size_bytes & render_duration_ms guards
ALTER TABLE public.video_render_jobs
  DROP CONSTRAINT IF EXISTS video_render_jobs_output_size_bytes_check;
ALTER TABLE public.video_render_jobs
  ADD CONSTRAINT video_render_jobs_output_size_bytes_check
  CHECK (output_size_bytes IS NULL OR output_size_bytes >= 0);

ALTER TABLE public.video_render_jobs
  DROP CONSTRAINT IF EXISTS video_render_jobs_render_duration_ms_check;
ALTER TABLE public.video_render_jobs
  ADD CONSTRAINT video_render_jobs_render_duration_ms_check
  CHECK (render_duration_ms IS NULL OR render_duration_ms >= 0);

-- Indexes for idempotency and fast atomic claim / stuck-job reaper queries
CREATE UNIQUE INDEX IF NOT EXISTS idx_video_render_jobs_ws_idempotency
  ON public.video_render_jobs (workspace_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_video_render_jobs_claim_reap
  ON public.video_render_jobs (status, next_retry_at, lease_expires_at);

-- 2. Create server-only public.video_worker_heartbeats
CREATE TABLE IF NOT EXISTS public.video_worker_heartbeats (
  worker_id text PRIMARY KEY,
  hostname text NOT NULL DEFAULT '',
  pid integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'running'
    CHECK (status = ANY (ARRAY['starting'::text, 'running'::text, 'draining'::text, 'stopped'::text, 'error'::text])),
  concurrency_limit integer NOT NULL DEFAULT 2
    CHECK (concurrency_limit >= 1 AND concurrency_limit <= 64),
  active_jobs integer NOT NULL DEFAULT 0 CHECK (active_jobs >= 0),
  processed_count integer NOT NULL DEFAULT 0 CHECK (processed_count >= 0),
  failed_count integer NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
  last_heartbeat_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.video_worker_heartbeats ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.video_worker_heartbeats FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.video_worker_heartbeats TO service_role;

-- 3. Create workspace-isolated public.video_render_job_events (audit trail of every transition)
CREATE TABLE IF NOT EXISTS public.video_render_job_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES public.video_render_jobs(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  from_status text,
  to_status text NOT NULL,
  stage text,
  worker_id text,
  details_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_video_render_job_events_job_created
  ON public.video_render_job_events (job_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_video_render_job_events_ws_created
  ON public.video_render_job_events (workspace_id, created_at DESC);

ALTER TABLE public.video_render_job_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.video_render_job_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.video_render_job_events TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.video_render_job_events TO service_role;

DROP POLICY IF EXISTS video_render_job_events_select_member ON public.video_render_job_events;
CREATE POLICY video_render_job_events_select_member
  ON public.video_render_job_events
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.workspace_members wm
      WHERE wm.workspace_id = video_render_job_events.workspace_id
        AND wm.user_id = (SELECT auth.uid())
    )
  );

-- 4. Atomic Postgres RPCs (service_role ONLY)

CREATE OR REPLACE FUNCTION public.aivanta_claim_video_render_job(
  p_worker_id text,
  p_lease_seconds integer DEFAULT 120
)
RETURNS SETOF public.video_render_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_lease_secs integer := GREATEST(15, LEAST(3600, COALESCE(p_lease_seconds, 120)));
  v_candidate_id uuid;
  v_prev_status text;
  v_claimed public.video_render_jobs%ROWTYPE;
BEGIN
  IF p_worker_id IS NULL OR length(trim(p_worker_id)) = 0 THEN
    RAISE EXCEPTION 'p_worker_id is required';
  END IF;

  SELECT j.id, j.status
    INTO v_candidate_id, v_prev_status
    FROM public.video_render_jobs j
   WHERE j.status IN ('queued', 'retrying', 'retry_scheduled')
     AND (j.next_retry_at IS NULL OR j.next_retry_at <= now())
   ORDER BY j.created_at ASC
   FOR UPDATE SKIP LOCKED
   LIMIT 1;

  IF v_candidate_id IS NULL THEN
    RETURN;
  END IF;

  UPDATE public.video_render_jobs
     SET status = 'processing',
         stage = 'claimed',
         worker_id = p_worker_id,
         lease_expires_at = now() + make_interval(secs => v_lease_secs),
         heartbeat_at = now(),
         started_at = COALESCE(started_at, now()),
         progress_pct = GREATEST(progress_pct, 5),
         error_message = NULL,
         updated_at = now()
   WHERE id = v_candidate_id
   RETURNING * INTO v_claimed;

  INSERT INTO public.video_render_job_events (
    job_id, workspace_id, from_status, to_status, stage, worker_id, details_json
  ) VALUES (
    v_claimed.id,
    v_claimed.workspace_id,
    v_prev_status,
    'processing',
    'claimed',
    p_worker_id,
    jsonb_build_object('lease_seconds', v_lease_secs, 'retry_count', v_claimed.retry_count)
  );

  RETURN NEXT v_claimed;
END;
$$;

REVOKE ALL ON FUNCTION public.aivanta_claim_video_render_job(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aivanta_claim_video_render_job(text, integer) TO service_role;

CREATE OR REPLACE FUNCTION public.aivanta_heartbeat_video_render_job(
  p_job_id uuid,
  p_worker_id text,
  p_lease_seconds integer DEFAULT 120,
  p_progress_pct integer DEFAULT NULL,
  p_stage text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_lease_secs integer := GREATEST(15, LEAST(3600, COALESCE(p_lease_seconds, 120)));
  v_job public.video_render_jobs%ROWTYPE;
BEGIN
  IF p_job_id IS NULL OR p_worker_id IS NULL OR length(trim(p_worker_id)) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid_arguments');
  END IF;

  SELECT * INTO v_job
    FROM public.video_render_jobs
   WHERE id = p_job_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'job_not_found');
  END IF;

  IF v_job.status IN ('canceled', 'cancelled') THEN
    RETURN jsonb_build_object('ok', false, 'canceled', true, 'status', v_job.status, 'reason', 'job_canceled');
  END IF;

  IF v_job.worker_id IS DISTINCT FROM p_worker_id OR v_job.status NOT IN ('processing', 'uploading') THEN
    RETURN jsonb_build_object('ok', false, 'canceled', false, 'status', v_job.status, 'reason', 'lease_not_owned');
  END IF;

  UPDATE public.video_render_jobs
     SET lease_expires_at = now() + make_interval(secs => v_lease_secs),
         heartbeat_at = now(),
         progress_pct = COALESCE(LEAST(100, GREATEST(0, p_progress_pct)), progress_pct),
         stage = COALESCE(p_stage, stage),
         updated_at = now()
   WHERE id = p_job_id
   RETURNING * INTO v_job;

  RETURN jsonb_build_object(
    'ok', true,
    'canceled', false,
    'status', v_job.status,
    'stage', v_job.stage,
    'progress_pct', v_job.progress_pct,
    'lease_expires_at', v_job.lease_expires_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.aivanta_heartbeat_video_render_job(uuid, text, integer, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aivanta_heartbeat_video_render_job(uuid, text, integer, integer, text) TO service_role;

CREATE OR REPLACE FUNCTION public.aivanta_reap_stuck_video_render_jobs(
  p_limit integer DEFAULT 50,
  p_base_backoff_sec integer DEFAULT 15
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit integer := GREATEST(1, LEAST(200, COALESCE(p_limit, 50)));
  v_base integer := GREATEST(5, LEAST(600, COALESCE(p_base_backoff_sec, 15)));
  v_rec public.video_render_jobs%ROWTYPE;
  v_next_retry integer;
  v_terminal boolean;
  v_new_status text;
  v_backoff_secs integer;
  v_next_retry_at timestamptz;
  v_reaped jsonb := '[]'::jsonb;
BEGIN
  FOR v_rec IN
    SELECT *
      FROM public.video_render_jobs
     WHERE status IN ('processing', 'uploading')
       AND lease_expires_at IS NOT NULL
       AND lease_expires_at < now()
     ORDER BY lease_expires_at ASC
     FOR UPDATE SKIP LOCKED
     LIMIT v_limit
  LOOP
    v_next_retry := COALESCE(v_rec.retry_count, 0) + 1;
    v_terminal := v_next_retry >= COALESCE(v_rec.max_retries, 3);
    v_new_status := CASE WHEN v_terminal THEN 'failed' ELSE 'retrying' END;
    v_backoff_secs := LEAST(3600, (v_base * power(2, LEAST(v_next_retry, 10)))::integer);
    v_next_retry_at := CASE WHEN v_terminal THEN NULL ELSE now() + make_interval(secs => v_backoff_secs) END;

    UPDATE public.video_render_jobs
       SET status = v_new_status,
           stage = CASE WHEN v_terminal THEN 'reaped_failed' ELSE 'reaped_retrying' END,
           retry_count = v_next_retry,
           next_retry_at = v_next_retry_at,
           worker_id = NULL,
           lease_expires_at = NULL,
           error_category = 'worker_lease_expired',
           error_message = 'Worker lease expired before job completed',
           updated_at = now()
     WHERE id = v_rec.id;

    INSERT INTO public.video_render_job_events (
      job_id, workspace_id, from_status, to_status, stage, worker_id, details_json
    ) VALUES (
      v_rec.id,
      v_rec.workspace_id,
      v_rec.status,
      v_new_status,
      CASE WHEN v_terminal THEN 'reaped_failed' ELSE 'reaped_retrying' END,
      v_rec.worker_id,
      jsonb_build_object(
        'reason', 'worker_lease_expired',
        'previous_worker_id', v_rec.worker_id,
        'retry_count', v_next_retry,
        'max_retries', v_rec.max_retries,
        'next_retry_at', v_next_retry_at
      )
    );

    v_reaped := v_reaped || jsonb_build_array(jsonb_build_object(
      'id', v_rec.id,
      'workspace_id', v_rec.workspace_id,
      'from_status', v_rec.status,
      'to_status', v_new_status,
      'retry_count', v_next_retry,
      'max_retries', v_rec.max_retries,
      'cost_reservation_id', v_rec.cost_reservation_id,
      'cost_reference_key', v_rec.cost_reference_key,
      'cost_reconciled', v_rec.cost_reconciled,
      'estimated_cost_usd', v_rec.estimated_cost_usd
    ));
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'reaped_count', jsonb_array_length(v_reaped),
    'jobs', v_reaped
  );
END;
$$;

REVOKE ALL ON FUNCTION public.aivanta_reap_stuck_video_render_jobs(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aivanta_reap_stuck_video_render_jobs(integer, integer) TO service_role;

-- 5. Private Supabase Storage bucket: video-renders (only when storage schema exists, e.g. Supabase Staging)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'buckets') THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
      'video-renders',
      'video-renders',
      false,
      524288000,
      ARRAY['video/mp4', 'video/webm', 'video/quicktime']
    )
    ON CONFLICT (id) DO UPDATE
      SET public = false,
          file_size_limit = 524288000,
          allowed_mime_types = ARRAY['video/mp4', 'video/webm', 'video/quicktime'];
  END IF;
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'objects') THEN
    DROP POLICY IF EXISTS video_renders_select_member ON storage.objects;
    CREATE POLICY video_renders_select_member
      ON storage.objects
      FOR SELECT
      TO authenticated
      USING (
        bucket_id = 'video-renders'
        AND EXISTS (
          SELECT 1
          FROM public.workspace_members wm
          WHERE wm.workspace_id::text = (storage.foldername(name))[1]
            AND wm.user_id = (SELECT auth.uid())
        )
      );

    DROP POLICY IF EXISTS video_renders_insert_member ON storage.objects;
    CREATE POLICY video_renders_insert_member
      ON storage.objects
      FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'video-renders'
        AND EXISTS (
          SELECT 1
          FROM public.workspace_members wm
          WHERE wm.workspace_id::text = (storage.foldername(name))[1]
            AND wm.user_id = (SELECT auth.uid())
            AND wm.role = ANY (ARRAY['owner'::text, 'admin'::text, 'editor'::text])
        )
      );

    DROP POLICY IF EXISTS video_renders_update_member ON storage.objects;
    CREATE POLICY video_renders_update_member
      ON storage.objects
      FOR UPDATE
      TO authenticated
      USING (
        bucket_id = 'video-renders'
        AND EXISTS (
          SELECT 1
          FROM public.workspace_members wm
          WHERE wm.workspace_id::text = (storage.foldername(name))[1]
            AND wm.user_id = (SELECT auth.uid())
            AND wm.role = ANY (ARRAY['owner'::text, 'admin'::text, 'editor'::text])
        )
      )
      WITH CHECK (
        bucket_id = 'video-renders'
        AND EXISTS (
          SELECT 1
          FROM public.workspace_members wm
          WHERE wm.workspace_id::text = (storage.foldername(name))[1]
            AND wm.user_id = (SELECT auth.uid())
            AND wm.role = ANY (ARRAY['owner'::text, 'admin'::text, 'editor'::text])
        )
      );

    DROP POLICY IF EXISTS video_renders_delete_member ON storage.objects;
    CREATE POLICY video_renders_delete_member
      ON storage.objects
      FOR DELETE
      TO authenticated
      USING (
        bucket_id = 'video-renders'
        AND EXISTS (
          SELECT 1
          FROM public.workspace_members wm
          WHERE wm.workspace_id::text = (storage.foldername(name))[1]
            AND wm.user_id = (SELECT auth.uid())
            AND wm.role = ANY (ARRAY['owner'::text, 'admin'::text])
        )
      );
  END IF;
END;
$$;
