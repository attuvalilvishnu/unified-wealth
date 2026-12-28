-- What the user owes: a car loan to start with. Typed in, or read from a lender's statement or app
-- screenshot on the device (only the figures read are kept, never the file).
create table if not exists public.liabilities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null default 'car_loan' check (kind in ('car_loan')),
  name text not null check (char_length(name) between 1 and 80),
  lender text check (lender is null or char_length(lender) <= 80),
  balance numeric(14,2) not null check (balance >= 0),
  original_amount numeric(14,2) check (original_amount is null or original_amount >= 0),
  interest_rate numeric(6,3) check (interest_rate is null or (interest_rate >= 0 and interest_rate <= 100)),
  payment numeric(14,2) check (payment is null or payment >= 0),
  payment_frequency text not null default 'monthly'
    check (payment_frequency in ('weekly', 'biweekly', 'semimonthly', 'monthly')),
  start_date date,
  end_date date,
  -- The next payment's day, from which the later ones follow; and the loan's term in months
  next_payment_date date,
  term_months integer check (term_months is null or (term_months > 0 and term_months <= 600)),
  as_of date not null default current_date,
  source text not null default 'manual' check (source in ('manual', 'statement', 'screenshot')),
  currency text not null default 'CAD' check (currency in ('CAD', 'USD')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_liabilities_user on public.liabilities (user_id);

alter table public.liabilities enable row level security;

drop policy if exists "liabilities_select_own" on public.liabilities;
create policy "liabilities_select_own"
  on public.liabilities
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "liabilities_insert_own" on public.liabilities;
create policy "liabilities_insert_own"
  on public.liabilities
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "liabilities_update_own" on public.liabilities;
create policy "liabilities_update_own"
  on public.liabilities
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "liabilities_delete_own" on public.liabilities;
create policy "liabilities_delete_own"
  on public.liabilities
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

grant select, insert, update, delete on table public.liabilities to authenticated;
