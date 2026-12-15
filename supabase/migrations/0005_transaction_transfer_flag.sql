alter table public.transactions
  add column if not exists is_transfer_excluded boolean not null default false;
