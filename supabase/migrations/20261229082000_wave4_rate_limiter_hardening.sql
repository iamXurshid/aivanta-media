-- Wave 4.6: Hardened distributed rate limiter (forward-only, NOT applied in Wave 4.6)
-- Addresses all 10 Wave 4.5/4.6 security & concurrency review findings:
--   1. Server-authoritative clock_timestamp() (ignores any client-supplied p_now_ms)
--   2. Backwards window reset prevention (existing.window_start_ms < v_bucket_start)
--   3. Strict input validation (p_window_ms > 0, p_limit > 0, non-empty p_key 1..512 bytes)
--   4. Expiry cleanup index on reset_at_ms (rate_limit_buckets_reset_at_idx)
--   5. Bounded SKIP LOCKED cleanup RPC (aivanta_prune_expired_rate_limits)
--   6. Explicit REVOKE ALL FROM PUBLIC, anon, authenticated on table and RPCs
--   7. service_role-only EXECUTE grants
--   8. SECURITY DEFINER with fixed search_path = pg_catalog, public
--   9. Bounded cleanup batch (1..10000) preventing full-table locks
--  10. Atomic ON CONFLICT upsert with integer overflow protection

CREATE TABLE IF NOT EXISTS public.rate_limit_buckets (
  bucket_key TEXT PRIMARY KEY,
  window_start_ms BIGINT NOT NULL,
  reset_at_ms BIGINT NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  CONSTRAINT rate_limit_buckets_key_len_chk CHECK (
    pg_catalog.btrim(bucket_key) <> ''
    AND pg_catalog.octet_length(bucket_key) BETWEEN 1 AND 512
  ),
  CONSTRAINT rate_limit_buckets_window_nonneg_chk CHECK (window_start_ms >= 0),
  CONSTRAINT rate_limit_buckets_reset_after_start_chk CHECK (reset_at_ms > window_start_ms),
  CONSTRAINT rate_limit_buckets_count_pos_chk CHECK (request_count >= 1)
);

CREATE INDEX IF NOT EXISTS rate_limit_buckets_reset_at_idx
  ON public.rate_limit_buckets (reset_at_ms);

ALTER TABLE public.rate_limit_buckets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rate_limit_buckets FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.rate_limit_buckets FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.rate_limit_buckets TO service_role;

CREATE OR REPLACE FUNCTION public.aivanta_consume_rate_limit(
  p_key TEXT,
  p_limit INTEGER,
  p_window_ms BIGINT,
  p_now_ms BIGINT DEFAULT NULL
)
RETURNS TABLE (
  allowed BOOLEAN,
  current_count INTEGER,
  limit_val INTEGER,
  remaining INTEGER,
  reset_at_ms BIGINT,
  retry_after_sec INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  -- Server-authoritative wall clock; p_now_ms is intentionally ignored to prevent client clock spoofing.
  v_now_ms BIGINT := pg_catalog.floor(pg_catalog.date_part('epoch', pg_catalog.clock_timestamp()) * 1000)::BIGINT;
  v_bucket_start BIGINT;
  v_reset_at BIGINT;
  v_count INTEGER;
  v_effective_reset_at BIGINT;
BEGIN
  IF p_key IS NULL OR pg_catalog.btrim(p_key) = '' OR pg_catalog.octet_length(p_key) < 1 OR pg_catalog.octet_length(p_key) > 512 THEN
    RAISE EXCEPTION 'invalid_rate_limit_key: p_key must be non-empty and between 1 and 512 bytes'
      USING ERRCODE = '22023';
  END IF;

  IF p_limit IS NULL OR p_limit <= 0 OR p_limit > 1000000 THEN
    RAISE EXCEPTION 'invalid_rate_limit: p_limit must be between 1 and 1000000'
      USING ERRCODE = '22023';
  END IF;

  IF p_window_ms IS NULL OR p_window_ms <= 0 OR p_window_ms > 86400000 THEN
    RAISE EXCEPTION 'invalid_rate_limit_window: p_window_ms must be between 1 and 86400000 ms'
      USING ERRCODE = '22023';
  END IF;

  v_bucket_start := (v_now_ms / p_window_ms) * p_window_ms;
  v_reset_at := v_bucket_start + p_window_ms;

  INSERT INTO public.rate_limit_buckets (
    bucket_key,
    window_start_ms,
    reset_at_ms,
    request_count,
    updated_at
  )
  VALUES (
    p_key,
    v_bucket_start,
    v_reset_at,
    1,
    pg_catalog.clock_timestamp()
  )
  ON CONFLICT (bucket_key) DO UPDATE
  SET
    window_start_ms = CASE
      WHEN public.rate_limit_buckets.window_start_ms < v_bucket_start THEN v_bucket_start
      ELSE public.rate_limit_buckets.window_start_ms
    END,
    reset_at_ms = CASE
      WHEN public.rate_limit_buckets.window_start_ms < v_bucket_start THEN v_reset_at
      ELSE public.rate_limit_buckets.reset_at_ms
    END,
    request_count = CASE
      WHEN public.rate_limit_buckets.window_start_ms < v_bucket_start THEN 1
      ELSE LEAST(public.rate_limit_buckets.request_count + 1, 2147483647)
    END,
    updated_at = pg_catalog.clock_timestamp()
  RETURNING
    public.rate_limit_buckets.request_count,
    public.rate_limit_buckets.reset_at_ms
  INTO v_count, v_effective_reset_at;

  IF v_count > p_limit THEN
    RETURN QUERY SELECT
      FALSE,
      v_count,
      p_limit,
      0,
      v_effective_reset_at,
      GREATEST(1, pg_catalog.ceil((v_effective_reset_at - v_now_ms)::NUMERIC / 1000.0)::INTEGER);
  ELSE
    RETURN QUERY SELECT
      TRUE,
      v_count,
      p_limit,
      GREATEST(0, p_limit - v_count),
      v_effective_reset_at,
      0;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.aivanta_prune_expired_rate_limits(
  p_batch_limit INTEGER DEFAULT 1000
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_now_ms BIGINT := pg_catalog.floor(pg_catalog.date_part('epoch', pg_catalog.clock_timestamp()) * 1000)::BIGINT;
  v_deleted INTEGER := 0;
BEGIN
  IF p_batch_limit IS NULL OR p_batch_limit < 1 OR p_batch_limit > 10000 THEN
    RAISE EXCEPTION 'invalid_prune_batch_limit: p_batch_limit must be between 1 and 10000'
      USING ERRCODE = '22023';
  END IF;

  WITH victims AS (
    SELECT ctid
    FROM public.rate_limit_buckets
    WHERE reset_at_ms <= v_now_ms
    ORDER BY reset_at_ms ASC
    LIMIT p_batch_limit
    FOR UPDATE SKIP LOCKED
  ),
  deleted AS (
    DELETE FROM public.rate_limit_buckets b
    USING victims v
    WHERE b.ctid = v.ctid
    RETURNING 1
  )
  SELECT pg_catalog.count(*)::INTEGER INTO v_deleted FROM deleted;

  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.aivanta_consume_rate_limit(TEXT, INTEGER, BIGINT, BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aivanta_consume_rate_limit(TEXT, INTEGER, BIGINT, BIGINT) TO service_role;

REVOKE ALL ON FUNCTION public.aivanta_prune_expired_rate_limits(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aivanta_prune_expired_rate_limits(INTEGER) TO service_role;
