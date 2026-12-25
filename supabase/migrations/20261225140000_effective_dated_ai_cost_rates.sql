-- Immutable, UTC-effective provider and media rate history.
-- Windows are [effective_from, effective_until): start inclusive, end exclusive.
-- The exclusion constraints prevent overlapping versions even under concurrent writes.
create schema if not exists extensions;
create extension if not exists btree_gist with schema extensions;
alter extension btree_gist set schema extensions;

alter table public.ai_provider_model_rates
  add column if not exists id uuid not null default gen_random_uuid(),
  add column if not exists effective_from timestamptz not null default now(),
  add column if not exists effective_until timestamptz;
alter table public.ai_provider_model_rates drop constraint if exists ai_provider_model_rates_pkey;
alter table public.ai_provider_model_rates add constraint ai_provider_model_rates_pkey primary key (id);
alter table public.ai_provider_model_rates add constraint ai_provider_model_rates_valid_window
  check (effective_until is null or effective_until > effective_from);
alter table public.ai_provider_model_rates add constraint ai_provider_model_rates_no_overlap
  exclude using gist (provider with =, model with =,
    (tstzrange(effective_from,effective_until,'[)')) with &&);

alter table public.elevenlabs_video_cost_rates
  add column if not exists id uuid not null default gen_random_uuid(),
  add column if not exists effective_from timestamptz not null default now(),
  add column if not exists effective_until timestamptz;
alter table public.elevenlabs_video_cost_rates drop constraint if exists elevenlabs_video_cost_rates_pkey;
alter table public.elevenlabs_video_cost_rates add constraint elevenlabs_video_cost_rates_pkey primary key (id);
alter table public.elevenlabs_video_cost_rates add constraint elevenlabs_video_cost_rates_valid_window
  check (effective_until is null or effective_until > effective_from);
alter table public.elevenlabs_video_cost_rates add constraint elevenlabs_video_cost_rates_no_overlap
  exclude using gist (model with =, resolution with =, duration_secs with =, generate_audio with =,
    (tstzrange(effective_from,effective_until,'[)')) with &&);

alter table public.elevenlabs_tts_cost_rates
  add column if not exists id uuid not null default gen_random_uuid(),
  add column if not exists effective_from timestamptz not null default now(),
  add column if not exists effective_until timestamptz;
alter table public.elevenlabs_tts_cost_rates drop constraint if exists elevenlabs_tts_cost_rates_pkey;
alter table public.elevenlabs_tts_cost_rates add constraint elevenlabs_tts_cost_rates_pkey primary key (id);
alter table public.elevenlabs_tts_cost_rates add constraint elevenlabs_tts_cost_rates_valid_window
  check (effective_until is null or effective_until > effective_from);
alter table public.elevenlabs_tts_cost_rates add constraint elevenlabs_tts_cost_rates_no_overlap
  exclude using gist (model with =, output_format with =,
    (tstzrange(effective_from,effective_until,'[)')) with &&);

alter table public.video_render_cost_rates
  add column if not exists id uuid not null default gen_random_uuid(),
  add column if not exists effective_from timestamptz not null default now(),
  add column if not exists effective_until timestamptz;
alter table public.video_render_cost_rates drop constraint if exists video_render_cost_rates_pkey;
alter table public.video_render_cost_rates add constraint video_render_cost_rates_pkey primary key (id);
alter table public.video_render_cost_rates add constraint video_render_cost_rates_valid_window
  check (effective_until is null or effective_until > effective_from);
alter table public.video_render_cost_rates add constraint video_render_cost_rates_no_overlap
  exclude using gist (runner_label with =, render_mode with =,
    (tstzrange(effective_from,effective_until,'[)')) with &&);

-- Atomic version insertion: close the currently open version and add the next one.
create or replace function public.aivanta_save_ai_provider_rate(
  p_provider text,p_model text,p_input numeric,p_output numeric,p_max_output integer,
  p_enabled boolean,p_effective_from timestamptz
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_provider || ':' || p_model,0));
  if p_effective_from is null then raise exception 'effective_from_required'; end if;
  update public.ai_provider_model_rates set effective_until=p_effective_from,updated_at=now()
   where provider=p_provider and model=p_model and effective_until is null and effective_from<p_effective_from;
  insert into public.ai_provider_model_rates(provider,model,input_cost_per_1m_usd,output_cost_per_1m_usd,
    max_output_tokens,enabled,effective_from)
  values(p_provider,p_model,p_input,p_output,p_max_output,p_enabled,p_effective_from)
  returning id into v_id;
  return (select to_jsonb(r) from public.ai_provider_model_rates r where r.id=v_id);
