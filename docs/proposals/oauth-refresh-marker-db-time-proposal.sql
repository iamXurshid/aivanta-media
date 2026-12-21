-- =============================================================================
-- PROPOSAL ONLY - DO NOT APPLY AUTOMATICALLY.
-- Status: draft SQL proposal for review. NOT applied to production or test Supabase.
-- Kept outside supabase/migrations/ so no migration run can pick it up.
-- Added 2026-12-21 after a779b1b. No production code calls these functions.
--
-- Question: can the 90-second in-flight window of the X/TikTok write-ahead marker
-- be controlled by DB server time instead of each instance clock?
--
-- Current implementation (netlify/functions/_shared/oauth-token-refresh.js):
--   - The writer stores 'OAUTH_REFRESH_OUTCOME_UNKNOWN_INTENT_' || base36(unix seconds)
--     using its own Date.now().
--   - The reader compares that timestamp with its own Date.now().
--   - Both sides therefore depend on instance clocks.
--
-- Is social_accounts.updated_at DB time? NO, not safely.
--   - The refresh code writes updated_at = new Date().toISOString() (instance clock).
--   - supabase/migrations has BEFORE UPDATE triggers that set updated_at = now() only
--     for social_profiles and social_posts (202612160004). No such trigger exists for
--     social_accounts in the migrations. So updated_at on social_accounts is the
--     writer's clock, and it is also the fallback CAS fence value, so it must not be
--     repurposed.
--   - The PostgREST HTTP Date header is not DB time and rest() does not expose headers.
--
-- Conclusion: DB server time needs SQL (a function). Proposed below. Until such a
-- function is reviewed and applied, production code keeps the instance-clock window,
-- and clock skew is NOT solved.
--
-- Design:
--   1. aivanta_write_rotating_refresh_intent: writes the intent marker with the
--      timestamp taken from DB now(), fenced by lease token or updated_at CAS, and
--      returns the updated row (for the later CAS).
--   2. aivanta_rotating_refresh_intent_state: returns 'none' | 'in_flight' | 'stale'
--      by comparing the stored DB timestamp with DB now(). Also returns 'in_flight'
--      while a lease is held and unexpired (lease expiry already uses DB now()).
--   The stored format stays the same, so existing readers keep working. A DB-time
--   writer plus an instance-clock reader would still be exposed to reader skew, so
--   both functions must be used together.
--
-- Local test: isolated local PostgreSQL only (scripts/test-oauth-marker-db-time-proposal.js).
-- =============================================================================

create or replace function public.aivanta_write_rotating_refresh_intent(
  p_account_id uuid,
  p_lease_token uuid default null,
  p_expected_updated_at timestamptz default null
) returns setof public.social_accounts
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_code text;
  v_secs bigint := floor(extract(epoch from now()))::bigint;
begin
  -- base36 of DB unix seconds, same encoding as the application writes today.
  v_code := 'OAUTH_REFRESH_OUTCOME_UNKNOWN_INTENT_' || public.aivanta_to_base36(v_secs);
  return query
  update public.social_accounts s
     set last_error_code = v_code,
         updated_at = now()
   where s.id = p_account_id
     and s.status = 'connected'
     and (
       (p_lease_token is not null and s.refresh_lease_token = p_lease_token and s.refresh_lease_expires_at >= now())
       or (p_lease_token is null and p_expected_updated_at is not null and s.updated_at = p_expected_updated_at)
     )
  returning s.*;
end;
$$;

create or replace function public.aivanta_to_base36(p_value bigint)
returns text language plpgsql immutable set search_path = public, pg_temp as $$
declare
  v_digits text := '0123456789abcdefghijklmnopqrstuvwxyz';
  v_out text := '';
  v bigint := p_value;
begin
  if v = 0 then return '0'; end if;
  while v > 0 loop
    v_out := substr(v_digits, (v % 36)::int + 1, 1) || v_out;
    v := v / 36;
  end loop;
  return v_out;
end;
$$;

create or replace function public.aivanta_rotating_refresh_intent_state(
  p_account_id uuid,
  p_window_seconds integer default 90
) returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_code text;
  v_lease_token uuid;
  v_lease_until timestamptz;
  v_secs bigint;
  v_age double precision;
begin
  select last_error_code, refresh_lease_token, refresh_lease_expires_at
    into v_code, v_lease_token, v_lease_until
    from public.social_accounts where id = p_account_id;
  if v_code is null or v_code not like 'OAUTH_REFRESH_OUTCOME_UNKNOWN_INTENT_%' then
    return 'none';
  end if;
  if v_lease_token is not null and v_lease_until is not null and v_lease_until >= now() then
    return 'in_flight';
  end if;
  v_secs := public.aivanta_from_base36(substr(v_code, length('OAUTH_REFRESH_OUTCOME_UNKNOWN_INTENT_') + 1));
  if v_secs is null then
    return 'stale';
  end if;
  v_age := extract(epoch from now()) - v_secs;
  -- A timestamp in the future relative to DB time can only come from an older
  -- instance-clock writer; treat it as in flight rather than stale.
  if v_age < p_window_seconds then
    return 'in_flight';
  end if;
  return 'stale';
end;
$$;

create or replace function public.aivanta_from_base36(p_text text)
returns bigint language plpgsql immutable set search_path = public, pg_temp as $$
declare
  v_digits text := '0123456789abcdefghijklmnopqrstuvwxyz';
  v bigint := 0;
  i integer;
  d integer;
begin
  if p_text is null or p_text !~ '^[0-9a-z]+$' then return null; end if;
  for i in 1..length(p_text) loop
    d := strpos(v_digits, substr(p_text, i, 1)) - 1;
    v := v * 36 + d;
  end loop;
  return v;
end;
$$;

revoke all on function public.aivanta_write_rotating_refresh_intent(uuid, uuid, timestamptz) from public;
revoke all on function public.aivanta_rotating_refresh_intent_state(uuid, integer) from public;
-- Grants intentionally left for review (service_role only if ever applied).
