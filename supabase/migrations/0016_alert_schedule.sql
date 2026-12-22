-- The low-cash warning goes out at a time each member chooses, so it is checked every 15 minutes;
-- the admin sets the default time for members who did not choose one. The Admin page also shows
-- when each scheduled call last ran.

-- App-wide choices, read and written only by the server with the service role.
create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;
grant select, insert, update, delete on public.app_settings to service_role;

-- Each scheduled call with its last run, for the Admin page. Only the service role may call it.
create or replace function public.scheduled_jobs_status()
returns table (
  jobname text,
  schedule text,
  active boolean,
  last_run timestamptz,
  last_status text
)
language sql
security definer
set search_path = ''
as $$
  select j.jobname::text, j.schedule::text, j.active, d.start_time, d.status::text
  from cron.job j
  left join lateral (
    select r.start_time, r.status
    from cron.job_run_details r
    where r.jobid = j.jobid
    order by r.start_time desc
    limit 1
  ) d on true
  order by j.jobid;
$$;
revoke all on function public.scheduled_jobs_status() from public, anon, authenticated;
grant execute on function public.scheduled_jobs_status() to service_role;

-- The app sends each member's warning in the quarter hour they chose, on market days only.
select cron.schedule('low-cash', '*/15 * * * *', $$select private.call_app('/api/cron/low-cash')$$);
