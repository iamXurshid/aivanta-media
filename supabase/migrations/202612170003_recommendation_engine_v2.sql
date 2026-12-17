-- AIVANTA Recommendation Engine v2: privacy-scoped first-party engagement signals.
create table if not exists public.social_recommendation_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  post_id uuid not null references public.social_posts(id) on delete cascade,
  event_type text not null check (event_type in ('impression','view_3s','watch_25','watch_50','watch_95','like','comment','share','save','skip','hide')),
  watch_ms integer not null default 0 check (watch_ms between 0 and 3600000),
  created_at timestamptz not null default now()
);

create index if not exists social_recommendation_user_recent_idx
  on public.social_recommendation_events (user_id, created_at desc);
create index if not exists social_recommendation_post_idx
  on public.social_recommendation_events (post_id, event_type, created_at desc);

alter table public.social_recommendation_events enable row level security;
drop policy if exists "users read their own recommendation events" on public.social_recommendation_events;
create policy "users read their own recommendation events"
  on public.social_recommendation_events for select to authenticated
  using (user_id = auth.uid());
drop policy if exists "users write their own recommendation events" on public.social_recommendation_events;
create policy "users write their own recommendation events"
  on public.social_recommendation_events for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.social_posts p
      where p.id = post_id and p.status = 'published'
    )
  );

grant select, insert on public.social_recommendation_events to authenticated;
grant usage, select on sequence public.social_recommendation_events_id_seq to authenticated;
