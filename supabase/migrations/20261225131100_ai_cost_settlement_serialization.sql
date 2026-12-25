-- Serialize AI cost settlement with new reservations for the same workspace.
-- Provider usage has already happened by settlement time: if actual cost exceeds
-- the budget, record the true charge and block subsequent reservations; never hide
-- or discard a provider-reported charge to make the budget appear compliant.
create or replace function public.aivanta_settle_ai_cost(
  p_workspace_id uuid,
  p_reference_key text,
  p_actual_usd numeric,
  p_input_tokens bigint,
  p_output_tokens bigint
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  budget public.workspace_ai_cost_budgets%rowtype;
  event_row public.workspace_ai_cost_events%rowtype;
  committed numeric(14,8);
begin
  if p_workspace_id is null or p_reference_key is null
     or p_actual_usd is null or p_actual_usd < 0
     or p_input_tokens is null or p_input_tokens < 0
     or p_output_tokens is null or p_output_tokens < 0 then
    return jsonb_build_object('ok',false,'reason','invalid_request');
  end if;

  -- Same first lock as aivanta_reserve_ai_cost: serialize all budget accounting.
  select * into budget
    from public.workspace_ai_cost_budgets
   where workspace_id = p_workspace_id
   for update;
  if not found then
    return jsonb_build_object('ok',false,'reason','budget_not_configured');
  end if;

  select * into event_row
    from public.workspace_ai_cost_events
   where workspace_id = p_workspace_id
     and reference_key = p_reference_key
     and status in ('reserved','uncertain')
   for update;
  if not found then
    return jsonb_build_object('ok',false,'reason','reservation_not_open');
  end if;

  update public.workspace_ai_cost_events
     set actual_usd = p_actual_usd,
         input_tokens = p_input_tokens,
         output_tokens = p_output_tokens,
         status = 'settled',
         updated_at = now()
   where id = event_row.id;

  select coalesce(sum(
    case when status in ('reserved','uncertain') then reserved_usd
         when status = 'settled' then coalesce(actual_usd,reserved_usd)
         else 0 end
  ),0) into committed
    from public.workspace_ai_cost_events
   where workspace_id = p_workspace_id
     and period_start = event_row.period_start;

  return jsonb_build_object(
    'ok',true,
    'actual_usd',p_actual_usd,
    'committed_usd',committed,
    'budget_usd',budget.monthly_budget_usd,
    'budget_exceeded_after_settlement',committed > budget.monthly_budget_usd
  );
end;
$$;

revoke all on function public.aivanta_settle_ai_cost(uuid,text,numeric,bigint,bigint) from public, anon, authenticated;
grant execute on function public.aivanta_settle_ai_cost(uuid,text,numeric,bigint,bigint) to service_role;
