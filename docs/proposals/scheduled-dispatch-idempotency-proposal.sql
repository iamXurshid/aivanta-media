-- =============================================================================
-- PROPOSAL ONLY — DO NOT APPLY AUTOMATICALLY.
-- Status: Draft SQL proposal for review. NOT applied to production or test
--         Supabase databases. Intentionally kept outside supabase/migrations/
--         so it cannot be picked up by a migration run by accident.
-- Revision: 2026-12-21 (after f272d07). Adds stale-ciphertext guard to claim RPC.
-- Local Postgres test status: EXECUTED on 2026-12-21 against an isolated local
--   PostgreSQL 17.12 (unix socket only, throwaway database, minimal copy of the
--   social_accounts columns). NOT run on production or test Supabase.
--   Found and fixed: the claim function body was quoted with a single "$" ("as $"
--   / "$;"), so the proposal failed to apply ("syntax error at or near $").
--   Now "$$". After the fix the file applies and re-applies cleanly.
--   Real parallel-transaction results (34/34 checks passed):
--   - Two sessions claiming one account: the second blocks on the row lock
--     (1.53s while the first held an open transaction), then returns NULL.
--     20 simultaneous connections -> exactly 1 lease, 19 NULL.
--   - Reclaim works after the lease expires (10s minimum) and after a crashed
--     owner leaves an expired lease. The old owner cannot release after reclaim.
--   - Release with a foreign or NULL token returns false; fenced writes with a
--     foreign or expired-and-reclaimed token update 0 rows.
--   - Claim/release do not change status.
--   - Fallback CAS (UPDATE ... WHERE updated_at = <read value>): a stale
--     reauthorization_required write that waited on the row lock updated 0 rows;
--     20 simultaneous CAS updates -> exactly 1 winner.
--   Known edge: a row with refresh_lease_token set and refresh_lease_expires_at
--   NULL can never be reclaimed (NULL < now() is not true). The claim function
--   always sets both, so this only matters after manual edits.
--
-- Problem (token refresh duplicates):
--   meta-token-refresh and social-token-refresh read social_accounts rows and
--   PATCH them by id only. There is no claim, lease, or compare-and-swap.
--   The same account can also be refreshed at publish time by
--   ensureFreshAccountCredentials() (marketing-publish-worker) and by
--   social-account-manager. The dispatcher next_run slot map is in-memory only,
--   so it does not protect across instances or across these other callers.
--
--   Local mock simulation (rotating X refresh token, two concurrent
--   social-token-refresh runs): 2 provider calls; the second call reused the
--   already-rotated refresh token, got invalid_grant, and wrote
--   status = 'reauthorization_required' over the successful refresh.
--   Result: a healthy account is marked as needing reconnection.
--
-- Existing DB mechanisms reviewed (from supabase/migrations, code only):
--   - aivanta_claim_agent_run(): FOR UPDATE SKIP LOCKED on agent_runs.
--   - aivanta_claim_marketing_publications(): lease_token + lease_expires_at.
--   - aivanta_claim_social_publication(): claim for social publications.
--   - video_generation_batches: conditional PATCH (status=eq.queued) claim and
--     status/next_index compare-and-swap.
--   - social_accounts: no lease/lock column and no claim function. Its
--     updated_at and ciphertext columns could support compare-and-swap, but a
--     CAS only on the final write happens AFTER the provider call, so it cannot
--     stop the second provider call or the invalid_grant -> reauth overwrite.
--     Reusing status='expiring' or last_error_code as a lock would change the
--     meaning of user-visible fields and strand rows after a crash. Not
--     recommended.
--   Conclusion: no existing mechanism protects token refresh across instances.
--   A per-account lease is proposed below.
--
-- Design:
--   - Per-account lease (not per schedule slot), so scheduled refresh and
--     publish-time refresh of the same account exclude each other.
--   - lease_token fences the final write: only the current lease owner may
--     store new tokens or mark reauthorization_required.
--   - Expired leases can be reclaimed (crashed invocation recovery).
--   - Before writing reauthorization_required after invalid_grant, the worker
--     must re-read the row; if the ciphertext changed since it was read, another
--     writer already refreshed it and the error must be ignored.
-- =============================================================================

-- 1. Per-account refresh lease columns on social_accounts
alter table public.social_accounts
  add column if not exists refresh_lease_token uuid,
  add column if not exists refresh_lease_expires_at timestamptz;

create index if not exists social_accounts_refresh_lease_idx
  on public.social_accounts (refresh_lease_expires_at)
  where refresh_lease_token is not null;

