alter table public.investment_accounts
  add column if not exists nickname text,
  add column if not exists masked_account_number text;
