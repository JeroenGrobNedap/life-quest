-- Life Quest: run this once in Supabase → SQL Editor → New query → Run.
-- Creates one row per user holding all their Life Quest data.

create table if not exists public.life_quest (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- Logged-in users may use the table (this project does not grant access automatically).
grant select, insert, update on public.life_quest to authenticated;

-- Row-level security: every user can only see and change their own row.
alter table public.life_quest enable row level security;

drop policy if exists "read own data" on public.life_quest;
create policy "read own data" on public.life_quest
  for select using (auth.uid() = user_id);

drop policy if exists "insert own data" on public.life_quest;
create policy "insert own data" on public.life_quest
  for insert with check (auth.uid() = user_id);

drop policy if exists "update own data" on public.life_quest;
create policy "update own data" on public.life_quest
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
