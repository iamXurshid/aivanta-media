-- Wave 4.7 (Phase 1 / Order 2): Reconcile Staging Legacy Billing Baseline
-- Idempotently provisions Production's 6 legacy billing tables, supporting sequence,
-- indexes, RLS (deny-by-default), service_role-only grants, and 7 billing RPCs
-- so Staging becomes a strict superset of Production without mutating any existing Staging data.
-- Strictly forward-only, idempotent, zero DROP/TRUNCATE/DELETE statements.
-- Compatible with Staging's expanded 19-column / 9-status public.workspace_subscriptions table.

CREATE SEQUENCE IF NOT EXISTS public.aivanta_click_prepare_seq;

-- 1. workspace_subscription_admin_events (from 202612220011)
CREATE TABLE IF NOT EXISTS public.workspace_subscription_admin_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  actor_user_id uuid NOT NULL,
  plan_id text NOT NULL CHECK (plan_id IN ('starter', 'growth', 'business')),
  payment_reference text NOT NULL CHECK (length(btrim(payment_reference)) >= 8),
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (period_end > period_start),
  UNIQUE (workspace_id, payment_reference)
);

ALTER TABLE public.workspace_subscription_admin_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.workspace_subscription_admin_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.workspace_subscription_admin_events TO service_role;

-- 2. aivanta_payment_orders (from 202612220012 + 202612220014)
CREATE TABLE IF NOT EXISTS public.aivanta_payment_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_code text NOT NULL UNIQUE,
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  plan_id text NOT NULL CHECK (plan_id IN ('starter', 'growth', 'business')),
  provider text NOT NULL CHECK (provider IN ('click', 'payme', 'stripe')),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  currency text NOT NULL CHECK (currency IN ('uzs', 'usd')),
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed', 'expired', 'refunded')),
  provider_transaction_id text,
  provider_checkout_id text,
  click_prepare_id bigint NOT NULL DEFAULT nextval('public.aivanta_click_prepare_seq'::regclass),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 minutes'),
  paid_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (period_end > period_start)
);

CREATE INDEX IF NOT EXISTS aivanta_payment_orders_workspace_created_idx
  ON public.aivanta_payment_orders (workspace_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS aivanta_payment_orders_provider_tx_unique
  ON public.aivanta_payment_orders (provider, provider_transaction_id)
  WHERE provider_transaction_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS aivanta_one_pending_payment_per_workspace
  ON public.aivanta_payment_orders (workspace_id)
  WHERE status = 'pending';

ALTER TABLE public.aivanta_payment_orders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.aivanta_payment_orders FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.aivanta_payment_orders TO service_role;

-- 3. aivanta_payment_provider_transactions (from 202612220012)
CREATE TABLE IF NOT EXISTS public.aivanta_payment_provider_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL CHECK (provider IN ('payme', 'click')),
  provider_transaction_id text NOT NULL,
  payment_order_id uuid NOT NULL REFERENCES public.aivanta_payment_orders(id) ON DELETE CASCADE,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  state integer NOT NULL DEFAULT 1,
  provider_created_at bigint NOT NULL,
  perform_time bigint,
  cancel_time bigint,
  reason integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_transaction_id)
);

CREATE INDEX IF NOT EXISTS aivanta_provider_transactions_order_idx
  ON public.aivanta_payment_provider_transactions (payment_order_id);

ALTER TABLE public.aivanta_payment_provider_transactions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.aivanta_payment_provider_transactions FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.aivanta_payment_provider_transactions TO service_role;

-- 4. aivanta_billing_events (from 202612220012)
CREATE TABLE IF NOT EXISTS public.aivanta_billing_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  payment_order_id uuid NOT NULL REFERENCES public.aivanta_payment_orders(id),
  provider text NOT NULL,
  provider_transaction_id text NOT NULL,
  plan_id text NOT NULL,
  amount_minor bigint NOT NULL,
  currency text NOT NULL,
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_transaction_id)
);

ALTER TABLE public.aivanta_billing_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.aivanta_billing_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.aivanta_billing_events TO service_role;

