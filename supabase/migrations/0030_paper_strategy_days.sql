-- Paper trading by rules, version 2: each finished day of an intraday run (V1 and V2), with its
-- value and trades, so a run's record outlives Yahoo's 60 days of 5-minute prices and a day once
-- saved never changes. Rows are the member's own; the app's alert job saves them too.

create table if not exists public.paper_strategy_days (
  user_id uuid not null references auth.users (id) on delete cascade,
  strategy text not null
    check (strategy in ('intraday-v1', 'intraday-v2', 'swing-v2a', 'swing-v2b', 'swing-v2c')),
  -- The run's start, exactly as saved with the member's choices
  run_start text not null,
  day date not null,
  equity numeric,
  return_pct numeric not null,
  trades jsonb not null default '[]'::jsonb,
  saved_at timestamptz not null default now(),
  primary key (user_id, strategy, run_start, day)
);

alter table public.paper_strategy_days enable row level security;

drop policy if exists "Own paper days: read" on public.paper_strategy_days;
create policy "Own paper days: read" on public.paper_strategy_days
  for select using (auth.uid() = user_id);
drop policy if exists "Own paper days: add" on public.paper_strategy_days;
create policy "Own paper days: add" on public.paper_strategy_days
  for insert with check (auth.uid() = user_id);
drop policy if exists "Own paper days: remove" on public.paper_strategy_days;
create policy "Own paper days: remove" on public.paper_strategy_days
  for delete using (auth.uid() = user_id);

-- Every 5 minutes, Monday to Friday, 8 AM to 5:55 PM in New York (UTC, summer and winter): the
-- V2 strategies' alerts and saving finished intraday days. The app does nothing outside the
-- session.
select cron.schedule('paper-strategies', '*/5 13-21 * * 1-5', $$select private.call_app('/api/cron/strategies')$$);
