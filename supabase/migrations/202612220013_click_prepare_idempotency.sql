-- Serialize Click Prepare and prevent parallel duplicate debits for a single order.
create or replace function public.aivanta_click_prepare_transaction(
  p_click_transaction_id text,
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
$$;
revoke all on function public.aivanta_click_prepare_transaction(text,text,bigint,bigint) from public,anon,authenticated;
grant execute on function public.aivanta_click_prepare_transaction(text,text,bigint,bigint) to service_role;
