-- Rollback for Wave 4.2: 20261228070000_wave4_video_worker_production_readiness.sql
-- Safe idempotent rollback for Staging / local PG17 verification.

DROP FUNCTION IF EXISTS public.aivanta_reap_stuck_video_render_jobs(integer, integer);
DROP FUNCTION IF EXISTS public.aivanta_heartbeat_video_render_job(uuid, text, integer, integer, text);
DROP FUNCTION IF EXISTS public.aivanta_claim_video_render_job(text, integer);

DROP TABLE IF EXISTS public.video_render_job_events;
DROP TABLE IF EXISTS public.video_worker_heartbeats;

DROP INDEX IF EXISTS public.idx_video_render_jobs_claim_reap;
DROP INDEX IF EXISTS public.idx_video_render_jobs_ws_idempotency;

ALTER TABLE public.video_render_jobs
  DROP CONSTRAINT IF EXISTS video_render_jobs_render_duration_ms_check,
  DROP CONSTRAINT IF EXISTS video_render_jobs_output_size_bytes_check;

ALTER TABLE public.video_render_jobs
  DROP COLUMN IF EXISTS render_duration_ms,
  DROP COLUMN IF EXISTS output_size_bytes,
  DROP COLUMN IF EXISTS output_mime_type,
  DROP COLUMN IF EXISTS error_category,
  DROP COLUMN IF EXISTS cost_reconciled,
  DROP COLUMN IF EXISTS cost_reference_key,
  DROP COLUMN IF EXISTS cost_reservation_id,
  DROP COLUMN IF EXISTS idempotency_key,
  DROP COLUMN IF EXISTS canceled_at,
  DROP COLUMN IF EXISTS completed_at,
  DROP COLUMN IF EXISTS started_at,
  DROP COLUMN IF EXISTS stage,
  DROP COLUMN IF EXISTS heartbeat_at,
  DROP COLUMN IF EXISTS lease_expires_at,
  DROP COLUMN IF EXISTS worker_id;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'objects') THEN
    DROP POLICY IF EXISTS video_renders_delete_member ON storage.objects;
    DROP POLICY IF EXISTS video_renders_update_member ON storage.objects;
    DROP POLICY IF EXISTS video_renders_insert_member ON storage.objects;
    DROP POLICY IF EXISTS video_renders_select_member ON storage.objects;
  END IF;
END;
$$;
