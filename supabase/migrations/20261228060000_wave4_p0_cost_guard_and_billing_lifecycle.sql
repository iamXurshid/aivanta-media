-- Wave 4.1 P0: Fail-Closed AI Cost Guard & Atomic Billing Webhook Subscription Lifecycle
-- Strictly additive & idempotent (safe for 2x apply). Staging-verified; DO NOT apply to Production without explicit approval.

-- 1. Extend workspace_subscriptions for webhook lifecycle & out-of-order protection
ALTER TABLE public.workspace_subscriptions
  ADD COLUMN IF NOT EXISTS last_webhook_event_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_webhook_idempotency_key text,
  ADD COLUMN IF NOT EXISTS refunded_at timestamptz,
  ADD COLUMN IF NOT EXISTS total_refunded_minor bigint NOT NULL DEFAULT 0;

ALTER TABLE public.workspace_subscriptions
  DROP CONSTRAINT IF EXISTS workspace_subscriptions_status_check;

ALTER TABLE public.workspace_subscriptions
  ADD CONSTRAINT workspace_subscriptions_status_check
  CHECK (status IN (
    'inactive', 'pending', 'trialing', 'active',
    'past_due', 'cancelled', 'canceled', 'refunded', 'grandfathered'
  ));

-- 2. Extend payment_webhook_events for USD normalization, partial refunds & audit trail
ALTER TABLE public.payment_webhook_events
  ADD COLUMN IF NOT EXISTS event_timestamp timestamptz,
  ADD COLUMN IF NOT EXISTS amount_usd numeric(14,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS refunded_amount_minor bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_partial_refund boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS plan_id text,
  ADD COLUMN IF NOT EXISTS subscription_prev_status text,
  ADD COLUMN IF NOT EXISTS subscription_next_status text;

ALTER TABLE public.payment_webhook_events
  DROP CONSTRAINT IF EXISTS payment_webhook_events_status_check;

ALTER TABLE public.payment_webhook_events
  ADD CONSTRAINT payment_webhook_events_status_check
  CHECK (status IN (
    'received', 'processed', 'duplicate', 'rejected',
    'refunded', 'partial_refund', 'out_of_order', 'failed'
  ));

CREATE INDEX IF NOT EXISTS idx_payment_webhook_events_ws_status
  ON public.payment_webhook_events (workspace_id, status, created_at DESC);

-- 3. Extend aivanta_release_usage to support monthly_ai_requests cleanly on provider failure
CREATE OR REPLACE FUNCTION public.aivanta_release_usage(
  p_workspace_id uuid,
  p_metric text,
  p_reference_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  released_units integer;
BEGIN
  IF p_workspace_id IS NULL
     OR p_metric NOT IN ('monthly_videos', 'monthly_images', 'monthly_stories', 'monthly_ai_requests', 'brands')
     OR p_reference_key IS NULL
     OR length(trim(p_reference_key)) < 8 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid_request');
  END IF;

  PERFORM 1 FROM public.workspace_subscriptions
   WHERE workspace_id = p_workspace_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'subscription_not_found');
  END IF;

  DELETE FROM public.workspace_usage_events
   WHERE workspace_id = p_workspace_id
     AND metric = p_metric
     AND reference_key = p_reference_key
  RETURNING units INTO released_units;

  IF released_units IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'released', false, 'reason', 'reservation_not_found');
  END IF;

  RETURN jsonb_build_object('ok', true, 'released', true, 'units', released_units);
END;
$function$;

