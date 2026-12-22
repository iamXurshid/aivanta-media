-- Imported merchant statement lines are evidence only; they never settle payment orders.
create table if not exists public.aivanta_payment_statement_lines (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('click','payme','stripe')),
  external_transaction_id text not null,
  order_code text not null,
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null check (currency in ('uzs','usd')),
  provider_status text not null check (provider_status in ('paid','pending','failed','cancelled','refunded')),
  occurred_at timestamptz not null,
  match_status text not null check (match_status in ('matched','unmatched','amount_mismatch','currency_mismatch','provider_mismatch')),
  matched_payment_order_id uuid references public.aivanta_payment_orders(id) on delete set null,
  raw_fields jsonb not null default '{}'::jsonb,
  import_batch_id uuid not null,
  imported_by uuid not null,
  created_at timestamptz not null default now(),
  unique(provider, external_transaction_id)
);
create index if not exists aivanta_statement_lines_match_idx
  on public.aivanta_payment_statement_lines(match_status, created_at desc);
create index if not exists aivanta_statement_lines_order_idx
  on public.aivanta_payment_statement_lines(order_code, provider);
alter table public.aivanta_payment_statement_lines enable row level security;
revoke all on public.aivanta_payment_statement_lines from public, anon, authenticated;
grant all on public.aivanta_payment_statement_lines to service_role;
