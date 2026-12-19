-- Stage 8: creator recommendation controls and auditable monetization preferences.
create table if not exists public.social_creator_preferences (
 user_id uuid primary key references auth.users(id) on delete cascade,
 personalized_feed_enabled boolean not null default true,
 preferred_formats text[] not null default array['text','photo','reel','video','article']::text[],
 muted_topics text[] not null default '{}'::text[],
 updated_at timestamptz not null default now(),
 constraint social_preferred_formats_check check(preferred_formats <@ array['text','photo','reel','video','article']::text[]),
 constraint social_muted_topics_limit check(cardinality(muted_topics)<=30)
);
alter table public.social_creator_preferences enable row level security;
drop policy if exists "creators manage own preferences" on public.social_creator_preferences;
create policy "creators manage own preferences" on public.social_creator_preferences for all to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
grant select,insert,update on public.social_creator_preferences to authenticated;
