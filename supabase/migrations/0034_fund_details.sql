-- Fund details Yahoo doesn't give (management fee, MER when Yahoo has none, country mix, what a
-- fund holds, distribution frequency...), one row per fund. Filled by the fund readers every two
-- weeks (the 1st and 15th), when a fund is added (a fund page finds a gap, a member asks, or the
-- admin adds it), or by hand; each value set carries its source and date. Only the server reads
-- and writes it: fund pages get it through the app's own API.
--
-- To undo:
--   select cron.unschedule('fund-details');
--   drop table if exists public.fund_details;

create table if not exists public.fund_details (
  symbol text primary key check (symbol ~ '^[A-Z0-9][A-Z0-9.\-^=]{0,19}$'),
  -- The values: managementFeePct, merPct, dividendFrequency, underlyingEtfs, holdings,
  -- countryAllocation, sectorAllocation, holdingsCount, inceptionDate, ...
  data jsonb not null default '{}'::jsonb,
  status text not null default 'waiting'
    check (status in ('ok', 'waiting', 'partial', 'failed', 'no_reader')),
  -- The fund company, and the page or file the values are read from
  issuer text,
  source_url text,
  source_label text,
  -- The date the fund company gives for the values ("as of")
  source_date date,
  -- Which values could not be read, for 'partial' and 'failed'
  missing text[] not null default '{}',
  last_error text,
  checked_at timestamptz,
  updated_at timestamptz,
  updated_by text check (updated_by in ('job', 'manual', 'copied')),
  -- Members who asked for the details, to be told when they are in
  asked_by uuid[] not null default '{}',
  created_at timestamptz not null default now()
);

alter table public.fund_details enable row level security;
revoke all on public.fund_details from anon, authenticated;
grant select, insert, update, delete on public.fund_details to service_role;

-- Every two weeks: the 1st and 15th at 7:00 UTC (2 a.m. in Toronto in winter, 3 a.m. in summer)
select cron.schedule('fund-details', '0 7 1,15 * *', $$select private.call_app('/api/cron/fund-details')$$);
