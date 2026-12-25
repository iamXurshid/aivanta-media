-- Full final-render cost coverage.
-- Rates are intentionally unseeded and must be verified against the actual
-- ElevenLabs account and GitHub Actions billing plan before enabling paid work.
create table if not exists public.elevenlabs_tts_cost_rates (
  model text not null,
  output_format text not null,
  usd_per_1000_characters numeric(14,8) not null
    check (usd_per_1000_characters > 0 and usd_per_1000_characters <= 1000),
  billing_basis text not null check (char_length(trim(billing_basis)) >= 5),
  source_reference text,
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (model, output_format)
);
alter table public.elevenlabs_tts_cost_rates enable row level security;
revoke all on public.elevenlabs_tts_cost_rates from anon, authenticated;
grant select, insert, update, delete on public.elevenlabs_tts_cost_rates to service_role;

create or replace function public.aivanta_get_elevenlabs_tts_rate(
  p_model text,
  p_output_format text
) returns jsonb
language sql
security definer
set search_path = ''
as $fn$
  select jsonb_build_object(
    'model',r.model,'output_format',r.output_format,
    'usd_per_1000_characters',r.usd_per_1000_characters,
    'billing_basis',r.billing_basis,'source_reference',r.source_reference
  )
  from public.elevenlabs_tts_cost_rates r
  where r.model=p_model and r.output_format=p_output_format and r.enabled
  limit 1;
$fn$;
revoke all on function public.aivanta_get_elevenlabs_tts_rate(text,text) from public, anon, authenticated;
grant execute on function public.aivanta_get_elevenlabs_tts_rate(text,text) to service_role;

-- GitHub Actions runner pricing is account/plan dependent. A zero USD rate is
-- valid when the runner minutes are covered by a verified included allowance.
-- The runtime multiplier must be based on measured worker benchmarks.
create table if not exists public.video_render_cost_rates (
  runner_label text not null,
  render_mode text not null check (render_mode in ('preview','final')),
  usd_per_runner_minute numeric(14,8) not null
    check (usd_per_runner_minute >= 0 and usd_per_runner_minute <= 100),
  estimated_runner_minutes_per_output_minute numeric(10,4) not null
    check (estimated_runner_minutes_per_output_minute > 0 and estimated_runner_minutes_per_output_minute <= 120),
  billing_basis text not null check (char_length(trim(billing_basis)) >= 5),
  source_reference text,
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (runner_label, render_mode)
);
alter table public.video_render_cost_rates enable row level security;
revoke all on public.video_render_cost_rates from anon, authenticated;
grant select, insert, update, delete on public.video_render_cost_rates to service_role;

create or replace function public.aivanta_get_video_render_rate(
  p_runner_label text,
  p_render_mode text
) returns jsonb
language sql
security definer
set search_path = ''
as $fn$
  select jsonb_build_object(
    'runner_label',r.runner_label,'render_mode',r.render_mode,
    'usd_per_runner_minute',r.usd_per_runner_minute,
    'estimated_runner_minutes_per_output_minute',r.estimated_runner_minutes_per_output_minute,
    'billing_basis',r.billing_basis,'source_reference',r.source_reference
  )
  from public.video_render_cost_rates r
  where r.runner_label=p_runner_label and r.render_mode=p_render_mode and r.enabled
  limit 1;
$fn$;
revoke all on function public.aivanta_get_video_render_rate(text,text) from public, anon, authenticated;
grant execute on function public.aivanta_get_video_render_rate(text,text) to service_role;
