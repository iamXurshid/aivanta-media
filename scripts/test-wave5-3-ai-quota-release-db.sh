#!/usr/bin/env bash
# Wave 5.3 local SQL test runner. Uses ONLY a throwaway local PostgreSQL database.
set -euo pipefail
cd "$(dirname "$0")/.."
DB=wave53_quota_test
P() { sudo -n -u postgres psql -X -q -v ON_ERROR_STOP=1 "$@"; }
P -d postgres -c "drop database if exists $DB" >/dev/null
P -d postgres -c "create database $DB" >/dev/null
STUBS=/workspace/wave5-3-ai-quota-logs/stubs.sql
cat > "$STUBS" <<'SQL'
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
create schema if not exists auth; create schema if not exists extensions; create schema if not exists storage;
grant usage on schema auth, storage, extensions to anon, authenticated, service_role;
create table if not exists auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}'::jsonb, created_at timestamptz default now());
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create table if not exists storage.buckets (id text primary key, name text not null, owner uuid, public boolean default false, file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now(), updated_at timestamptz default now());
create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, owner uuid, metadata jsonb, created_at timestamptz default now(), updated_at timestamptz default now());
alter table storage.objects enable row level security;
alter table storage.buckets enable row level security;
create or replace function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'),1)-1] $$;
SQL
P -d "$DB" -f "$STUBS" >/dev/null
rm -f "$STUBS"
for f in supabase_schema.sql video_pipeline_schema.sql video_platform_tokens.sql admin_setup.sql article-views-schema.sql follower-submissions-schema.sql rss_monitor_schema.sql; do
  P -d "$DB" -f "$f" >/dev/null 2>/dev/null
done
n=0
for f in supabase/migrations/*.sql; do
  case "$f" in *20261229090000_release_monthly_ai_requests.sql) continue;; esac
  P -d "$DB" -f "$f" >/dev/null 2>/dev/null
  n=$((n+1))
done
echo "Applied $n repo migrations (excluding the Wave 5.3 migration) to local throwaway DB $DB"
P -d "$DB" <<'SQL'
insert into auth.users(id,email) values ('00000000-0000-4000-8000-000000000001','qa@local.test');
insert into public.workspaces(id,name,slug) values ('00000000-0000-4000-8000-0000000000aa','QA','qa-wave53');
update public.workspace_subscriptions set plan_id='starter', status='active' where workspace_id='00000000-0000-4000-8000-0000000000aa';
SQL
sudo -n -u postgres psql -X -v ON_ERROR_STOP=1 -d "$DB" -f scripts/test-wave5-3-ai-quota-release.sql 2>&1 | grep -E 'PASS|FAIL|ERROR|===|ALL SQL'

echo "=== Phase 6: concurrent double release (two sessions)"
WS=00000000-0000-4000-8000-0000000000aa
sudo -n -u postgres psql -X -q -d "$DB" -c "select public.aivanta_reserve_usage('$WS','monthly_ai_requests',1,'w53:concurrent:01')" >/dev/null
sudo -n -u postgres psql -X -q -At -d "$DB" -c "begin; select public.aivanta_release_usage('$WS','monthly_ai_requests','w53:concurrent:01'); select pg_sleep(3); commit;" > /tmp/w53_c1.txt &
sleep 1
sudo -n -u postgres psql -X -q -At -d "$DB" -c "select public.aivanta_release_usage('$WS','monthly_ai_requests','w53:concurrent:01');" > /tmp/w53_c2.txt
wait
echo "session1: $(tr '\n' ' ' < /tmp/w53_c1.txt)"
echo "session2: $(cat /tmp/w53_c2.txt)"
left=$(sudo -n -u postgres psql -X -At -d "$DB" -c "select count(*) from public.workspace_usage_events where reference_key='w53:concurrent:01'")
echo "rows left: $left"
if grep -q '"released": true' /tmp/w53_c1.txt && grep -q '"released": false' /tmp/w53_c2.txt && [ "$left" = "0" ]; then echo "PASS: concurrent double release removed the reservation exactly once"; else echo "FAIL: concurrent double release"; exit 1; fi
P -d postgres -c "drop database if exists $DB" >/dev/null
echo "Dropped local throwaway DB $DB"
