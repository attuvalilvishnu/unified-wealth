create table if not exists public.contribution_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  account_type text not null check (account_type in ('TFSA', 'FHSA', 'RRSP', 'RESP')),
  tax_year integer not null check (tax_year between 1990 and 2100),
  amount numeric(14,2) not null check (amount >= 0),
  withdrawals numeric(14,2) not null default 0 check (withdrawals >= 0),
  currency text not null default 'CAD' check (currency in ('CAD', 'USD')),
  mode text not null default 'additive' check (mode in ('override', 'additive')),
  source text not null default 'manual' check (source in ('manual', 'csv', 'cra_pdf', 'cra_text')),
  institution text,
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_contribution_entries_user_type_year
  on public.contribution_entries (user_id, account_type, tax_year);

alter table public.contribution_entries enable row level security;

drop policy if exists "contribution_entries_select_own" on public.contribution_entries;
create policy "contribution_entries_select_own"
  on public.contribution_entries
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "contribution_entries_insert_own" on public.contribution_entries;
create policy "contribution_entries_insert_own"
  on public.contribution_entries
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "contribution_entries_update_own" on public.contribution_entries;
create policy "contribution_entries_update_own"
  on public.contribution_entries
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "contribution_entries_delete_own" on public.contribution_entries;
create policy "contribution_entries_delete_own"
  on public.contribution_entries
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

grant select, insert, update, delete on table public.contribution_entries to authenticated;
