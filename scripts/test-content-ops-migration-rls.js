"use strict";
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const migPath = path.join(root, "supabase/migrations/20270101000100_content_operations_center.sql");
const rbPath = path.join(root, "supabase/rollback/rollback_20270101000100_content_operations_center.sql");

// Always verify static SQL security invariants even if Postgres binary isn't installed in CI
const migSql = fs.readFileSync(migPath, "utf8");
const rbSql = fs.readFileSync(rbPath, "utf8");
assert.ok(migSql.includes("enable row level security"), "migration must enable RLS");
assert.ok(migSql.includes("revoke all on public.media_folders from public, anon, authenticated"), "media_folders must revoke public/anon/authenticated");
assert.ok(migSql.includes("revoke all on public.content_plans from public, anon, authenticated"), "content_plans must revoke public/anon/authenticated");
assert.ok(migSql.includes("public.aivanta_is_client_member(client_id)"), "RLS policies must enforce client workspace membership");
assert.ok(migSql.includes("foreign key (folder_id, client_id)"), "folder_id FK must enforce same-client isolation");
assert.ok(migSql.includes("foreign key (content_plan_id, client_id)"), "content_plan_id FK must enforce same-client isolation");
assert.ok(rbSql.includes("drop table if exists public.content_plans"), "rollback must drop content_plans");
assert.ok(rbSql.includes("drop table if exists public.media_folders"), "rollback must drop media_folders");

const pgBins = ["/usr/lib/postgresql/17/bin", "/usr/lib/postgresql/16/bin", "/usr/lib/postgresql/15/bin"];
const pgBin = pgBins.find(d => fs.existsSync(path.join(d, "initdb")));
if (!pgBin) {
  console.log("PASS: Static SQL/RLS assertions passed (local Postgres binary not installed; runtime SQL check skipped).");
  process.exit(0);
}

const pgData = fs.mkdtempSync(path.join(os.tmpdir(), "aivanta-pg-coc-"));
const port = String(55400 + Math.floor(Math.random() * 400));
const run = (cmd, args, input) => {
  const res = spawnSync(cmd, args, { input, encoding: "utf8" });
  if (res.status !== 0) {
    throw new Error(`${cmd} ${args.join(" ")} failed (${res.status}):
${res.stdout}
${res.stderr}`);
  }
  return res.stdout;
};

