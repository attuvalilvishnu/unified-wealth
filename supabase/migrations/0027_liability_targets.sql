-- A loan's payoff target and the extra payments made on it, to track the target year by year.
-- target: null, or { date, setOn, mode ('each' | 'lump'), extraEach, lumpNow, startBalance,
--   years: [{ year, extra, endBalance }] } as worked out on the day it was set.
-- extra_payments: [{ amount, paidOn }] for each payment made on top of the regular ones.
alter table public.liabilities
  add column if not exists target jsonb,
  add column if not exists extra_payments jsonb not null default '[]'::jsonb;

alter table public.liabilities
  drop constraint if exists liabilities_target_object,
  add constraint liabilities_target_object
    check (target is null or jsonb_typeof(target) = 'object'),
  drop constraint if exists liabilities_extra_payments_array,
  add constraint liabilities_extra_payments_array
    check (jsonb_typeof(extra_payments) = 'array' and jsonb_array_length(extra_payments) <= 1000);
