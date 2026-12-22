-- One live pending invoice per workspace prevents cross-provider double checkout.
create unique index if not exists aivanta_one_pending_payment_per_workspace
  on public.aivanta_payment_orders(workspace_id)
  where status='pending';
