-- Paper trading by rules: when the app first observed each completed 5-minute bar in a price
-- read (the app's observation time, not the provider's publication time), so a live paper buy
-- fills at the first bar starting strictly after its signal was actually processed, never
-- earlier. Times are UTC. A row, once written, never changes (first_seen_at is the first sighting
-- only); rows are kept 35 days. No existing table is changed.
--
-- Rollback:
--   select cron.unschedule('paper-bar-arrivals-cleanup');
--   drop table if exists public.paper_bar_arrivals;
--   drop function if exists private.paper_bar_arrivals_frozen();

create table if not exists public.paper_bar_arrivals (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  strategy text not null check (strategy in ('intraday-v1', 'intraday-v2')),
  symbol text not null,
  -- The bar's start
  bar_timestamp timestamptz not null,
  -- The moment the app first observed the completed bar (every bar of one read gets that read's time)
  first_seen_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (user_id, strategy, symbol, bar_timestamp)
);

alter table public.paper_bar_arrivals enable row level security;

drop policy if exists "Own bar arrivals: read" on public.paper_bar_arrivals;
create policy "Own bar arrivals: read" on public.paper_bar_arrivals
  for select using (auth.uid() = user_id);
drop policy if exists "Own bar arrivals: add" on public.paper_bar_arrivals;
create policy "Own bar arrivals: add" on public.paper_bar_arrivals
  for insert with check (auth.uid() = user_id);

-- A sighting is never rewritten, by anyone (the service role included)
create schema if not exists private;
create or replace function private.paper_bar_arrivals_frozen()
returns trigger
language plpgsql
as $$
begin
  raise exception 'paper_bar_arrivals rows never change';
end;
$$;

drop trigger if exists paper_bar_arrivals_frozen on public.paper_bar_arrivals;
create trigger paper_bar_arrivals_frozen
  before update on public.paper_bar_arrivals
  for each row execute function private.paper_bar_arrivals_frozen();

-- Daily at 6:15 AM UTC: rows older than 35 days go (at least 30 days are always kept)
select cron.schedule(
  'paper-bar-arrivals-cleanup',
  '15 6 * * *',
  $$delete from public.paper_bar_arrivals where bar_timestamp < now() - interval '35 days'$$
);