try {
  run(path.join(pgBin, "initdb"), ["-D", pgData, "--auth=trust", "--no-locale", "--encoding=UTF8"]);
  run(path.join(pgBin, "pg_ctl"), ["-D", pgData, "-o", `-p ${port} -k /tmp`, "-l", path.join(pgData, "pg.log"), "start"]);
  const psql = (sql) => run("psql", ["-h", "/tmp", "-p", port, "-d", "postgres", "-v", "ON_ERROR_STOP=1"], sql);
  const psqlFile = (file) => run("psql", ["-h", "/tmp", "-p", port, "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-f", file]);

  // 1. Seed minimal Supabase auth + base AIVANTA schema
  psql(`
    create extension if not exists pgcrypto;
    create schema if not exists auth;
    create table auth.users (id uuid primary key);
    create or replace function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;
    do $$ begin
      if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
      if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
      if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
    end $$;
    grant usage on schema public to anon, authenticated, service_role;

    create table public.workspaces (id uuid primary key default gen_random_uuid(), name text not null);
    create table public.workspace_members (
      workspace_id uuid not null references public.workspaces(id) on delete cascade,
      user_id uuid not null references auth.users(id) on delete cascade,
      role text not null,
      primary key (workspace_id, user_id)
    );
    create table public.workspace_clients (
      id uuid primary key default gen_random_uuid(),
      workspace_id uuid not null references public.workspaces(id) on delete cascade,
      name text not null,
      timezone text not null default 'UTC'
    );
    create or replace function public.aivanta_is_client_member(p_client_id uuid) returns boolean
    language sql security definer stable set search_path = public as $$
      select exists (
        select 1 from public.workspace_clients c
        join public.workspace_members wm on wm.workspace_id = c.workspace_id
        where c.id = p_client_id and wm.user_id = (select auth.uid())
      );
    $$;
    create table public.brand_assets (
      id uuid primary key default gen_random_uuid(),
      client_id uuid not null references public.workspace_clients(id) on delete cascade,
      asset_type text not null default 'other',
      title text not null,
      status text not null default 'approved',
      storage_path text,
      metadata jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now()
    );
    alter table public.brand_assets enable row level security;
    create policy "client members read brand assets" on public.brand_assets
      for select to authenticated using (public.aivanta_is_client_member(client_id));
    grant select on public.brand_assets to authenticated;

    create table public.marketing_posts (
      id uuid primary key default gen_random_uuid(),
      client_id uuid not null references public.workspace_clients(id) on delete cascade,
      title text not null default '',
      content text not null default '',
      media jsonb not null default '[]'::jsonb,
      platform_variants jsonb not null default '{}'::jsonb,
      content_type text not null default 'post',
      status text not null default 'draft' check (status in ('draft','in_review','approved','scheduled','publishing','published','rejected','archived')),
      approval_status text not null default 'pending',
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    alter table public.marketing_posts enable row level security;
    create policy "client members read posts" on public.marketing_posts
      for select to authenticated using (public.aivanta_is_client_member(client_id));
    grant select on public.marketing_posts to authenticated;
  `);

  // 2. Apply migration twice (idempotency)
  psqlFile(migPath);
  psqlFile(migPath);

  // 3. Test two-workspace isolation, cross-workspace FK rejection, and least-privilege grants
  psql(`
    insert into auth.users(id) values
      ('11111111-1111-1111-1111-111111111111'),
      ('22222222-2222-2222-2222-222222222222');
    insert into public.workspaces(id, name) values
      ('aaaa0000-0000-0000-0000-000000000001', 'Workspace A'),
      ('bbbb0000-0000-0000-0000-000000000002', 'Workspace B');
    insert into public.workspace_members(workspace_id, user_id, role) values
      ('aaaa0000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'owner'),
      ('bbbb0000-0000-0000-0000-000000000002', '22222222-2222-2222-2222-222222222222', 'owner');
    insert into public.workspace_clients(id, workspace_id, name, timezone) values
      ('c1110000-0000-0000-0000-000000000001', 'aaaa0000-0000-0000-0000-000000000001', 'Client A', 'Asia/Tashkent'),
      ('c2220000-0000-0000-0000-000000000002', 'bbbb0000-0000-0000-0000-000000000002', 'Client B', 'UTC');

    insert into public.media_folders(id, client_id, name) values
      ('f1110000-0000-0000-0000-000000000001', 'c1110000-0000-0000-0000-000000000001', 'Folder A'),
      ('f2220000-0000-0000-0000-000000000002', 'c2220000-0000-0000-0000-000000000002', 'Folder B');

    insert into public.brand_assets(client_id, title, folder_id, tags, is_favorite, file_size_bytes, mime_type, width, height) values
      ('c1110000-0000-0000-0000-000000000001', 'Asset A', 'f1110000-0000-0000-0000-000000000001', array['promo'], true, 102400, 'image/png', 1080, 1080),
      ('c2220000-0000-0000-0000-000000000002', 'Asset B', 'f2220000-0000-0000-0000-000000000002', array['secret'], false, 204800, 'video/mp4', 1920, 1080);

    insert into public.content_plans(id, client_id, title, period_type, start_date, end_date, goals, status) values
      ('d1110000-0000-0000-0000-000000000001', 'c1110000-0000-0000-0000-000000000001', 'Plan A', 'weekly', '2027-01-04', '2027-01-10', 'Grow IG', 'draft'),
      ('d2220000-0000-0000-0000-000000000002', 'c2220000-0000-0000-0000-000000000002', 'Plan B', 'monthly', '2027-01-01', '2027-01-31', 'Grow YT', 'approved');

    insert into public.marketing_posts(client_id, title, status, scheduled_at, hashtags, target_platforms, content_plan_id) values
      ('c1110000-0000-0000-0000-000000000001', 'Post A', 'in_progress', '2027-01-05 10:00:00+05', array['#aivanta'], array['instagram','telegram'], 'd1110000-0000-0000-0000-000000000001'),
      ('c2220000-0000-0000-0000-000000000002', 'Post B', 'failed', '2027-01-06 10:00:00+00', array['#other'], array['x'], 'd2220000-0000-0000-0000-000000000002');

    -- Cross-workspace FK rejection
    do $$
    begin
      begin
        insert into public.brand_assets(client_id, title, folder_id)
        values ('c1110000-0000-0000-0000-000000000001', 'Cross-WS Leak', 'f2220000-0000-0000-0000-000000000002');
        raise exception 'Expected cross-workspace folder FK violation';
      exception when foreign_key_violation then null;
      end;
      begin
        insert into public.marketing_posts(client_id, title, content_plan_id)
        values ('c1110000-0000-0000-0000-000000000001', 'Cross-WS Plan Leak', 'd2220000-0000-0000-0000-000000000002');
        raise exception 'Expected cross-workspace plan FK violation';
      exception when foreign_key_violation then null;
      end;
    end $$;

    -- RLS as user A
    begin;
    set local role authenticated;
    set local "request.jwt.claim.sub" = '11111111-1111-1111-1111-111111111111';
    do $$
    declare c_f int; c_a int; c_p int; c_m int;
    begin
      select count(*) into c_f from public.media_folders;
      select count(*) into c_a from public.brand_assets;
      select count(*) into c_p from public.content_plans;
      select count(*) into c_m from public.marketing_posts;
      if c_f <> 1 or c_a <> 1 or c_p <> 1 or c_m <> 1 then
        raise exception 'RLS leak for user A: f=%, a=%, p=%, m=%', c_f, c_a, c_p, c_m;
      end if;
      begin
        insert into public.media_folders(client_id, name) values ('c1110000-0000-0000-0000-000000000001', 'Direct Write');
        raise exception 'Expected insufficient_privilege on media_folders insert';
      exception when insufficient_privilege then null;
      end;
      begin
        insert into public.content_plans(client_id, title, start_date, end_date) values ('c1110000-0000-0000-0000-000000000001', 'Direct Plan', '2027-01-01', '2027-01-07');
        raise exception 'Expected insufficient_privilege on content_plans insert';
      exception when insufficient_privilege then null;
      end;
    end $$;
    commit;

    -- RLS as user B
    begin;
    set local role authenticated;
    set local "request.jwt.claim.sub" = '22222222-2222-2222-2222-222222222222';
    do $$
    declare t_name text;
    begin
      select title into t_name from public.content_plans;
      if t_name <> 'Plan B' then raise exception 'User B expected Plan B, got %', t_name; end if;
    end $$;
    commit;

    -- Anon has zero privileges
    begin;
    set local role anon;
    do $$
    begin
      begin
        perform 1 from public.media_folders;
        raise exception 'Expected insufficient_privilege for anon on media_folders';
      exception when insufficient_privilege then null;
      end;
      begin
        perform 1 from public.content_plans;
        raise exception 'Expected insufficient_privilege for anon on content_plans';
      exception when insufficient_privilege then null;
      end;
    end $$;
    commit;
  `);

  // 4. Test rollback script
  psqlFile(rbPath);

  console.log("PASS: Local PostgreSQL 17 migration idempotency, two-workspace RLS isolation, cross-workspace FK guards, least-privilege grants, and rollback all passed.");
} finally {
  spawnSync(path.join(pgBin, "pg_ctl"), ["-D", pgData, "-m", "immediate", "stop"], { stdio: "ignore" });
  fs.rmSync(pgData, { recursive: true, force: true });
}
