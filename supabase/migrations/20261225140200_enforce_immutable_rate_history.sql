-- Enforce append-only rate history. The only permitted mutation is closing
-- one open-ended version once; price fields and deleted history are immutable.
create or replace function public.aivanta_guard_rate_history_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'rate_history_is_immutable';
  end if;

  if (to_jsonb(new) - 'effective_until' - 'updated_at')
       is distinct from
     (to_jsonb(old) - 'effective_until' - 'updated_at') then
    raise exception 'rate_history_is_immutable';
  end if;

  if old.effective_until is not null
     or new.effective_until is null
     or new.effective_until <= old.effective_from then
    raise exception 'rate_version_can_only_be_closed_once';
  end if;

  return new;
end;
$$;

revoke all on function public.aivanta_guard_rate_history_immutable() from public, anon, authenticated, service_role;

drop trigger if exists ai_provider_model_rates_immutable on public.ai_provider_model_rates;
create trigger ai_provider_model_rates_immutable before update or delete on public.ai_provider_model_rates
for each row execute function public.aivanta_guard_rate_history_immutable();

drop trigger if exists elevenlabs_video_cost_rates_immutable on public.elevenlabs_video_cost_rates;
create trigger elevenlabs_video_cost_rates_immutable before update or delete on public.elevenlabs_video_cost_rates
for each row execute function public.aivanta_guard_rate_history_immutable();

drop trigger if exists elevenlabs_tts_cost_rates_immutable on public.elevenlabs_tts_cost_rates;
create trigger elevenlabs_tts_cost_rates_immutable before update or delete on public.elevenlabs_tts_cost_rates
for each row execute function public.aivanta_guard_rate_history_immutable();

drop trigger if exists video_render_cost_rates_immutable on public.video_render_cost_rates;
create trigger video_render_cost_rates_immutable before update or delete on public.video_render_cost_rates
for each row execute function public.aivanta_guard_rate_history_immutable();
