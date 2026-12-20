-- Add broker-reported return fields to investment accounts
ALTER TABLE public.investment_accounts
  ADD COLUMN IF NOT EXISTS broker_all_time_return_pct numeric(12, 6),
  ADD COLUMN IF NOT EXISTS broker_return_as_of timestamptz;