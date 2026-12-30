-- Paper trading's own record of its scheduled runs, for the trial reviews: one row each time a
-- paper-trading job ran in the app (when it started and finished, its HTTP status, whether it
-- ran, was outside its hours or failed, and what it reported: alerts sent, days saved, and any
-- problems such as prices that could not be read or arrival times not kept). Only the service
-- role reads or writes it: there are no policies for members. Rows are kept 120 days.
--
-- Also a read-only view of the database scheduler's history for the same jobs, for the service
-- role only, so the export can show when each job was triggered.
--
-- Bar arrivals (migration 0031) are kept 60 days instead of 35, so a trial of 30 trading days
-- (about 42 calendar days) can still be exported whole on its last day.
--
-- Rollback:
--   select cron.schedule('paper-bar-arrivals-cleanup', '15 6 * * *',
--     $$delete from public.paper_bar_arrivals where bar_timestamp < now() - interval '35 days'$$);
--   select cron.unschedule('paper-job-runs-cleanup');
--   drop function if exists public.paper_cron_history(timestamptz);
--   drop table if exists public.paper_job_runs;

create table if not exists public.paper_job_runs (
  id bigint generated always as identity primary key,
  job text not null check (job in ('swing', 'swing-intraday', 'paper-strategies')),
  started_at timestamptz not null,
  finished_at timestamptz not null,
  http_status integer not null,
  outcome text not null check (outcome in ('ok', 'skipped', 'failed')),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists paper_job_runs_started_at on public.paper_job_runs (started_at);

alter table public.paper_job_runs enable row level security;

-- The scheduler's runs of the paper-trading jobs since a moment: when each was triggered and
-- whether the trigger itself went through (the app's result is in paper_job_runs)
create or replace function public.paper_cron_history(since timestamptz)
returns table (jobname text, status text, start_time timestamptz, end_time timestamptz)
language sql
security definer
set search_path = ''
stable
as $$
  select j.jobname::text, d.status::text, d.start_time, d.end_time
  from cron.job_run_details d
  join cron.job j on j.jobid = d.jobid
  where j.jobname in (
      'swing-intraday', 'paper-strategies', 'swing-paper-winter', 'swing-paper-summer',
      'paper-bar-arrivals-cleanup', 'paper-job-runs-cleanup'
    )
    and d.start_time >= since
  order by d.start_time;
$$;

revoke all on function public.paper_cron_history(timestamptz) from public, anon, authenticated;
grant execute on function public.paper_cron_history(timestamptz) to service_role;

-- Daily at 6:25 AM UTC: rows older than 120 days go
select cron.schedule(
  'paper-job-runs-cleanup',
  '25 6 * * *',
  $$delete from public.paper_job_runs where started_at < now() - interval '120 days'$$
);

-- Bar arrivals: kept 60 days (scheduling under the same name replaces the job of migration 0031)
select cron.schedule(
  'paper-bar-arrivals-cleanup',
  '15 6 * * *',
  $$delete from public.paper_bar_arrivals where bar_timestamp < now() - interval '60 days'$$
);
