-- People who want a paid plan before online payment opens.
-- Written and read only by the server; browsers have no access to the table.
create table if not exists public.plan_waitlist (
  id uuid primary key default gen_random_uuid(),
  email text not null check (char_length(email) between 5 and 254),
  plan_id text not null check (plan_id in ('starter','growth','business')),
  locale text not null default 'uz' check (locale in ('uz','ru','en')),
  created_at timestamptz not null default now()
);
create unique index if not exists plan_waitlist_email_plan_key on public.plan_waitlist (lower(email), plan_id);
create index if not exists plan_waitlist_created_at_idx on public.plan_waitlist (created_at desc);

alter table public.plan_waitlist enable row level security;
revoke all on table public.plan_waitlist from public, anon, authenticated;
grant select, insert, update, delete on table public.plan_waitlist to service_role;
