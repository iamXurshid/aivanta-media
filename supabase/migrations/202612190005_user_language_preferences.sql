-- Store each authenticated user's interface language across devices.
create table if not exists public.aivanta_user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  locale text not null default 'uz' check (locale in ('uz', 'en', 'ru')),
  updated_at timestamptz not null default now()
);

alter table public.aivanta_user_preferences enable row level security;

drop policy if exists "users manage their own AIVANTA preferences" on public.aivanta_user_preferences;
create policy "users manage their own AIVANTA preferences"
  on public.aivanta_user_preferences
  for all
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

grant select, insert, update on public.aivanta_user_preferences to authenticated;
