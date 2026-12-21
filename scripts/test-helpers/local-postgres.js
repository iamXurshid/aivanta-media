"use strict";
// Shared helper for tests that need an ISOLATED LOCAL PostgreSQL.
// Never connects to Supabase or any remote database. Resolution order:
//   1. AIVANTA_TEST_PGHOST (+ AIVANTA_TEST_PGPORT, AIVANTA_TEST_PGUSER): explicit local server,
//      e.g. the PostgreSQL service container in GitHub Actions. Host must be local.
//   2. The existing isolated local cluster on unix socket /workspace/gb23-lease-pg port 55439, if it answers.
//   3. A throwaway cluster started with initdb/pg_ctl from a local PostgreSQL bin directory
//      (AIVANTA_TEST_PGBIN, /usr/lib/postgresql/*/bin, or PATH), unix socket only.
//   4. Otherwise: returns { available: false }. Callers must report SKIPPED and exit non-zero.
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

function findBin(name) {
  const dirs = [];
  if (process.env.AIVANTA_TEST_PGBIN) dirs.push(process.env.AIVANTA_TEST_PGBIN);
  try {
    for (const v of fs.readdirSync("/usr/lib/postgresql").sort().reverse()) dirs.push(path.join("/usr/lib/postgresql", v, "bin"));
  } catch {}
  for (const d of (process.env.PATH || "").split(path.delimiter)) if (d) dirs.push(d);
  for (const d of dirs) {
    const p = path.join(d, name);
    try { fs.accessSync(p, fs.constants.X_OK); return p; } catch {}
  }
  return null;
}

function isLocalHost(host) {
  return host.startsWith("/") || ["localhost", "127.0.0.1", "::1", "postgres"].includes(host);
}

function tryConnect(psql, conn) {
  const r = spawnSync(psql, [...conn, "-d", "postgres", "-X", "-qAt", "-c", "select 1"], { encoding: "utf8", timeout: 10000 });
  return r.status === 0 && String(r.stdout).trim() === "1";
}

function resolveLocalPostgres() {
  const psql = findBin("psql");
  if (!psql) return { available: false, reason: "psql client not found" };

  const envHost = process.env.AIVANTA_TEST_PGHOST;
  if (envHost) {
    if (!isLocalHost(envHost)) return { available: false, reason: "AIVANTA_TEST_PGHOST is not a local host; refusing remote database" };
    const conn = ["-h", envHost, "-p", process.env.AIVANTA_TEST_PGPORT || "5432", "-U", process.env.AIVANTA_TEST_PGUSER || "postgres"];
    if (!tryConnect(psql, conn)) return { available: false, reason: "configured local PostgreSQL did not answer" };
    return { available: true, psql, conn, source: "AIVANTA_TEST_PGHOST", stop() {} };
  }

  const existing = ["-h", "/workspace/gb23-lease-pg", "-p", "55439", "-U", "postgres"];
  if (fs.existsSync("/workspace/gb23-lease-pg") && tryConnect(psql, existing)) {
    return { available: true, psql, conn: existing, source: "existing isolated local cluster (socket 55439)", stop() {} };
  }

  const initdb = findBin("initdb");
  const pgctl = findBin("pg_ctl");
  if (!initdb || !pgctl) return { available: false, reason: "no local PostgreSQL answered and initdb/pg_ctl not found" };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aivanta-test-pg-"));
  const data = path.join(dir, "data");
  const port = String(55000 + Math.floor(Math.random() * 900));
  const init = spawnSync(initdb, ["-D", data, "-U", "postgres", "--auth=trust", "-E", "UTF8"], { encoding: "utf8" });
  if (init.status !== 0) return { available: false, reason: "initdb failed: " + String(init.stderr).slice(-200) };
  const start = spawnSync(pgctl, ["-D", data, "-o", "-p " + port + " -k " + dir + " -c listen_addresses=''", "-l", path.join(dir, "log"), "-w", "start"], { encoding: "utf8" });
  if (start.status !== 0) return { available: false, reason: "pg_ctl start failed: " + String(start.stderr).slice(-200) };
  return {
    available: true, psql, conn: ["-h", dir, "-p", port, "-U", "postgres"], source: "throwaway local cluster started by the test",
    stop() {
      spawnSync(pgctl, ["-D", data, "-m", "fast", "-w", "stop"], { encoding: "utf8" });
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
}


// Minimal copy of the social_accounts columns used by the refresh code, plus the
// lease functions from docs/proposals/scheduled-dispatch-idempotency-proposal.sql
// (test fixture only; nothing here touches Supabase).
const SCHEMA_SQL = `
do $r$ begin
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
end $r$;
create extension if not exists pgcrypto;
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key);
create table if not exists public.workspace_clients (id uuid primary key default gen_random_uuid());
create table if not exists public.social_accounts (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.workspace_clients(id) on delete cascade,
  platform text not null,
  access_token_ciphertext text not null,
  refresh_token_ciphertext text,
  token_expires_at timestamptz,
  status text not null default 'connected',
  last_error_code text,
  updated_at timestamptz not null default now(),
  auth_method text not null default 'oauth',
  refresh_lease_token uuid,
  refresh_lease_expires_at timestamptz,
  refresh_expires_at timestamptz,
  constraint social_accounts_status_check check (status = any (array['connected','expiring','reauthorization_required','disconnected','error']))
);
create table if not exists public.gb23_provider_calls (
  id serial primary key, provider text, sent_refresh text, mode text, pid integer, at timestamptz default now()
);
create table if not exists public.gb23_provider_state (
  provider text primary key, active_refresh text, rotations integer default 0
);
insert into public.gb23_provider_state(provider, active_refresh, rotations) values ('x', 'x-refresh-v1', 0), ('tiktok', 'tiktok-refresh-v1', 0)
  on conflict (provider) do nothing;

create or replace function public.aivanta_claim_account_refresh(p_account_id uuid, p_lease_seconds integer default 60, p_expected_access_ciphertext text default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $f$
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
$f$;

create or replace function public.aivanta_release_account_refresh(p_account_id uuid, p_lease_token uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $f$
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
$f$;
`;

function createThrowawayDatabase(pg, name, extraSql = "") {
  if (!/^[a-z0-9_]+$/.test(name)) throw new Error("bad database name");
  const admin = [...pg.conn, "-d", "postgres", "-X", "-q", "-v", "ON_ERROR_STOP=1"];
  execFileSync(pg.psql, [...admin, "-c", "drop database if exists " + name], { encoding: "utf8" });
  execFileSync(pg.psql, [...admin, "-c", "create database " + name], { encoding: "utf8" });
  execFileSync(pg.psql, [...pg.conn, "-d", name, "-X", "-q", "-v", "ON_ERROR_STOP=1"], { encoding: "utf8", input: SCHEMA_SQL + "\n" + extraSql });
  return {
    name,
    sql(q) { return execFileSync(pg.psql, [...pg.conn, "-d", name, "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8" }).trim(); },
    sqlFile(file) { return execFileSync(pg.psql, [...pg.conn, "-d", name, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-f", file], { encoding: "utf8" }); },
    drop() { try { execFileSync(pg.psql, [...admin, "-c", "drop database if exists " + name], { encoding: "utf8" }); } catch {} }
  };
}

module.exports = { resolveLocalPostgres, findBin, createThrowawayDatabase, SCHEMA_SQL };