end $$;

create or replace function public.aivanta_save_elevenlabs_video_rate(
  p_model text,p_resolution text,p_duration integer,p_audio boolean,p_estimated_usd numeric,
  p_basis text,p_source text,p_enabled boolean,p_effective_from timestamptz
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_key text := p_model || ':' || p_resolution || ':' || p_duration::text || ':' || p_audio::text;
begin
  perform pg_advisory_xact_lock(hashtextextended(v_key,0));
  if p_effective_from is null then raise exception 'effective_from_required'; end if;
  update public.elevenlabs_video_cost_rates set effective_until=p_effective_from,updated_at=now()
   where model=p_model and resolution=p_resolution and duration_secs=p_duration and generate_audio=p_audio
     and effective_until is null and effective_from<p_effective_from;
  insert into public.elevenlabs_video_cost_rates(model,resolution,duration_secs,generate_audio,estimated_usd,
    billing_basis,source_reference,enabled,effective_from)
  values(p_model,p_resolution,p_duration,p_audio,p_estimated_usd,p_basis,p_source,p_enabled,p_effective_from)
  returning id into v_id;
  return (select to_jsonb(r) from public.elevenlabs_video_cost_rates r where r.id=v_id);
end $$;

create or replace function public.aivanta_save_elevenlabs_tts_rate(
  p_model text,p_format text,p_rate numeric,p_basis text,p_source text,p_enabled boolean,p_effective_from timestamptz
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_model || ':' || p_format,0));
  if p_effective_from is null then raise exception 'effective_from_required'; end if;
  update public.elevenlabs_tts_cost_rates set effective_until=p_effective_from,updated_at=now()
   where model=p_model and output_format=p_format and effective_until is null and effective_from<p_effective_from;
  insert into public.elevenlabs_tts_cost_rates(model,output_format,usd_per_1000_characters,billing_basis,
    source_reference,enabled,effective_from)
  values(p_model,p_format,p_rate,p_basis,p_source,p_enabled,p_effective_from)
  returning id into v_id;
  return (select to_jsonb(r) from public.elevenlabs_tts_cost_rates r where r.id=v_id);
end $$;

create or replace function public.aivanta_save_video_render_rate(
  p_runner text,p_mode text,p_usd numeric,p_factor numeric,p_basis text,p_source text,
  p_enabled boolean,p_effective_from timestamptz
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_runner || ':' || p_mode,0));
  if p_effective_from is null then raise exception 'effective_from_required'; end if;
  update public.video_render_cost_rates set effective_until=p_effective_from,updated_at=now()
   where runner_label=p_runner and render_mode=p_mode and effective_until is null and effective_from<p_effective_from;
  insert into public.video_render_cost_rates(runner_label,render_mode,usd_per_runner_minute,
    estimated_runner_minutes_per_output_minute,billing_basis,source_reference,enabled,effective_from)
  values(p_runner,p_mode,p_usd,p_factor,p_basis,p_source,p_enabled,p_effective_from)
  returning id into v_id;
  return (select to_jsonb(r) from public.video_render_cost_rates r where r.id=v_id);
end $$;

-- All writes are server-admin/service-role only.
revoke all on function public.aivanta_save_ai_provider_rate(text,text,numeric,numeric,integer,boolean,timestamptz) from public,anon,authenticated;
revoke all on function public.aivanta_save_elevenlabs_video_rate(text,text,integer,boolean,numeric,text,text,boolean,timestamptz) from public,anon,authenticated;
revoke all on function public.aivanta_save_elevenlabs_tts_rate(text,text,numeric,text,text,boolean,timestamptz) from public,anon,authenticated;
revoke all on function public.aivanta_save_video_render_rate(text,text,numeric,numeric,text,text,boolean,timestamptz) from public,anon,authenticated;
grant execute on function public.aivanta_save_ai_provider_rate(text,text,numeric,numeric,integer,boolean,timestamptz) to service_role;
grant execute on function public.aivanta_save_elevenlabs_video_rate(text,text,integer,boolean,numeric,text,text,boolean,timestamptz) to service_role;
grant execute on function public.aivanta_save_elevenlabs_tts_rate(text,text,numeric,text,text,boolean,timestamptz) to service_role;
grant execute on function public.aivanta_save_video_render_rate(text,text,numeric,numeric,text,text,boolean,timestamptz) to service_role;

