-- Persistent, idempotent reconciliation findings. This queue never settles or refunds payments.
create table if not exists public.aivanta_payment_reconciliation_incidents (
  id uuid primary key default gen_random_uuid(),
  payment_order_id uuid not null references public.aivanta_payment_orders(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  provider text not null check (provider in ('click','payme','stripe')),
  order_code text not null,
  issue_code text not null check (issue_code in (
    'paid_missing_reference',
    'paid_missing_billing_event',
    'pending_expired_unprepared',
    'provider_performed_unpaid',
    'provider_amount_mismatch',
    'cancelled_paid_order'
  )),
  severity text not null check (severity in ('warning','critical')),
  status text not null default 'open' check (status in ('open','acknowledged','resolved')),
  summary text not null,
  evidence jsonb not null default '{}'::jsonb,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid,
  resolution_note text,
  unique(payment_order_id, issue_code)
);
create index if not exists aivanta_payment_reconciliation_open_idx
  on public.aivanta_payment_reconciliation_incidents(status, last_seen_at desc);
create index if not exists aivanta_payment_reconciliation_workspace_idx
  on public.aivanta_payment_reconciliation_incidents(workspace_id, last_seen_at desc);
alter table public.aivanta_payment_reconciliation_incidents enable row level security;
revoke all on public.aivanta_payment_reconciliation_incidents from public, anon, authenticated;
grant all on public.aivanta_payment_reconciliation_incidents to service_role;
