-- Trading schema: history of the read-only IBKR Paper Trading account.
--
-- Additive only. Creates the `trading` schema and its own tables; nothing in `public`
-- is changed. It reuses public.set_updated_at() from 0001 and references auth.users.
-- IBKR data stays here and is never mixed with SnapTrade data in public.holdings etc.
--
-- After running this, add `trading` to Exposed schemas in the Supabase API settings.
-- No broker passwords, tokens or raw account IDs are stored.

begin;

create schema trading;

-- 1. Broker accounts
create table trading.broker_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  broker text not null default 'IBKR' check (broker in ('IBKR')),
  environment text not null default 'PAPER' check (environment in ('PAPER', 'LIVE')),
  account_hash text not null check (account_hash ~ '^[0-9a-f]{64}$'),
  masked_account_id text not null check (masked_account_id like '%•%'),
  account_type text,
  base_currency text check (base_currency ~ '^[A-Z]{3}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Separate rule, so allowing LIVE one day is one deliberate, reviewed change.
  constraint broker_accounts_paper_only check (environment = 'PAPER'),
  constraint broker_accounts_identity unique (user_id, broker, environment, account_hash),
  -- Target for the composite foreign key below.
  constraint broker_accounts_owner unique (id, user_id, environment)
);

create trigger set_broker_accounts_updated_at
before update on trading.broker_accounts
for each row execute function public.set_updated_at();

-- 2. Account snapshots (at most one per account per hour)
create table trading.account_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  broker_account_id uuid not null,
  environment text not null default 'PAPER' check (environment in ('PAPER', 'LIVE')),
  currency text check (currency ~ '^[A-Z]{3}$'),
  net_liquidation numeric(18, 4),
  available_funds numeric(18, 4),
  buying_power numeric(18, 4),
  total_cash_value numeric(18, 4),
  cash_balance numeric(18, 4),
  stock_market_value numeric(18, 4),
  unrealized_pnl numeric(18, 4),
  realized_pnl numeric(18, 4),
  market_data_complete boolean not null,
  captured_at timestamptz not null default now(),
  captured_hour timestamptz not null,
  constraint account_snapshots_paper_only check (environment = 'PAPER'),
  constraint account_snapshots_hour check (
    mod(extract(epoch from captured_hour), 3600) = 0
    and captured_at >= captured_hour
    and captured_at < captured_hour + interval '1 hour'
  ),
  constraint account_snapshots_hourly unique (broker_account_id, captured_hour),
  constraint account_snapshots_owner unique (id, user_id, environment),
  -- user_id and environment are part of the key, so a snapshot cannot point to
  -- another user's account or mix paper with live.
  constraint account_snapshots_account_fk
    foreign key (broker_account_id, user_id, environment)
    references trading.broker_accounts (id, user_id, environment) on delete cascade
);

create index idx_account_snapshots_user_captured
  on trading.account_snapshots (user_id, captured_at desc);

-- 3. Positions in each account snapshot
create table trading.position_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  account_snapshot_id uuid not null,
  environment text not null default 'PAPER' check (environment in ('PAPER', 'LIVE')),
  con_id bigint,
  symbol text not null,
  local_symbol text,
  sec_type text,
  exchange text,
  currency text check (currency ~ '^[A-Z]{3}$'),
  description text,
  quantity numeric(24, 8) not null,
  average_cost numeric(18, 6),
  market_price numeric(18, 6),
  market_value numeric(18, 4),
  unrealized_pnl numeric(18, 4),
  realized_pnl numeric(18, 4),
  constraint position_snapshots_paper_only check (environment = 'PAPER'),
  constraint position_snapshots_contract unique (account_snapshot_id, con_id),
  constraint position_snapshots_snapshot_fk
    foreign key (account_snapshot_id, user_id, environment)
    references trading.account_snapshots (id, user_id, environment) on delete cascade
);

create index idx_position_snapshots_user_symbol
  on trading.position_snapshots (user_id, symbol);

-- ==========================================
-- ROW LEVEL SECURITY (RLS) POLICIES
-- ==========================================

alter table trading.broker_accounts enable row level security;
alter table trading.account_snapshots enable row level security;
alter table trading.position_snapshots enable row level security;

