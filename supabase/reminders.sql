-- Life Quest reminders: run this once in Supabase → SQL Editor → New query → Run.
-- Safe to run again. Do this AFTER deploying the "send-reminders" Edge Function.

-- 1. Devices that want notifications
create table if not exists public.push_subscriptions (
  endpoint     text primary key,
  user_id      uuid not null references auth.users (id) on delete cascade,
  subscription jsonb not null,
  created_at   timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;

drop policy if exists "own subscriptions" on public.push_subscriptions;
create policy "own subscriptions" on public.push_subscriptions
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 2. Which reminders were already sent (so nothing is sent twice)
create table if not exists public.reminder_log (
  user_id uuid not null references auth.users (id) on delete cascade,
  key     text not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, key)
);
alter table public.reminder_log enable row level security; -- only the server uses it

-- 3. Access (this project doesn't grant table access automatically)
grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant select, insert, update, delete on public.push_subscriptions to service_role;
grant select, insert, update, delete on public.reminder_log to service_role;
grant select on public.life_quest to service_role;

-- 4. Run the reminder function every 5 minutes
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select cron.schedule(
  'life-quest-reminders',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := 'https://sfqpisgkruywijwhbzsr.supabase.co/functions/v1/send-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNmcXBpc2drcnV5d2lqd2hienNyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYxMzI3OTEsImV4cCI6MjExMTcwODc5MX0.atYqkjmjyesOGu1YC7xp_rp5_TrbuRtycfed3alMLQo'
    ),
    body := '{}'::jsonb
  );
  $$
);

-- Make the API see the new tables right away
notify pgrst, 'reload schema';

-- Check: this should show one row with active = true
select jobname, schedule, active from cron.job where jobname = 'life-quest-reminders';