-- 2. Atomic claim: returns the lease token, or NULL if another writer holds it
--    or if access_token_ciphertext already changed since the caller read it.
create or replace function public.aivanta_claim_account_refresh(
  p_account_id uuid,
  p_lease_seconds integer default 60,
  p_expected_access_ciphertext text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_token uuid := gen_random_uuid();
  v_until timestamptz := now() + make_interval(secs => greatest(10, least(coalesce(p_lease_seconds, 60), 300)));
  v_rows integer := 0;
begin
  update public.social_accounts
     set refresh_lease_token = v_token,
         refresh_lease_expires_at = v_until
   where id = p_account_id
     and status = 'connected'
     and (refresh_lease_token is null or refresh_lease_expires_at < now())
     and (p_expected_access_ciphertext is null or access_token_ciphertext = p_expected_access_ciphertext);
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    return null;
  end if;
  return v_token;
end;
$$;

revoke all on function public.aivanta_claim_account_refresh(uuid, integer, text) from public, anon, authenticated;
grant execute on function public.aivanta_claim_account_refresh(uuid, integer, text) to service_role;

-- 3. Release (only by the lease owner). Workers call this in finally.
create or replace function public.aivanta_release_account_refresh(
  p_account_id uuid,
  p_lease_token uuid
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_rows integer := 0;
begin
  update public.social_accounts
     set refresh_lease_token = null,
         refresh_lease_expires_at = null
   where id = p_account_id
     and refresh_lease_token = p_lease_token;
  get diagnostics v_rows = row_count;
  return v_rows > 0;
end;
$$;

revoke all on function public.aivanta_release_account_refresh(uuid, uuid) from public, anon, authenticated;
grant execute on function public.aivanta_release_account_refresh(uuid, uuid) to service_role;

-- 4. Required worker changes (application code, not part of this SQL):
--    a. Before calling the provider: token := rpc aivanta_claim_account_refresh(id).
--       If token is NULL, skip this account (another writer is refreshing it).
--    b. Store refreshed tokens with a fenced PATCH:
--         PATCH social_accounts?id=eq.<id>&refresh_lease_token=eq.<token>
--       If 0 rows are returned, the lease was lost; do not overwrite.
--    c. On invalid_grant / invalid_token: re-read the row. Mark
--       reauthorization_required only if the stored ciphertext is unchanged
--       since the read AND the lease is still held (same fenced PATCH).
--    d. Release the lease in finally via aivanta_release_account_refresh.
--    e. Apply the same claim in meta-token-refresh, social-token-refresh,
--       ensureFreshAccountCredentials(), and social-account-manager refresh.
--
--    Note: claiming updates the row but does not change updated_at in this
--    proposal, so updated_at keeps meaning "credentials changed".

-- 5. Earlier draft items kept for reference (unchanged intent):
--    Database-level unique backstop for video-batch-worker scene idempotency_key.
--    Review existing duplicates before creating this index; it fails if any exist.
create unique index if not exists creative_generation_jobs_client_idempotency_uniq
  on public.creative_generation_jobs (client_id, idempotency_key)
  where idempotency_key is not null;

--    Optional stale-lease column for agent_runs (crashed running rows).
--    aivanta_claim_agent_run() already uses FOR UPDATE SKIP LOCKED, which stops
--    two instances claiming the same queued row; this column only helps recover
--    rows left in 'running' by a crashed worker.
alter table public.agent_runs
  add column if not exists lease_expires_at timestamptz;

create index if not exists agent_runs_stale_running_idx
  on public.agent_runs (status, lease_expires_at)
  where status = 'running';

-- =============================================================================
-- 6. Durable unknown-outcome marker for rotating refresh tokens (X, TikTok)
--    Added 2026-12-21 after 7e14f6d. DOCUMENTATION + ISOLATED LOCAL TEST ONLY.
--    NOT applied to production or test Supabase. Not a migration.
--
-- Problem left at 7e14f6d:
--   When an X/TikTok refresh ended with an unknown outcome and the
--   OAUTH_REFRESH_OUTCOME_UNKNOWN_* write to last_error_code failed, the recovery
--   state was kept only in process memory (unpersistedRotatingUnknownOutcomes).
--   After a cold start, or on another instance, that state was gone and the old
--   refresh token could be sent again.
--
-- Decision: no schema change is needed. The existing column
--   social_accounts.last_error_code (text, nullable) is used as a WRITE-AHEAD marker.
--
--   a. Before calling the provider for a rotating-token account, the worker writes
--        last_error_code = 'OAUTH_REFRESH_OUTCOME_UNKNOWN_INTENT_' || <unix seconds, base36>
--      with a fenced PATCH (refresh_lease_token when the lease RPC exists, otherwise
--      updated_at compare-and-swap). If this write is not confirmed, the provider is
--      NOT called (error OAUTH_REFRESH_INTENT_NOT_RECORDED).
--   b. On success the token write sets last_error_code = null.
--   c. On an unknown outcome the specific code replaces the intent. If that write
--      fails, the intent stays in the DB, so the state is still durable.
--   d. If the process is killed mid-call, the intent stays in the DB.
--   e. A later run re-reads the row. An intent younger than 90 seconds means a
--      refresh is probably still in flight: skip (OAUTH_REFRESH_IN_PROGRESS).
--      An older intent, or any OAUTH_REFRESH_OUTCOME_UNKNOWN* code, counts as a prior
--      unknown outcome: at most one bounded recovery check, then
--      OAUTH_REFRESH_ROTATION_AMBIGUOUS_EXHAUSTED.
--   f. Pre-connect failures (DNS, refused, unreachable) mean the token was not sent;
--      the previous code is restored.
--
-- Why the lease is still needed:
--   The write-ahead marker makes recovery state durable. Cross-instance exclusion
--   without the lease relies on the updated_at CAS of the intent write. That held in
--   the local tests below, but PostgREST timestamp equality across instances was
--   only exercised through a psql adapter, not real PostgREST. The lease RPC remains
--   the intended cross-instance lock.
--
-- Side effects / limits:
--   - last_error_code is returned to the account owner by social-account-manager,
--     so the intent code is briefly visible during a refresh.
--   - The intent write changes updated_at; the later token write uses the updated_at
--     returned by the intent write for the fallback CAS.
--   - A lost rotated refresh token still cannot be recovered through any provider
--     API. The marker only prevents repeated blind resends.
--
-- Local test (2026-12-21): isolated local PostgreSQL 17.12, unix socket, port 55439,
--   throwaway database gb23_coldstart, minimal social_accounts copy, this proposal's
--   lease functions applied locally. Real separate Node processes were used as
--   instances / cold starts. Result: 19/19 checks passed (see progress log).
-- =============================================================================