create policy "broker_accounts_select_own" on trading.broker_accounts
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "broker_accounts_insert_own" on trading.broker_accounts
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "broker_accounts_update_own" on trading.broker_accounts
  for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Snapshots are history: read and add only, no update or delete.
create policy "account_snapshots_select_own" on trading.account_snapshots
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "account_snapshots_insert_own" on trading.account_snapshots
  for insert to authenticated with check ((select auth.uid()) = user_id);

create policy "position_snapshots_select_own" on trading.position_snapshots
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "position_snapshots_insert_own" on trading.position_snapshots
  for insert to authenticated with check ((select auth.uid()) = user_id);

-- ==========================================
-- SAVE FUNCTION
-- ==========================================

-- Saves one account snapshot and its positions together, or nothing at all.
-- Runs with the caller's permissions (security invoker), so RLS still applies.
-- Returns true if saved, false if this account already has a snapshot for the hour.
create function trading.save_snapshot(p_account jsonb, p_positions jsonb)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_now timestamptz := now();
  v_account_id uuid;
  v_snapshot_id uuid;
begin
  if v_user is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;

  insert into trading.broker_accounts
    (user_id, environment, account_hash, masked_account_id, account_type, base_currency)
  values (
    v_user, p_account ->> 'environment', p_account ->> 'account_hash',
    p_account ->> 'masked_account_id', p_account ->> 'account_type', p_account ->> 'currency'
  )
  on conflict (user_id, broker, environment, account_hash) do update
    set masked_account_id = excluded.masked_account_id,
        account_type = coalesce(excluded.account_type, trading.broker_accounts.account_type),
        base_currency = coalesce(excluded.base_currency, trading.broker_accounts.base_currency)
  returning id into v_account_id;

  insert into trading.account_snapshots (
    user_id, broker_account_id, environment, currency, net_liquidation, available_funds,
    buying_power, total_cash_value, cash_balance, stock_market_value, unrealized_pnl,
    realized_pnl, market_data_complete, captured_at, captured_hour
  )
  select
    v_user, v_account_id, p_account ->> 'environment', a.currency, a.net_liquidation,
    a.available_funds, a.buying_power, a.total_cash_value, a.cash_balance,
    a.stock_market_value, a.unrealized_pnl, a.realized_pnl, a.market_data_complete,
    v_now, to_timestamp(floor(extract(epoch from v_now) / 3600) * 3600)
  from jsonb_to_record(p_account) as a(
    currency text, net_liquidation numeric, available_funds numeric, buying_power numeric,
    total_cash_value numeric, cash_balance numeric, stock_market_value numeric,
    unrealized_pnl numeric, realized_pnl numeric, market_data_complete boolean
  )
  on conflict (broker_account_id, captured_hour) do nothing
  returning id into v_snapshot_id;

  if v_snapshot_id is null then
    return false;
  end if;

  insert into trading.position_snapshots (
    user_id, account_snapshot_id, environment, con_id, symbol, local_symbol, sec_type,
    exchange, currency, description, quantity, average_cost, market_price, market_value,
    unrealized_pnl, realized_pnl
  )
  select
    v_user, v_snapshot_id, p_account ->> 'environment', p.con_id, p.symbol, p.local_symbol,
    p.sec_type, p.exchange, p.currency, p.description, p.quantity, p.average_cost,
    p.market_price, p.market_value, p.unrealized_pnl, p.realized_pnl
  from jsonb_to_recordset(p_positions) as p(
    con_id bigint, symbol text, local_symbol text, sec_type text, exchange text,
    currency text, description text, quantity numeric, average_cost numeric,
    market_price numeric, market_value numeric, unrealized_pnl numeric, realized_pnl numeric
  );

  return true;
end;
$$;

-- ==========================================
-- GRANTS (signed-in users only)
-- ==========================================

grant usage on schema trading to authenticated;
grant select, insert, update on table trading.broker_accounts to authenticated;
grant select, insert on table trading.account_snapshots, trading.position_snapshots to authenticated;
revoke all on function trading.save_snapshot(jsonb, jsonb) from public;
grant execute on function trading.save_snapshot(jsonb, jsonb) to authenticated;

commit;
