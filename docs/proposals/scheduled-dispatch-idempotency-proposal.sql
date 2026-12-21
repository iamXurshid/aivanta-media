-- =============================================================================
-- PROPOSAL ONLY — DO NOT APPLY AUTOMATICALLY.
-- Status: Draft SQL proposal prepared for review. NOT applied to production or
--         test Supabase databases, and intentionally placed outside
--         supabase/migrations/.
--
-- Purpose:
--   1. Durable cross-instance dispatch slot / lease deduplication for scheduled
--      workers that do not already claim rows from a queue table (specifically
--      meta-token-refresh and social-token-refresh, where rotating refresh
--      tokens such as X/TikTok could conflict if two cold-start Lambda
--      instances ran the same scheduled slot concurrently).
--   2. Database-level UNIQUE constraint backstopping video-batch-worker's
--      application-level scene idempotency_key check.
--   3. Optional stale-lease recovery column & index for agent_runs so crashed
--      running rows can be reconciled safely.
-- =============================================================================

-- 1. Cross-instance scheduled dispatch slot & lease table
create table if not exists public.scheduled_dispatch_leases (
  worker_name text not null,
  slot_key text not null,
  status text not null default 'running' check (status in ('running', 'completed', 'failed')),
  lease_expires_at timestamptz not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  primary key (worker_name, slot_key)
);

alter table public.scheduled_dispatch_leases enable row level security;
revoke all on public.scheduled_dispatch_leases from public, anon, authenticated;
grant all on public.scheduled_dispatch_leases to service_role;

create or replace function public.aivanta_acquire_dispatch_slot(
  p_worker_name text,
  p_slot_key text,
  p_lease_seconds integer default 60
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := now();
  v_until timestamptz := v_now + make_interval(secs => greatest(10, least(coalesce(p_lease_seconds, 60), 600)));
  v_claimed boolean := false;
begin
  insert into public.scheduled_dispatch_leases (worker_name, slot_key, status, lease_expires_at, started_at)
  values (p_worker_name, p_slot_key, 'running', v_until, v_now)
  on conflict (worker_name, slot_key) do update
    set status = 'running',
        lease_expires_at = v_until,
        started_at = v_now,
        finished_at = null
    where public.scheduled_dispatch_leases.status = 'failed'
       or (public.scheduled_dispatch_leases.status = 'running'
           and public.scheduled_dispatch_leases.lease_expires_at < v_now);

  get diagnostics v_claimed = row_count;
  return v_claimed;
end;
$$;

revoke all on function public.aivanta_acquire_dispatch_slot(text, text, integer) from public, anon, authenticated;
grant execute on function public.aivanta_acquire_dispatch_slot(text, text, integer) to service_role;

-- 2. Database-level unique backstop for video-batch-worker scene idempotency_key
create unique index if not exists creative_generation_jobs_client_idempotency_uniq
  on public.creative_generation_jobs (client_id, idempotency_key)
  where idempotency_key is not null;

-- 3. Optional stale-lease column for agent_runs (reconcile crashed running rows)
alter table public.agent_runs
  add column if not exists lease_expires_at timestamptz;

create index if not exists agent_runs_stale_running_idx
  on public.agent_runs (status, lease_expires_at)
  where status = 'running';