-- 5. aivanta_payment_reconciliation_incidents (from 202612220015)
CREATE TABLE IF NOT EXISTS public.aivanta_payment_reconciliation_incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_order_id uuid NOT NULL REFERENCES public.aivanta_payment_orders(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('click', 'payme', 'stripe')),
  order_code text NOT NULL,
  issue_code text NOT NULL CHECK (issue_code IN (
    'paid_missing_reference',
    'paid_missing_billing_event',
    'pending_expired_unprepared',
    'provider_performed_unpaid',
    'provider_amount_mismatch',
    'cancelled_paid_order'
  )),
  severity text NOT NULL CHECK (severity IN ('warning', 'critical')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved')),
  summary text NOT NULL,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid,
  resolution_note text,
  UNIQUE (payment_order_id, issue_code)
);

CREATE INDEX IF NOT EXISTS aivanta_payment_reconciliation_open_idx
  ON public.aivanta_payment_reconciliation_incidents (status, severity, last_seen_at DESC);

CREATE INDEX IF NOT EXISTS aivanta_payment_reconciliation_workspace_idx
  ON public.aivanta_payment_reconciliation_incidents (workspace_id, last_seen_at DESC);

ALTER TABLE public.aivanta_payment_reconciliation_incidents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.aivanta_payment_reconciliation_incidents FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.aivanta_payment_reconciliation_incidents TO service_role;

-- 6. aivanta_payment_statement_lines (from 202612220016)
CREATE TABLE IF NOT EXISTS public.aivanta_payment_statement_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL CHECK (provider IN ('click', 'payme', 'stripe')),
  external_transaction_id text NOT NULL,
  order_code text NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  currency text NOT NULL CHECK (currency IN ('uzs', 'usd')),
  provider_status text NOT NULL CHECK (provider_status IN ('paid', 'pending', 'failed', 'cancelled', 'refunded')),
  occurred_at timestamptz NOT NULL,
  match_status text NOT NULL CHECK (match_status IN ('matched', 'unmatched', 'amount_mismatch', 'currency_mismatch', 'provider_mismatch')),
  matched_payment_order_id uuid REFERENCES public.aivanta_payment_orders(id) ON DELETE SET NULL,
  raw_fields jsonb NOT NULL DEFAULT '{}'::jsonb,
  import_batch_id uuid NOT NULL,
  imported_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, external_transaction_id)
);

CREATE INDEX IF NOT EXISTS aivanta_statement_lines_order_idx
  ON public.aivanta_payment_statement_lines (order_code, created_at DESC);

CREATE INDEX IF NOT EXISTS aivanta_statement_lines_match_idx
  ON public.aivanta_payment_statement_lines (match_status, created_at DESC);

ALTER TABLE public.aivanta_payment_statement_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.aivanta_payment_statement_lines FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.aivanta_payment_statement_lines TO service_role;

REVOKE ALL ON SEQUENCE public.aivanta_click_prepare_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.aivanta_click_prepare_seq TO service_role;

