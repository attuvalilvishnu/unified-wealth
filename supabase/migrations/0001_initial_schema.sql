-- UnifiedWealth Initial PostgreSQL Schema & Row Level Security
-- Safe to run on Supabase PostgreSQL 15+

create extension if not exists "pgcrypto";

-- Shared updated_at trigger
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 1. User Profiles
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text,
  preferred_currency text not null default 'CAD' check (preferred_currency in ('CAD', 'USD')),
  theme_preference text not null default 'dark' check (theme_preference in ('dark', 'light')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger set_profiles_updated_at
before update on public.profiles
for each row execute function public.set_updated_at();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'display_name', split_part(coalesce(new.email, ''), '@', 1))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- 2. Brokerage Connections
create table if not exists public.brokerage_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  brokerage_name text not null,
  provider text not null default 'snaptrade' check (provider in ('snaptrade', 'csv', 'manual')),
  external_connection_id text,
  external_authorization_id text,
  connection_status text not null default 'connected'
    check (connection_status in ('connected', 'needs_reauth', 'error', 'disconnected', 'manual')),
  last_error_message text,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_brokerage_conn_external
  on public.brokerage_connections (user_id, external_connection_id)
  where external_connection_id is not null;

create trigger set_brokerage_connections_updated_at
before update on public.brokerage_connections
for each row execute function public.set_updated_at();

-- 3. Investment Accounts
create table if not exists public.investment_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  brokerage_connection_id uuid references public.brokerage_connections(id) on delete set null,
  external_account_id text,
  brokerage_name text not null,
  account_name text not null,
  account_type text not null default 'Investment',
  currency text not null default 'CAD' check (currency in ('CAD', 'USD')),
  cash_balance numeric(18, 4) not null default 0,
  total_balance numeric(18, 4) not null default 0,
  sync_source text not null default 'snaptrade' check (sync_source in ('snaptrade', 'csv', 'manual')),
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_investment_accounts_external
  on public.investment_accounts (user_id, external_account_id)
  where external_account_id is not null;

create index if not exists idx_investment_accounts_user
  on public.investment_accounts (user_id);

create trigger set_investment_accounts_updated_at
before update on public.investment_accounts
for each row execute function public.set_updated_at();

-- 4. Holdings
create table if not exists public.holdings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null references public.investment_accounts(id) on delete cascade,
  ticker text not null,
  security_name text,
  asset_type text not null default 'Other'
    check (asset_type in ('Equity', 'ETF', 'Bond', 'Cash', 'Crypto', 'Real Estate', 'Other')),
  quantity numeric(18, 6) not null default 0,
  average_cost numeric(18, 6),
  cost_basis_reliable boolean not null default false,
  current_price numeric(18, 6),
  currency text not null default 'CAD' check (currency in ('CAD', 'USD')),
  market_value numeric(18, 4),
  source text not null default 'snaptrade' check (source in ('snaptrade', 'csv', 'manual')),
  external_position_id text,
  price_as_of timestamptz,
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_holdings_account_ticker_source
  on public.holdings (account_id, ticker, currency, source);

create index if not exists idx_holdings_user
  on public.holdings (user_id);

create trigger set_holdings_updated_at
before update on public.holdings
for each row execute function public.set_updated_at();

-- 5. Transactions
create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null references public.investment_accounts(id) on delete cascade,
  ticker text,
  transaction_type text not null,
  quantity numeric(18, 6) not null default 0,
  price numeric(18, 6) not null default 0,
  fees numeric(18, 4) not null default 0,
  total_amount numeric(18, 4) not null default 0,
  currency text not null default 'CAD' check (currency in ('CAD', 'USD')),
  description text,
  source text not null default 'snaptrade' check (source in ('snaptrade', 'csv', 'manual')),
  external_transaction_id text,
  dedup_hash text not null,
  transaction_date date not null,
  created_at timestamptz not null default now()
);