-- Runtime lookup functions only return exactly one enabled rate whose UTC window is active.
create or replace function public.aivanta_get_ai_provider_rate(p_provider text,p_model text)
returns jsonb language sql security definer set search_path = '' as $$
  select case when count(*)=1 then (jsonb_agg(jsonb_build_object(
    'provider',r.provider,'model',r.model,'input_cost_per_1m_usd',r.input_cost_per_1m_usd,
    'output_cost_per_1m_usd',r.output_cost_per_1m_usd,'max_output_tokens',r.max_output_tokens,
    'rate_id',r.id,'effective_from',r.effective_from,'effective_until',r.effective_until
  ))->0) else null end
  from public.ai_provider_model_rates r
  where r.provider=p_provider and r.model=p_model and r.enabled
    and r.effective_from <= now() and (r.effective_until is null or now()<r.effective_until)
$$;

create or replace function public.aivanta_get_elevenlabs_video_rate(
 p_model text,p_resolution text,p_duration_secs integer,p_generate_audio boolean)
returns jsonb language sql security definer set search_path = '' as $$
  select case when count(*)=1 then (jsonb_agg(jsonb_build_object(
    'model',r.model,'resolution',r.resolution,'duration_secs',r.duration_secs,
    'generate_audio',r.generate_audio,'estimated_usd',r.estimated_usd,
    'billing_basis',r.billing_basis,'source_reference',r.source_reference,
    'rate_id',r.id,'effective_from',r.effective_from,'effective_until',r.effective_until
  ))->0) else null end
  from public.elevenlabs_video_cost_rates r
  where r.model=p_model and r.resolution=p_resolution and r.duration_secs=p_duration_secs
    and r.generate_audio=p_generate_audio and r.enabled
    and r.effective_from<=now() and (r.effective_until is null or now()<r.effective_until)
$$;

create or replace function public.aivanta_get_elevenlabs_tts_rate(p_model text,p_output_format text)
returns jsonb language sql security definer set search_path = '' as $$
  select case when count(*)=1 then (jsonb_agg(jsonb_build_object(
    'model',r.model,'output_format',r.output_format,'usd_per_1000_characters',r.usd_per_1000_characters,
    'billing_basis',r.billing_basis,'source_reference',r.source_reference,
    'rate_id',r.id,'effective_from',r.effective_from,'effective_until',r.effective_until
  ))->0) else null end
  from public.elevenlabs_tts_cost_rates r
  where r.model=p_model and r.output_format=p_output_format and r.enabled
    and r.effective_from<=now() and (r.effective_until is null or now()<r.effective_until)
$$;

create or replace function public.aivanta_get_video_render_rate(p_runner_label text,p_render_mode text)
returns jsonb language sql security definer set search_path = '' as $$
  select case when count(*)=1 then (jsonb_agg(jsonb_build_object(
    'runner_label',r.runner_label,'render_mode',r.render_mode,
    'usd_per_runner_minute',r.usd_per_runner_minute,
    'estimated_runner_minutes_per_output_minute',r.estimated_runner_minutes_per_output_minute,
    'billing_basis',r.billing_basis,'source_reference',r.source_reference,
    'rate_id',r.id,'effective_from',r.effective_from,'effective_until',r.effective_until
  ))->0) else null end
  from public.video_render_cost_rates r
  where r.runner_label=p_runner_label and r.render_mode=p_render_mode and r.enabled
    and r.effective_from<=now() and (r.effective_until is null or now()<r.effective_until)
$$;

revoke all on function public.aivanta_get_ai_provider_rate(text,text) from public,anon,authenticated;
revoke all on function public.aivanta_get_elevenlabs_video_rate(text,text,integer,boolean) from public,anon,authenticated;
revoke all on function public.aivanta_get_elevenlabs_tts_rate(text,text) from public,anon,authenticated;
revoke all on function public.aivanta_get_video_render_rate(text,text) from public,anon,authenticated;
grant execute on function public.aivanta_get_ai_provider_rate(text,text) to service_role;
grant execute on function public.aivanta_get_elevenlabs_video_rate(text,text,integer,boolean) to service_role;
grant execute on function public.aivanta_get_elevenlabs_tts_rate(text,text) to service_role;
grant execute on function public.aivanta_get_video_render_rate(text,text) to service_role;
