-- Stage 7: user reports, moderation queue and account blocks.
create table if not exists public.social_reports (
 id uuid primary key default gen_random_uuid(),
 reporter_id uuid not null references auth.users(id) on delete cascade,
 target_type text not null check(target_type in ('post','user','comment')),
 target_id uuid not null,
 reason text not null check(char_length(reason) between 3 and 80),
 details text not null default '' check(char_length(details)<=1000),
 status text not null default 'open' check(status in ('open','reviewing','actioned','dismissed')),
 reviewed_by uuid references auth.users(id) on delete set null,
 reviewed_at timestamptz,
 created_at timestamptz not null default now(),
 unique(reporter_id,target_type,target_id)
);
create index if not exists social_reports_queue_idx on public.social_reports(status,created_at asc);
create table if not exists public.social_user_blocks (
 blocker_id uuid not null references auth.users(id) on delete cascade,
 blocked_id uuid not null references auth.users(id) on delete cascade,
 created_at timestamptz not null default now(),
 primary key(blocker_id,blocked_id),
 check(blocker_id<>blocked_id)
);
create index if not exists social_user_blocks_blocked_idx on public.social_user_blocks(blocked_id);
alter table public.social_reports enable row level security;
alter table public.social_user_blocks enable row level security;
revoke all on public.social_reports,public.social_user_blocks from anon,authenticated;
grant all on public.social_reports,public.social_user_blocks to service_role;
