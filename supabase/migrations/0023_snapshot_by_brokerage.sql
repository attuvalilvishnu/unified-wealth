-- Each brokerage's part of a day's recorded value, so a brokerage the member hides can be left
-- out of the history from the day this is first recorded:
-- { "<real brokerage name>": { valueCad, valueUsd, investedCad, cashCad, netDepositsCad } }
alter table public.portfolio_snapshots
  add column if not exists by_brokerage jsonb;