create unique index if not exists idx_transactions_user_dedup
  on public.transactions (user_id, dedup_hash);

create index if not exists idx_transactions_user_date
  on public.transactions (user_id, transaction_date desc);

-- 6. Manual Holdings
create table if not exists public.manual_holdings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  brokerage text not null default 'Manual',
  account_name text not null default 'Manual Account',
  account_type text not null default 'Investment',
  ticker text not null,
  security_name text,
  asset_type text not null default 'Other'
    check (asset_type in ('Equity', 'ETF', 'Bond', 'Cash', 'Crypto', 'Real Estate', 'Other')),
  quantity numeric(18, 6) not null check (quantity > 0),
  average_cost numeric(18, 6),
  current_price numeric(18, 6),
  currency text not null default 'CAD' check (currency in ('CAD', 'USD')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_manual_holdings_user
  on public.manual_holdings (user_id);

create trigger set_manual_holdings_updated_at
before update on public.manual_holdings
for each row execute function public.set_updated_at();

-- 7. Portfolio Snapshots
create table if not exists public.portfolio_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  total_value_cad numeric(18, 2) not null,
  total_value_usd numeric(18, 2) not null,
  total_invested_cad numeric(18, 2),
  total_cash_cad numeric(18, 2),
  net_deposits_cad numeric(18, 2),
  fx_rate_used numeric(12, 6),
  snapshot_source text not null default 'computed',
  snapshot_date date not null,
  created_at timestamptz not null default now()
);

create unique index if not exists idx_snapshots_user_date
  on public.portfolio_snapshots (user_id, snapshot_date);

-- 8. FX Rates
create table if not exists public.fx_rates (
  id uuid primary key default gen_random_uuid(),
  base_currency text not null,
  target_currency text not null,
  exchange_rate numeric(12, 6) not null check (exchange_rate > 0),
  source text not null,
  rate_date date not null,
  recorded_at timestamptz not null default now()
);

create unique index if not exists idx_fx_rates_pair_date_source
  on public.fx_rates (base_currency, target_currency, rate_date, source);

-- 9. CSV Imports Audit History
create table if not exists public.csv_imports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid references public.investment_accounts(id) on delete set null,
  filename text not null,
  brokerage text not null,
  import_type text not null check (import_type in ('holdings', 'transactions')),
  import_status text not null default 'completed',
  imported_rows integer not null default 0,
  duplicate_rows integer not null default 0,
  rejected_rows integer not null default 0,
  error_summary jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_csv_imports_user_date
  on public.csv_imports (user_id, created_at desc);

-- ==========================================
-- ROW LEVEL SECURITY (RLS) POLICIES
-- ==========================================

alter table public.profiles enable row level security;
alter table public.brokerage_connections enable row level security;
alter table public.investment_accounts enable row level security;
alter table public.holdings enable row level security;
alter table public.transactions enable row level security;
alter table public.manual_holdings enable row level security;
alter table public.portfolio_snapshots enable row level security;
alter table public.fx_rates enable row level security;
alter table public.csv_imports enable row level security;

-- Profiles
create policy "profiles_select_own" on public.profiles
  for select using (auth.uid() = id);
create policy "profiles_insert_own" on public.profiles
  for insert with check (auth.uid() = id);
create policy "profiles_update_own" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

-- Brokerage Connections
create policy "brokerage_connections_own" on public.brokerage_connections
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Investment Accounts
create policy "investment_accounts_own" on public.investment_accounts
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Holdings
create policy "holdings_own" on public.holdings
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Transactions
create policy "transactions_own" on public.transactions
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Manual Holdings
create policy "manual_holdings_own" on public.manual_holdings
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Portfolio Snapshots
create policy "portfolio_snapshots_own" on public.portfolio_snapshots
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- CSV Imports
create policy "csv_imports_own" on public.csv_imports
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- FX Rates (shared read for authenticated users; writes via service role only)
create policy "fx_rates_read_authenticated" on public.fx_rates
  for select to authenticated using (true);
