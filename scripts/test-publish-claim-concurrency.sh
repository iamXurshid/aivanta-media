#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

: "${MIGRATION_FILE:?MIGRATION_FILE must point to the production claim migration}"

# Load the authoritative claim function from the production migration. This prevents
# the CI concurrency fixture from drifting away from the SQL deployed to production.
sed -n '/^create or replace function public.aivanta_claim_marketing_publications(/,/^end;$/p' "$MIGRATION_FILE" >"$tmp/claim-function.sql"
printf '$;\\n' >>"$tmp/claim-function.sql"
if ! grep -q '^create or replace function public.aivanta_claim_marketing_publications(' "$tmp/claim-function.sql" || ! grep -q '^end;
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
insert into public.workspace_clients(id,status)
values ('10000000-0000-4000-8000-000000000001','active');
insert into public.social_accounts(id,client_id,platform,external_account_id,account_name,access_token_ciphertext)
values ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','telegram','@ci','CI','not-a-real-credential');
insert into public.marketing_posts(id,client_id,approval_status,status,content)
values
 ('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','approved','approved','A'),
 ('30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','approved','approved','B');
insert into public.marketing_publications(id,post_id,client_id,social_account_id,status,platform)
values
 ('40000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','queued','telegram'),
 ('40000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','queued','telegram');
SQL

claim_query="select (value->>'publication_id') || ':' || (value->>'lease_token') from public.aivanta_claim_marketing_publications(1) as claimed(value)"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -Atc "$claim_query" >"$tmp/a" &
pid_a=$!
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -Atc "$claim_query" >"$tmp/b" &
pid_b=$!
wait "$pid_a"
wait "$pid_b"

cat "$tmp/a" "$tmp/b" | sed '/^$/d' | sort -u >"$tmp/claims"
claim_count="$(wc -l <"$tmp/claims" | tr -d ' ')"
id_count="$(cut -d: -f1 "$tmp/claims" | sort -u | wc -l | tr -d ' ')"
token_count="$(cut -d: -f2 "$tmp/claims" | sort -u | wc -l | tr -d ' ')"
test "$claim_count" -eq 2
test "$id_count" -eq 2
test "$token_count" -eq 2

publishing_count="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -Atc "select count(*) from public.marketing_publications where status='publishing' and lease_token is not null and lease_expires_at > now()")"
started_attempt_count="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -Atc "select count(*) from public.marketing_publication_attempts where outcome='started'")"
test "$publishing_count" -eq 2
test "$started_attempt_count" -eq 2

# Repeat with only one eligible row: exactly one concurrent worker may claim it.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
truncate public.marketing_publication_attempts, public.marketing_publications, public.marketing_posts;
insert into public.marketing_posts(id,client_id,approval_status,status,content)
values ('30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','approved','approved','single');
insert into public.marketing_publications(id,post_id,client_id,social_account_id,status,platform)
values ('40000000-0000-4000-8000-000000000003','30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','queued','telegram');
SQL
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -Atc "$claim_query" >"$tmp/c" &
pid_c=$!
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -Atc "$claim_query" >"$tmp/d" &
pid_d=$!
wait "$pid_c"
wait "$pid_d"
single_count="$(cat "$tmp/c" "$tmp/d" | sed '/^$/d' | wc -l | tr -d ' ')"
test "$single_count" -eq 1

single_publishing_count="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -Atc "select count(*) from public.marketing_publications where status='publishing' and lease_token is not null")"
single_started_attempt_count="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -Atc "select count(*) from public.marketing_publication_attempts where outcome='started'")"
test "$single_publishing_count" -eq 1
test "$single_started_attempt_count" -eq 1

echo "Production RPC snapshot concurrency tests passed (two distinct leases; one-row race claimed exactly once; persisted state and attempts verified)."
 "$tmp/claim-function.sql"; then
  echo "Could not extract aivanta_claim_marketing_publications from $MIGRATION_FILE" >&2
  exit 1
fi
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$tmp/claim-function.sql"

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
insert into public.workspace_clients(id,status)
values ('10000000-0000-4000-8000-000000000001','active');
insert into public.social_accounts(id,client_id,platform,external_account_id,account_name,access_token_ciphertext)
values ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','telegram','@ci','CI','not-a-real-credential');
insert into public.marketing_posts(id,client_id,approval_status,status,content)
values
 ('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','approved','approved','A'),
 ('30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','approved','approved','B');
insert into public.marketing_publications(id,post_id,client_id,social_account_id,status,platform)
values
 ('40000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','queued','telegram'),
 ('40000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','queued','telegram');
SQL

claim_query="select (value->>'publication_id') || ':' || (value->>'lease_token') from public.aivanta_claim_marketing_publications(1) as claimed(value)"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -Atc "$claim_query" >"$tmp/a" &
pid_a=$!
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -Atc "$claim_query" >"$tmp/b" &
pid_b=$!
wait "$pid_a"
wait "$pid_b"

cat "$tmp/a" "$tmp/b" | sed '/^$/d' | sort -u >"$tmp/claims"
claim_count="$(wc -l <"$tmp/claims" | tr -d ' ')"
id_count="$(cut -d: -f1 "$tmp/claims" | sort -u | wc -l | tr -d ' ')"
token_count="$(cut -d: -f2 "$tmp/claims" | sort -u | wc -l | tr -d ' ')"
test "$claim_count" -eq 2
test "$id_count" -eq 2
test "$token_count" -eq 2

publishing_count="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -Atc "select count(*) from public.marketing_publications where status='publishing' and lease_token is not null and lease_expires_at > now()")"
started_attempt_count="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -Atc "select count(*) from public.marketing_publication_attempts where outcome='started'")"
test "$publishing_count" -eq 2
test "$started_attempt_count" -eq 2

# Repeat with only one eligible row: exactly one concurrent worker may claim it.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
truncate public.marketing_publication_attempts, public.marketing_publications, public.marketing_posts;
insert into public.marketing_posts(id,client_id,approval_status,status,content)
values ('30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','approved','approved','single');
insert into public.marketing_publications(id,post_id,client_id,social_account_id,status,platform)
values ('40000000-0000-4000-8000-000000000003','30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','queued','telegram');
SQL
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -Atc "$claim_query" >"$tmp/c" &
pid_c=$!
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -Atc "$claim_query" >"$tmp/d" &
pid_d=$!
wait "$pid_c"
wait "$pid_d"
single_count="$(cat "$tmp/c" "$tmp/d" | sed '/^$/d' | wc -l | tr -d ' ')"
test "$single_count" -eq 1

single_publishing_count="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -Atc "select count(*) from public.marketing_publications where status='publishing' and lease_token is not null")"
single_started_attempt_count="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -Atc "select count(*) from public.marketing_publication_attempts where outcome='started'")"
test "$single_publishing_count" -eq 1
test "$single_started_attempt_count" -eq 1

echo "Production RPC snapshot concurrency tests passed (two distinct leases; one-row race claimed exactly once; persisted state and attempts verified)."
