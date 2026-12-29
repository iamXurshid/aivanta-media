-- Wave 5.3 SQL test for monthly_ai_requests release. LOCAL THROWAWAY DATABASE ONLY.
\set ON_ERROR_STOP on
\set ws '''00000000-0000-4000-8000-0000000000aa'''

create or replace function pg_temp.used(p_metric text) returns integer language sql as $$
  select coalesce(sum(units),0)::integer from public.workspace_usage_events e
  join public.workspace_subscriptions s on s.workspace_id = e.workspace_id
  where e.workspace_id = '00000000-0000-4000-8000-0000000000aa' and e.metric = p_metric and e.created_at >= s.current_period_start
$$;
create or replace function pg_temp.check(p_cond boolean, p_msg text) returns void language plpgsql as $$
begin
  if p_cond is distinct from true then raise exception 'FAIL: %', p_msg; end if;
  raise notice 'PASS: %', p_msg;
end $$;

create temp table fn_before as
select prosecdef, proconfig, proacl::text as acl, pg_get_function_identity_arguments(p.oid) as args, pg_get_function_result(p.oid) as result
from pg_proc p where p.oid = 'public.aivanta_release_usage(uuid,text,text)'::regprocedure;

\echo === Phase 0: before migration (legacy behavior)
select pg_temp.check(public.aivanta_reserve_usage(:ws,'monthly_ai_requests',1,'w53:legacy:ai:0001')->>'ok' = 'true', 'reserve monthly_ai_requests');
select pg_temp.check(public.aivanta_release_usage(:ws,'monthly_ai_requests','w53:legacy:ai:0001') = '{"ok": false, "reason": "invalid_request"}'::jsonb, 'legacy release of monthly_ai_requests returns invalid_request');
select pg_temp.check(pg_temp.used('monthly_ai_requests') = 1, 'legacy: AI request stays consumed');
delete from public.workspace_usage_events where workspace_id = :ws;

\echo === Apply migration 20261229090000
\i supabase/migrations/20261229090000_release_monthly_ai_requests.sql

create temp table fn_after as
select prosecdef, proconfig, proacl::text as acl, pg_get_function_identity_arguments(p.oid) as args, pg_get_function_result(p.oid) as result
from pg_proc p where p.oid = 'public.aivanta_release_usage(uuid,text,text)'::regprocedure;
select pg_temp.check((select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and proname='aivanta_release_usage') = 1, 'exactly one aivanta_release_usage overload');
select pg_temp.check((select row(prosecdef, proconfig, args, result)::text from fn_after) = (select row(prosecdef, proconfig, args, result)::text from fn_before), 'SECURITY DEFINER, search_path, signature and result type unchanged');
select pg_temp.check((select acl from fn_after) = (select acl from fn_before), 'function ACL unchanged: ' || (select acl from fn_after));
select pg_temp.check(not has_function_privilege('anon','public.aivanta_release_usage(uuid,text,text)','EXECUTE') and not has_function_privilege('authenticated','public.aivanta_release_usage(uuid,text,text)','EXECUTE') and has_function_privilege('service_role','public.aivanta_release_usage(uuid,text,text)','EXECUTE'), 'anon/authenticated cannot execute, service_role can');

\echo === Phase 1: reserve then release monthly_ai_requests
select pg_temp.check(public.aivanta_reserve_usage(:ws,'monthly_ai_requests',1,'w53:fixed:ai:0001')->>'ok' = 'true', 'reserve monthly_ai_requests');
select pg_temp.check(pg_temp.used('monthly_ai_requests') = 1, 'usage is 1 after reserve');
select pg_temp.check(public.aivanta_release_usage(:ws,'monthly_ai_requests','w53:fixed:ai:0001') = '{"ok": true, "units": 1, "released": true}'::jsonb, 'release returns released=true');
select pg_temp.check(pg_temp.used('monthly_ai_requests') = 0, 'quota returned after release');

\echo === Phase 2: double release is a no-op
select pg_temp.check(public.aivanta_release_usage(:ws,'monthly_ai_requests','w53:fixed:ai:0001') = '{"ok": true, "released": false, "reason": "reservation_not_found"}'::jsonb, 'second release is a no-op');
select pg_temp.check(pg_temp.used('monthly_ai_requests') = 0, 'usage stays 0 after double release');
select public.aivanta_reserve_usage(:ws,'monthly_ai_requests',1,'w53:fixed:ai:0002');
select public.aivanta_reserve_usage(:ws,'monthly_ai_requests',1,'w53:fixed:ai:0003');
select public.aivanta_release_usage(:ws,'monthly_ai_requests','w53:fixed:ai:0002');
select pg_temp.check(pg_temp.used('monthly_ai_requests') = 1 and exists(select 1 from public.workspace_usage_events where reference_key='w53:fixed:ai:0003'), 'release removes only the matching reference_key');
select pg_temp.check(public.aivanta_release_usage('00000000-0000-4000-8000-0000000000bb','monthly_ai_requests','w53:fixed:ai:0003')->>'reason' = 'subscription_not_found', 'unknown workspace rejected');
select pg_temp.check(pg_temp.used('monthly_ai_requests') = 1, 'other workspace release did not remove reservation');
delete from public.workspace_usage_events where workspace_id = :ws;

