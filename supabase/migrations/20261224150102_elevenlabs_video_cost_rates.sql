-- ElevenLabs video cost estimates are configured per exact generation tuple.
-- The amount is an administrator-verified conservative USD estimate based on the
-- actual provider workspace plan / credit conversion and the provider's displayed
-- credit charge. No default rates are seeded; missing tuples fail closed.
create table if not exists public.elevenlabs_video_cost_rates (
  model text not null,
  resolution text not null check (resolution in ('480p','720p','1080p','4k')),
  duration_secs integer not null check (duration_secs between 1 and 60),
  generate_audio boolean not null,
  estimated_usd numeric(14,8) not null check (estimated_usd > 0 and estimated_usd <= 100),
  billing_basis text not null check (char_length(trim(billing_basis)) >= 5),
  source_reference text,
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (model,resolution,duration_secs,generate_audio)
);
alter table public.elevenlabs_video_cost_rates enable row level security;
revoke all on public.elevenlabs_video_cost_rates from anon, authenticated;
grant select, insert, update, delete on public.elevenlabs_video_cost_rates to service_role;

create or replace function public.aivanta_get_elevenlabs_video_rate(
  p_model text,
  p_resolution text,
  p_duration_secs integer,
  p_generate_audio boolean
) returns jsonb
language sql
security definer
set search_path = ''
as $fn$
  select jsonb_build_object(
    'model',r.model,'resolution',r.resolution,'duration_secs',r.duration_secs,
    'generate_audio',r.generate_audio,'estimated_usd',r.estimated_usd,
    'billing_basis',r.billing_basis,'source_reference',r.source_reference
  )
  from public.elevenlabs_video_cost_rates r
  where r.model=p_model and r.resolution=p_resolution
    and r.duration_secs=p_duration_secs and r.generate_audio=p_generate_audio
    and r.enabled
  limit 1;
$fn$;
revoke all on function public.aivanta_get_elevenlabs_video_rate(text,text,integer,boolean) from public, anon, authenticated;
grant execute on function public.aivanta_get_elevenlabs_video_rate(text,text,integer,boolean) to service_role;

-- Only a provider-confirmed terminal ElevenLabs failure may release an uncertain
-- accepted generation. Generic release remains limited to reserved (pre-dispatch) rows.
create or replace function public.aivanta_release_confirmed_elevenlabs_video_cost(
  p_workspace_id uuid,
  p_reference_key text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare changed integer;
begin
  update public.workspace_ai_cost_events
     set status='released',error_code='ELEVENLABS_CONFIRMED_TERMINAL_FAILURE',updated_at=now()
   where workspace_id=p_workspace_id and reference_key=p_reference_key
     and provider='elevenlabs' and status='uncertain'
     and error_code = 'ELEVENLABS_CHARGE_AWAITING_VERIFICATION';
  get diagnostics changed = row_count;
  return jsonb_build_object('ok',changed=1,'released',changed=1);
end;
$$;
revoke all on function public.aivanta_release_confirmed_elevenlabs_video_cost(uuid,text) from public, anon, authenticated;
grant execute on function public.aivanta_release_confirmed_elevenlabs_video_cost(uuid,text) to service_role;
