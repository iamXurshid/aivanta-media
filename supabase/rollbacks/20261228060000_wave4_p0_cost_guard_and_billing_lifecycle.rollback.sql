-- Rollback for 20261228060000_wave4_p0_cost_guard_and_billing_lifecycle.sql
DROP FUNCTION IF EXISTS public.aivanta_apply_billing_webhook(text, text, text, uuid, text, bigint, numeric, text, text, timestamptz, text, boolean);
DROP INDEX IF EXISTS public.idx_payment_webhook_events_ws_status;

ALTER TABLE public.payment_webhook_events
  DROP COLUMN IF EXISTS subscription_next_status,
  DROP COLUMN IF EXISTS subscription_prev_status,
  DROP COLUMN IF EXISTS plan_id,
  DROP COLUMN IF EXISTS is_partial_refund,
  DROP COLUMN IF EXISTS refunded_amount_minor,
  DROP COLUMN IF EXISTS amount_usd,
  DROP COLUMN IF EXISTS event_timestamp;

ALTER TABLE public.workspace_subscriptions
  DROP COLUMN IF EXISTS total_refunded_minor,
  DROP COLUMN IF EXISTS refunded_at,
  DROP COLUMN IF EXISTS last_webhook_idempotency_key,
  DROP COLUMN IF EXISTS last_webhook_event_at;
