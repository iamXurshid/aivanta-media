-- Multi-provider one-time subscription checkout (Click, Payme Business, Stripe).
-- Payment orders are immutable price/period snapshots. Provider callbacks alone activate plans.
create sequence if not exists public.aivanta_click_prepare_seq;

create table if not exists public.aivanta_payment_orders (
  id uuid primary key default gen_random_uuid(),
  order_code text not null unique,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null,
  plan_id text not null check (plan_id in ('starter','growth','business')),
  provider text not null check (provider in ('click','payme','stripe')),
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null check (currency in ('uzs','usd')),
  period_start timestamptz not null,
  period_end timestamptz not null,
  status text not null default 'pending' check (status in ('pending','paid','failed','expired','refunded')),
  provider_transaction_id text,
  provider_checkout_id text,
  click_prepare_id bigint not null default nextval('public.aivanta_click_prepare_seq'),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 minutes'),
  paid_at timestamptz,
  updated_at timestamptz not null default now(),
  check (period_end > period_start)
);
create unique index if not exists aivanta_payment_orders_provider_tx_unique
  on public.aivanta_payment_orders(provider, provider_transaction_id)
  where provider_transaction_id is not null;
create index if not exists aivanta_payment_orders_workspace_created_idx
  on public.aivanta_payment_orders(workspace_id, created_at desc);

create table if not exists public.aivanta_payment_provider_transactions (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('payme','click')),
  provider_transaction_id text not null,
  payment_order_id uuid not null references public.aivanta_payment_orders(id) on delete cascade,
  amount_minor bigint not null check (amount_minor > 0),
  state integer not null default 1,
  provider_created_at bigint not null,
  perform_time bigint,
  cancel_time bigint,
  reason integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(provider, provider_transaction_id)
);
create index if not exists aivanta_provider_transactions_order_idx
  on public.aivanta_payment_provider_transactions(payment_order_id, created_at);

create table if not exists public.aivanta_billing_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  payment_order_id uuid not null references public.aivanta_payment_orders(id),
  provider text not null,
  provider_transaction_id text not null,
  plan_id text not null,
  amount_minor bigint not null,
  currency text not null,
  period_start timestamptz not null,
  period_end timestamptz not null,
  created_at timestamptz not null default now(),
  unique(provider, provider_transaction_id)
);

alter table public.aivanta_payment_orders enable row level security;
alter table public.aivanta_payment_provider_transactions enable row level security;
alter table public.aivanta_billing_events enable row level security;
revoke all on public.aivanta_payment_orders, public.aivanta_payment_provider_transactions, public.aivanta_billing_events from public, anon, authenticated;
grant all on public.aivanta_payment_orders, public.aivanta_payment_provider_transactions, public.aivanta_billing_events to service_role;
grant usage, select on sequence public.aivanta_click_prepare_seq to service_role;

create or replace function public.aivanta_complete_payment_order(
  p_order_code text,
  p_provider text,
  p_provider_transaction_id text,
  p_amount_minor bigint,
  p_currency text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

create or replace function public.aivanta_payme_create_transaction(
  p_provider_transaction_id text,
  p_order_code text,
  p_amount_minor bigint,
  p_provider_created_at bigint
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

create or replace function public.aivanta_payme_perform_transaction(p_provider_transaction_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

create or replace function public.aivanta_payme_cancel_transaction(
  p_provider_transaction_id text,
  p_reason integer
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

revoke all on function public.aivanta_complete_payment_order(text,text,text,bigint,text) from public,anon,authenticated;
revoke all on function public.aivanta_payme_create_transaction(text,text,bigint,bigint) from public,anon,authenticated;
revoke all on function public.aivanta_payme_perform_transaction(text) from public,anon,authenticated;
revoke all on function public.aivanta_payme_cancel_transaction(text,integer) from public,anon,authenticated;
grant execute on function public.aivanta_complete_payment_order(text,text,text,bigint,text) to service_role;
grant execute on function public.aivanta_payme_create_transaction(text,text,bigint,bigint) to service_role;
grant execute on function public.aivanta_payme_perform_transaction(text) to service_role;
grant execute on function public.aivanta_payme_cancel_transaction(text,integer) to service_role;