-- 7. Legacy Billing RPCs (exact Production parity, SECURITY DEFINER, SET search_path = '', service_role only)
CREATE OR REPLACE FUNCTION public.aivanta_admin_activate_subscription(p_workspace_id uuid, p_plan_id text, p_payment_reference text, p_period_end timestamp with time zone, p_actor_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  sub public.workspace_subscriptions%rowtype;
  event_id uuid;
  clean_reference text := trim(coalesce(p_payment_reference, ''));
begin
  if p_workspace_id is null or p_actor_user_id is null
     or p_plan_id is null or p_plan_id not in ('starter','growth','business')
     or length(clean_reference) < 8 or length(clean_reference) > 180
     or p_period_end is null or p_period_end <= now()
     or p_period_end > now() + interval '366 days' then
    return jsonb_build_object('ok',false,'reason','invalid_request');
  end if;

  select * into sub from public.workspace_subscriptions
   where workspace_id = p_workspace_id for update;
  if not found then
    return jsonb_build_object('ok',false,'reason','subscription_not_found');
  end if;

  if exists (
    select 1 from public.workspace_subscription_admin_events
     where workspace_id = p_workspace_id and payment_reference = clean_reference
  ) then
    return jsonb_build_object('ok',false,'reason','duplicate_payment_reference');
  end if;

  insert into public.workspace_subscription_admin_events(
    workspace_id, actor_user_id, plan_id, payment_reference, period_start, period_end
  ) values (
    p_workspace_id, p_actor_user_id, p_plan_id, clean_reference, now(), p_period_end
  ) returning id into event_id;

  update public.workspace_subscriptions
     set plan_id = p_plan_id,
         status = 'active',
         current_period_start = now(),
         current_period_end = p_period_end,
         provider = 'manual_admin_verified',
         provider_subscription_id = clean_reference,
         activated_at = now(),
         updated_at = now()
   where workspace_id = p_workspace_id;

  return jsonb_build_object(
    'ok',true,'event_id',event_id,'workspace_id',p_workspace_id,
    'plan_id',p_plan_id,'status','active','period_end',p_period_end
  );
end;
$function$;

REVOKE ALL ON FUNCTION public.aivanta_admin_activate_subscription(p_workspace_id uuid, p_plan_id text, p_payment_reference text, p_period_end timestamp with time zone, p_actor_user_id uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aivanta_admin_activate_subscription(p_workspace_id uuid, p_plan_id text, p_payment_reference text, p_period_end timestamp with time zone, p_actor_user_id uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.aivanta_click_cancel_transaction(p_click_transaction_id text, p_order_code text, p_prepare_id bigint, p_reason integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ord public.aivanta_payment_orders%rowtype;
  tx public.aivanta_payment_provider_transactions%rowtype;
  now_ms bigint := floor(extract(epoch from clock_timestamp())*1000)::bigint;
begin
  if coalesce(trim(p_click_transaction_id),'')='' or coalesce(trim(p_order_code),'')=''
     or p_prepare_id is null or p_prepare_id<=0 then
    return jsonb_build_object('ok',false,'reason','invalid_request');
  end if;

  -- Use the same order -> provider transaction lock order as settlement/prepare.
  select * into ord from public.aivanta_payment_orders
   where order_code=p_order_code and provider='click' for update;
  if not found then return jsonb_build_object('ok',false,'reason','order_not_found'); end if;

  select * into tx from public.aivanta_payment_provider_transactions
   where provider='click' and provider_transaction_id=p_click_transaction_id for update;
  if not found then return jsonb_build_object('ok',false,'reason','transaction_not_found'); end if;
  if tx.payment_order_id<>ord.id or tx.amount_minor<>ord.amount_minor
     or ord.click_prepare_id<>p_prepare_id then
    return jsonb_build_object('ok',false,'reason','transaction_conflict');
  end if;

  if tx.state=-1 and ord.status='failed' then
    return jsonb_build_object('ok',true,'duplicate',true,'state',-1);
  end if;
  if tx.state<>1 then
    return jsonb_build_object('ok',false,'reason','transaction_not_prepared');
  end if;
  if ord.status<>'pending' then
    return jsonb_build_object('ok',false,'reason','order_not_payable');
  end if;

  update public.aivanta_payment_provider_transactions
     set state=-1,reason=coalesce(p_reason,1),cancel_time=now_ms,updated_at=now()
   where id=tx.id and state=1;
  update public.aivanta_payment_orders
     set status='failed',updated_at=now()
   where id=ord.id and status='pending';

  return jsonb_build_object('ok',true,'duplicate',false,'state',-1);
end;
$function$;

REVOKE ALL ON FUNCTION public.aivanta_click_cancel_transaction(p_click_transaction_id text, p_order_code text, p_prepare_id bigint, p_reason integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aivanta_click_cancel_transaction(p_click_transaction_id text, p_order_code text, p_prepare_id bigint, p_reason integer) TO service_role;

CREATE OR REPLACE FUNCTION public.aivanta_click_prepare_transaction(p_click_transaction_id text, p_order_code text, p_amount_minor bigint, p_provider_created_at bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ord public.aivanta_payment_orders%rowtype;
  tx public.aivanta_payment_provider_transactions%rowtype;
begin
  if coalesce(trim(p_click_transaction_id),'')='' or coalesce(trim(p_order_code),'')=''
     or p_amount_minor is null or p_amount_minor<=0 or p_provider_created_at is null then
    return jsonb_build_object('ok',false,'reason','invalid_request');
  end if;
  select * into ord from public.aivanta_payment_orders
   where order_code=p_order_code and provider='click' for update;
  if not found then return jsonb_build_object('ok',false,'reason','order_not_found'); end if;
  if ord.status<>'pending' or ord.expires_at<now() then
    return jsonb_build_object('ok',false,'reason','order_not_payable');
  end if;
  if ord.currency<>'uzs' or ord.amount_minor<>p_amount_minor then
    return jsonb_build_object('ok',false,'reason','amount_mismatch');
  end if;
  select * into tx from public.aivanta_payment_provider_transactions
   where provider='click' and provider_transaction_id=p_click_transaction_id for update;
  if found then
    if tx.payment_order_id<>ord.id or tx.amount_minor<>p_amount_minor then
      return jsonb_build_object('ok',false,'reason','transaction_conflict');
    end if;
    return jsonb_build_object('ok',true,'duplicate',true,'prepare_id',ord.click_prepare_id);
  end if;
  if exists(select 1 from public.aivanta_payment_provider_transactions
    where provider='click' and payment_order_id=ord.id and state=1) then
    return jsonb_build_object('ok',false,'reason','another_transaction_prepared');
  end if;
  insert into public.aivanta_payment_provider_transactions(
    provider,provider_transaction_id,payment_order_id,amount_minor,state,provider_created_at
  ) values ('click',p_click_transaction_id,ord.id,p_amount_minor,1,p_provider_created_at);
  return jsonb_build_object('ok',true,'duplicate',false,'prepare_id',ord.click_prepare_id);
end;
$function$;

REVOKE ALL ON FUNCTION public.aivanta_click_prepare_transaction(p_click_transaction_id text, p_order_code text, p_amount_minor bigint, p_provider_created_at bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aivanta_click_prepare_transaction(p_click_transaction_id text, p_order_code text, p_amount_minor bigint, p_provider_created_at bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.aivanta_complete_payment_order(p_order_code text, p_provider text, p_provider_transaction_id text, p_amount_minor bigint, p_currency text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ord public.aivanta_payment_orders%rowtype;
  sub public.workspace_subscriptions%rowtype;
  start_at timestamptz;
begin
  if coalesce(trim(p_order_code),'') = '' or p_provider is null or p_provider not in ('click','payme','stripe')
     or coalesce(trim(p_provider_transaction_id),'') = ''
     or p_amount_minor is null or p_amount_minor <= 0
     or p_currency is null or p_currency not in ('uzs','usd') then
    return jsonb_build_object('ok',false,'reason','invalid_request');
  end if;

  select * into ord from public.aivanta_payment_orders
   where order_code = p_order_code and provider = p_provider for update;
  if not found then return jsonb_build_object('ok',false,'reason','order_not_found'); end if;
  if ord.status = 'paid' then
    if ord.provider_transaction_id = p_provider_transaction_id then
      return jsonb_build_object('ok',true,'duplicate',true,'status','paid','plan_id',ord.plan_id);
    end if;
    return jsonb_build_object('ok',false,'reason','already_paid');
  end if;
  if ord.status <> 'pending' then
    return jsonb_build_object('ok',false,'reason','order_not_payable');
  end if;
  if ord.expires_at < now() and not exists(
    select 1 from public.aivanta_payment_provider_transactions
     where provider=p_provider and provider_transaction_id=p_provider_transaction_id
       and payment_order_id=ord.id and state=1
       and to_timestamp(provider_created_at/1000.0) <= ord.expires_at
  ) then
    update public.aivanta_payment_orders set status='expired',updated_at=now()
      where id=ord.id and status='pending' and expires_at < now();
    return jsonb_build_object('ok',false,'reason','order_not_payable');
  end if;
  if ord.amount_minor <> p_amount_minor or ord.currency <> lower(p_currency) then
    return jsonb_build_object('ok',false,'reason','amount_mismatch');
  end if;
  if p_provider in ('click','payme') and not exists(select 1 from public.aivanta_payment_provider_transactions
    where provider=p_provider and provider_transaction_id=p_provider_transaction_id and payment_order_id=ord.id and state=1) then
    return jsonb_build_object('ok',false,'reason','provider_transaction_not_prepared');
  end if;
  if exists(select 1 from public.aivanta_payment_orders
    where provider=p_provider and provider_transaction_id=p_provider_transaction_id and id<>ord.id) then
    return jsonb_build_object('ok',false,'reason','provider_transaction_reused');
  end if;

  select * into sub from public.workspace_subscriptions
   where workspace_id=ord.workspace_id for update;
  if not found then return jsonb_build_object('ok',false,'reason','subscription_not_found'); end if;

  update public.aivanta_payment_orders
     set status='paid',provider_transaction_id=p_provider_transaction_id,paid_at=now(),updated_at=now()
   where id=ord.id;

  update public.workspace_subscriptions
     set plan_id=ord.plan_id,status='active',
         current_period_start=ord.period_start,current_period_end=ord.period_end,
         provider=p_provider,provider_subscription_id=null,
         activated_at=coalesce(activated_at,now()),updated_at=now()
   where workspace_id=ord.workspace_id;

  update public.aivanta_payment_provider_transactions
     set state=2,perform_time=coalesce(perform_time,floor(extract(epoch from clock_timestamp())*1000)::bigint),updated_at=now()
   where provider=p_provider and provider_transaction_id=p_provider_transaction_id and payment_order_id=ord.id and state=1;

  insert into public.aivanta_billing_events(
    workspace_id,payment_order_id,provider,provider_transaction_id,plan_id,
    amount_minor,currency,period_start,period_end
  ) values (
    ord.workspace_id,ord.id,p_provider,p_provider_transaction_id,ord.plan_id,
    ord.amount_minor,ord.currency,ord.period_start,ord.period_end
  ) on conflict(provider,provider_transaction_id) do nothing;

  return jsonb_build_object('ok',true,'duplicate',false,'status','paid',
    'workspace_id',ord.workspace_id,'plan_id',ord.plan_id,'period_end',ord.period_end);
end;
$function$;

REVOKE ALL ON FUNCTION public.aivanta_complete_payment_order(p_order_code text, p_provider text, p_provider_transaction_id text, p_amount_minor bigint, p_currency text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aivanta_complete_payment_order(p_order_code text, p_provider text, p_provider_transaction_id text, p_amount_minor bigint, p_currency text) TO service_role;

CREATE OR REPLACE FUNCTION public.aivanta_payme_cancel_transaction(p_provider_transaction_id text, p_reason integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  tx public.aivanta_payment_provider_transactions%rowtype;
  ord public.aivanta_payment_orders%rowtype;
  now_ms bigint := floor(extract(epoch from clock_timestamp())*1000)::bigint;
begin
  select * into tx from public.aivanta_payment_provider_transactions
   where provider='payme' and provider_transaction_id=p_provider_transaction_id;
  if not found then return jsonb_build_object('ok',false,'reason','transaction_not_found'); end if;
  select * into ord from public.aivanta_payment_orders where id=tx.payment_order_id for update;
  select * into tx from public.aivanta_payment_provider_transactions where id=tx.id for update;
  if tx.state in (-1,-2) then
    return jsonb_build_object('ok',true,'duplicate',true,'transaction',tx.id,
      'cancel_time',tx.cancel_time,'state',tx.state);
  end if;
  if tx.state=2 then
    return jsonb_build_object('ok',false,'reason','performed_refund_requires_manual_reconciliation');
  end if;
  update public.aivanta_payment_provider_transactions
     set state=-1,cancel_time=now_ms,reason=p_reason,updated_at=now()
   where id=tx.id returning * into tx;
  update public.aivanta_payment_orders set status='failed',updated_at=now()
   where id=tx.payment_order_id and status='pending';
  return jsonb_build_object('ok',true,'duplicate',false,'transaction',tx.id,
    'cancel_time',tx.cancel_time,'state',tx.state);
end;
$function$;

REVOKE ALL ON FUNCTION public.aivanta_payme_cancel_transaction(p_provider_transaction_id text, p_reason integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aivanta_payme_cancel_transaction(p_provider_transaction_id text, p_reason integer) TO service_role;

CREATE OR REPLACE FUNCTION public.aivanta_payme_create_transaction(p_provider_transaction_id text, p_order_code text, p_amount_minor bigint, p_provider_created_at bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ord public.aivanta_payment_orders%rowtype;
  tx public.aivanta_payment_provider_transactions%rowtype;
begin
  if coalesce(trim(p_provider_transaction_id),'')='' or coalesce(trim(p_order_code),'')=''
     or p_amount_minor is null or p_amount_minor<=0
     or p_provider_created_at is null or p_provider_created_at<=0 then
    return jsonb_build_object('ok',false,'reason','invalid_request');
  end if;
  select * into ord from public.aivanta_payment_orders
   where order_code=p_order_code and provider='payme' for update;
  if not found then return jsonb_build_object('ok',false,'reason','order_not_found'); end if;
  if ord.status <> 'pending' or ord.expires_at < now() then
    return jsonb_build_object('ok',false,'reason','order_not_payable');
  end if;
  if ord.amount_minor <> p_amount_minor or ord.currency <> 'uzs' then
    return jsonb_build_object('ok',false,'reason','amount_mismatch');
  end if;

  select * into tx from public.aivanta_payment_provider_transactions
   where provider='payme' and provider_transaction_id=p_provider_transaction_id for update;
  if found then
    if tx.payment_order_id <> ord.id or tx.amount_minor <> p_amount_minor then
      return jsonb_build_object('ok',false,'reason','transaction_conflict');
    end if;
    return jsonb_build_object('ok',true,'duplicate',true,'transaction',tx.id,
      'create_time',tx.provider_created_at,'state',tx.state);
  end if;

  insert into public.aivanta_payment_provider_transactions(
    provider,provider_transaction_id,payment_order_id,amount_minor,state,provider_created_at
  ) values ('payme',p_provider_transaction_id,ord.id,p_amount_minor,1,p_provider_created_at)
  returning * into tx;
  return jsonb_build_object('ok',true,'duplicate',false,'transaction',tx.id,
    'create_time',tx.provider_created_at,'state',tx.state);
end;
$function$;

REVOKE ALL ON FUNCTION public.aivanta_payme_create_transaction(p_provider_transaction_id text, p_order_code text, p_amount_minor bigint, p_provider_created_at bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aivanta_payme_create_transaction(p_provider_transaction_id text, p_order_code text, p_amount_minor bigint, p_provider_created_at bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.aivanta_payme_perform_transaction(p_provider_transaction_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  tx public.aivanta_payment_provider_transactions%rowtype;
  ord public.aivanta_payment_orders%rowtype;
  paid jsonb;
  now_ms bigint := floor(extract(epoch from clock_timestamp())*1000)::bigint;
begin
  select * into tx from public.aivanta_payment_provider_transactions
   where provider='payme' and provider_transaction_id=p_provider_transaction_id;
  if not found then return jsonb_build_object('ok',false,'reason','transaction_not_found'); end if;
  select * into ord from public.aivanta_payment_orders where id=tx.payment_order_id for update;
  select * into tx from public.aivanta_payment_provider_transactions where id=tx.id for update;
  if tx.state=2 then
    return jsonb_build_object('ok',true,'duplicate',true,'transaction',tx.id,
      'perform_time',tx.perform_time,'state',2);
  end if;
  if tx.state<>1 then return jsonb_build_object('ok',false,'reason','transaction_not_performable'); end if;
  paid := public.aivanta_complete_payment_order(ord.order_code,'payme',
    p_provider_transaction_id,tx.amount_minor,'uzs');
  if coalesce((paid->>'ok')::boolean,false) is not true then
    return jsonb_build_object('ok',false,'reason',coalesce(paid->>'reason','payment_activation_failed'));
  end if;
  update public.aivanta_payment_provider_transactions
     set state=2,perform_time=now_ms,updated_at=now()
   where id=tx.id returning * into tx;
  return jsonb_build_object('ok',true,'duplicate',false,'transaction',tx.id,
    'perform_time',tx.perform_time,'state',2);
end;
$function$;

REVOKE ALL ON FUNCTION public.aivanta_payme_perform_transaction(p_provider_transaction_id text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aivanta_payme_perform_transaction(p_provider_transaction_id text) TO service_role;