\echo === Phase 3: other kinds unchanged
select pg_temp.check(public.aivanta_reserve_usage(:ws,'monthly_videos',1,'w53:video:0001')->>'ok'='true', 'reserve monthly_videos');
select pg_temp.check(public.aivanta_release_usage(:ws,'monthly_videos','w53:video:0001')->>'released'='true', 'release monthly_videos');
select pg_temp.check(public.aivanta_release_usage(:ws,'monthly_videos','w53:video:0001')->>'released'='false', 'double release monthly_videos no-op');
select pg_temp.check(public.aivanta_reserve_usage(:ws,'monthly_images',1,'w53:image:0001')->>'ok'='true', 'reserve monthly_images');
select pg_temp.check(public.aivanta_release_usage(:ws,'monthly_images','w53:image:0001')->>'released'='true', 'release monthly_images');
select pg_temp.check(public.aivanta_reserve_usage(:ws,'monthly_stories',1,'w53:story:0001')->>'ok'='true', 'reserve monthly_stories');
select pg_temp.check(public.aivanta_release_usage(:ws,'monthly_stories','w53:story:0001')->>'released'='true', 'release monthly_stories');
select pg_temp.check(public.aivanta_reserve_usage(:ws,'brands',1,'w53:brand:0001')->>'ok'='true', 'reserve brands');
select pg_temp.check(public.aivanta_release_usage(:ws,'brands','w53:brand:0001')->>'released'='true', 'release brands');
select pg_temp.check(public.aivanta_release_usage(:ws,'unknown_metric','w53:unknown:0001')->>'reason'='invalid_request', 'unknown metric still invalid_request');
select pg_temp.check(public.aivanta_release_usage(:ws,'monthly_ai_requests','short')->>'reason'='invalid_request', 'short reference key still invalid_request');
select pg_temp.check(public.aivanta_release_usage(null,'monthly_ai_requests','w53:null:00001')->>'reason'='invalid_request', 'null workspace still invalid_request');
select pg_temp.check(pg_temp.used('monthly_videos') + pg_temp.used('monthly_images') + pg_temp.used('monthly_stories') + pg_temp.used('brands') = 0, 'other kinds fully released');

\echo === Phase 4: quota exhaustion then release frees a slot
do $$
declare i integer; r jsonb;
begin
  for i in 1..100 loop
    r := public.aivanta_reserve_usage('00000000-0000-4000-8000-0000000000aa','monthly_ai_requests',1,'w53:fill:' || lpad(i::text, 4, '0'));
    if r->>'ok' <> 'true' then raise exception 'FAIL: fill reserve % failed: %', i, r; end if;
  end loop;
  r := public.aivanta_reserve_usage('00000000-0000-4000-8000-0000000000aa','monthly_ai_requests',1,'w53:fill:0101');
  if r->>'reason' <> 'limit_exceeded' then raise exception 'FAIL: expected limit_exceeded, got %', r; end if;
  r := public.aivanta_release_usage('00000000-0000-4000-8000-0000000000aa','monthly_ai_requests','w53:fill:0001');
  if r->>'released' <> 'true' then raise exception 'FAIL: release failed %', r; end if;
  r := public.aivanta_reserve_usage('00000000-0000-4000-8000-0000000000aa','monthly_ai_requests',1,'w53:fill:0101');
  if r->>'ok' <> 'true' then raise exception 'FAIL: slot not freed: %', r; end if;
  raise notice 'PASS: starter limit 100 enforced; releasing one AI request frees exactly one slot';
end $$;
delete from public.workspace_usage_events where workspace_id = :ws;

\echo === Phase 5: rollback restores old behavior
\i supabase/rollback/rollback_20261229090000_release_monthly_ai_requests.sql
create temp table fn_rolled as
select prosecdef, proconfig, proacl::text as acl, pg_get_function_identity_arguments(p.oid) as args, pg_get_function_result(p.oid) as result
from pg_proc p where p.oid = 'public.aivanta_release_usage(uuid,text,text)'::regprocedure;
select pg_temp.check((select row(prosecdef, proconfig, acl, args, result)::text from fn_rolled) = (select row(prosecdef, proconfig, acl, args, result)::text from fn_before), 'rollback keeps SECURITY DEFINER, search_path, ACL and signature');
select pg_temp.check(public.aivanta_reserve_usage(:ws,'monthly_ai_requests',1,'w53:rollback:ai:01')->>'ok'='true', 'reserve after rollback');
select pg_temp.check(public.aivanta_release_usage(:ws,'monthly_ai_requests','w53:rollback:ai:01') = '{"ok": false, "reason": "invalid_request"}'::jsonb, 'rollback: monthly_ai_requests release returns invalid_request again');
select pg_temp.check(pg_temp.used('monthly_ai_requests') = 1, 'rollback: AI request stays consumed');
select public.aivanta_reserve_usage(:ws,'monthly_images',1,'w53:rollback:img:1');
select pg_temp.check(public.aivanta_release_usage(:ws,'monthly_images','w53:rollback:img:1')->>'released'='true', 'rollback: monthly_images release still works');

\echo === Re-apply migration and confirm release works again
\i supabase/migrations/20261229090000_release_monthly_ai_requests.sql
select pg_temp.check(public.aivanta_release_usage(:ws,'monthly_ai_requests','w53:rollback:ai:01')->>'released'='true', 're-applied migration releases monthly_ai_requests');
\echo ALL SQL CHECKS DONE
