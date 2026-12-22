-- Atomically cancel only the prepared Click transaction bound to this payment order.
-- A stale or unrelated negative callback must never fail an order by order_code alone.
create or replace function public.aivanta_click_cancel_transaction(
  p_click_transaction_id text,
  p_order_code text,
  p_prepare_id bigint,
  p_reason integer
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

revoke all on function public.aivanta_click_cancel_transaction(text,text,bigint,integer) from public,anon,authenticated;
grant execute on function public.aivanta_click_cancel_transaction(text,text,bigint,integer) to service_role;