REVOKE ALL ON FUNCTION public.aivanta_release_usage(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aivanta_release_usage(uuid, text, text) TO service_role;

-- 4. Atomic billing webhook -> workspace_subscriptions lifecycle RPC
CREATE OR REPLACE FUNCTION public.aivanta_apply_billing_webhook(
  p_provider text,
  p_idempotency_key text,
  p_event_type text,
  p_workspace_id uuid,
  p_plan_id text,
  p_amount_minor bigint,
  p_amount_usd numeric,
  p_currency text,
  p_payload_hash text,
  p_event_timestamp timestamptz,
  p_target_status text,
  p_is_partial_refund boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_event_id uuid;
  v_sub public.workspace_subscriptions%ROWTYPE;
  v_prev_status text;
  v_next_status text;
  v_plan text;
  v_ev_status text;
  v_ts timestamptz := COALESCE(p_event_timestamp, now());
  v_safe_amount_minor bigint := GREATEST(0, COALESCE(p_amount_minor, 0));
  v_safe_amount_usd numeric(14,4) := GREATEST(0, COALESCE(p_amount_usd, 0));
BEGIN
  IF p_provider IS NULL OR p_idempotency_key IS NULL OR length(trim(p_idempotency_key)) < 4 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid_webhook_parameters');
  END IF;

  -- Step A: Idempotent event insert (UNIQUE on idempotency_key)
  INSERT INTO public.payment_webhook_events (
    provider, idempotency_key, event_type, workspace_id,
    amount_minor, amount_usd, currency, signature_valid,
    status, payload_hash, event_timestamp, plan_id,
    is_partial_refund, refunded_amount_minor, processed_at
  ) VALUES (
    lower(p_provider), p_idempotency_key, COALESCE(p_event_type, 'unknown'), p_workspace_id,
    v_safe_amount_minor, v_safe_amount_usd, upper(COALESCE(p_currency, 'USD')), true,
    'received', COALESCE(p_payload_hash, ''), v_ts, NULLIF(lower(COALESCE(p_plan_id, '')), ''),
    COALESCE(p_is_partial_refund, false),
    CASE WHEN p_target_status = 'refunded' OR COALESCE(p_is_partial_refund, false) THEN v_safe_amount_minor ELSE 0 END,
    now()
  )
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id INTO v_event_id;

  IF v_event_id IS NULL THEN
    RETURN jsonb_build_object(
      'ok', true,
      'duplicate', true,
      'applied', false,
      'out_of_order', false,
      'idempotency_key', p_idempotency_key
    );
  END IF;

  -- Step B: If no workspace_id, record event only
  IF p_workspace_id IS NULL THEN
    v_ev_status := CASE
      WHEN COALESCE(p_is_partial_refund, false) THEN 'partial_refund'
      WHEN p_target_status = 'refunded' THEN 'refunded'
      ELSE 'processed'
    END;
    UPDATE public.payment_webhook_events
       SET status = v_ev_status, processed_at = now()
     WHERE id = v_event_id;
    RETURN jsonb_build_object(
      'ok', true,
      'duplicate', false,
      'applied', false,
      'out_of_order', false,
      'event_id', v_event_id,
      'reason', 'no_workspace_id'
    );
  END IF;

  -- Step C: Lock workspace_subscriptions FOR UPDATE (create pending row if missing)
  SELECT * INTO v_sub
    FROM public.workspace_subscriptions
   WHERE workspace_id = p_workspace_id
   FOR UPDATE;

  IF NOT FOUND THEN
    v_plan := CASE
      WHEN lower(COALESCE(p_plan_id, '')) IN ('free', 'starter', 'growth', 'business', 'internal')
        THEN lower(p_plan_id)
      ELSE 'starter'
    END;
    INSERT INTO public.workspace_subscriptions (
      workspace_id, plan_id, status, provider,
      current_period_start, current_period_end, updated_at
    ) VALUES (
      p_workspace_id, v_plan, 'pending', lower(p_provider),
      now(), now() + interval '30 days', now()
    )
    RETURNING * INTO v_sub;
  END IF;

  v_prev_status := v_sub.status;

  -- Step D: Out-of-order protection (never let older event overwrite newer state)
  IF v_sub.last_webhook_event_at IS NOT NULL AND v_ts < v_sub.last_webhook_event_at THEN
    UPDATE public.payment_webhook_events
       SET status = 'out_of_order',
           subscription_prev_status = v_prev_status,
           subscription_next_status = v_prev_status,
           processed_at = now()
     WHERE id = v_event_id;

    RETURN jsonb_build_object(
      'ok', true,
      'duplicate', false,
      'applied', false,
      'out_of_order', true,
      'event_id', v_event_id,
      'prev_status', v_prev_status,
      'next_status', v_prev_status,
      'last_webhook_event_at', v_sub.last_webhook_event_at
    );
  END IF;

  -- Step E: Apply explicit lifecycle transition
  v_plan := CASE
    WHEN lower(COALESCE(p_plan_id, '')) IN ('free', 'starter', 'growth', 'business', 'internal')
      THEN lower(p_plan_id)
    ELSE v_sub.plan_id
  END;

  IF COALESCE(p_is_partial_refund, false) THEN
    v_next_status := v_prev_status;
    v_ev_status := 'partial_refund';
    UPDATE public.workspace_subscriptions
       SET total_refunded_minor = COALESCE(total_refunded_minor, 0) + v_safe_amount_minor,
           last_webhook_event_at = v_ts,
           last_webhook_idempotency_key = p_idempotency_key,
           updated_at = now()
     WHERE workspace_id = p_workspace_id;
  ELSIF p_target_status = 'active' THEN
    v_next_status := 'active';
    v_ev_status := 'processed';
    UPDATE public.workspace_subscriptions
       SET status = 'active',
           plan_id = v_plan,
           provider = lower(p_provider),
           activated_at = COALESCE(activated_at, now()),
           current_period_start = now(),
           current_period_end = now() + interval '30 days',
           cancel_at_period_end = false,
           past_due_since = NULL,
           grace_period_end = NULL,
           last_webhook_event_at = v_ts,
           last_webhook_idempotency_key = p_idempotency_key,
           updated_at = now()
     WHERE workspace_id = p_workspace_id;
  ELSIF p_target_status = 'past_due' THEN
    v_next_status := 'past_due';
    v_ev_status := 'processed';
    UPDATE public.workspace_subscriptions
       SET status = 'past_due',
           past_due_since = COALESCE(past_due_since, now()),
           grace_period_end = COALESCE(grace_period_end, now() + interval '7 days'),
           last_webhook_event_at = v_ts,
           last_webhook_idempotency_key = p_idempotency_key,
           updated_at = now()
     WHERE workspace_id = p_workspace_id;
  ELSIF p_target_status IN ('canceled', 'cancelled') THEN
    v_next_status := 'canceled';
    v_ev_status := 'processed';
    UPDATE public.workspace_subscriptions
       SET status = 'canceled',
           cancel_at_period_end = true,
           cancellation_requested_at = COALESCE(cancellation_requested_at, now()),
           last_webhook_event_at = v_ts,
           last_webhook_idempotency_key = p_idempotency_key,
           updated_at = now()
     WHERE workspace_id = p_workspace_id;
  ELSIF p_target_status = 'refunded' THEN
    v_next_status := 'refunded';
    v_ev_status := 'refunded';
    UPDATE public.workspace_subscriptions
       SET status = 'refunded',
           refunded_at = now(),
           total_refunded_minor = COALESCE(total_refunded_minor, 0) + v_safe_amount_minor,
           last_webhook_event_at = v_ts,
           last_webhook_idempotency_key = p_idempotency_key,
           updated_at = now()
     WHERE workspace_id = p_workspace_id;
  ELSIF p_target_status = 'pending' THEN
    v_next_status := 'pending';
    v_ev_status := 'received';
    UPDATE public.workspace_subscriptions
       SET status = CASE WHEN status IN ('inactive', 'pending') THEN 'pending' ELSE status END,
           last_webhook_event_at = v_ts,
           last_webhook_idempotency_key = p_idempotency_key,
           updated_at = now()
     WHERE workspace_id = p_workspace_id;
  ELSE
    v_next_status := v_prev_status;
    v_ev_status := 'processed';
    UPDATE public.workspace_subscriptions
       SET last_webhook_event_at = v_ts,
           last_webhook_idempotency_key = p_idempotency_key,
           updated_at = now()
     WHERE workspace_id = p_workspace_id;
  END IF;

  UPDATE public.payment_webhook_events
     SET status = v_ev_status,
         subscription_prev_status = v_prev_status,
         subscription_next_status = v_next_status,
         processed_at = now()
   WHERE id = v_event_id;

  RETURN jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'applied', true,
    'out_of_order', false,
    'event_id', v_event_id,
    'event_status', v_ev_status,
    'prev_status', v_prev_status,
    'next_status', v_next_status,
    'plan_id', v_plan
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.aivanta_apply_billing_webhook(text, text, text, uuid, text, bigint, numeric, text, text, timestamptz, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aivanta_apply_billing_webhook(text, text, text, uuid, text, bigint, numeric, text, text, timestamptz, text, boolean) TO service_role;
