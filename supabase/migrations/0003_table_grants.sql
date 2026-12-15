-- Explicit Data API / PostgREST role grants (RLS enforces row-level isolation)
grant select, insert, update, delete on table
  public.profiles,
  public.brokerage_connections,
  public.investment_accounts,
  public.holdings,
  public.transactions,
  public.manual_holdings,
  public.portfolio_snapshots,
  public.csv_imports,
  public.fx_rates,
  public.snaptrade_users
to service_role;

grant select, insert, update, delete on table
  public.profiles,
  public.brokerage_connections,
  public.investment_accounts,
  public.holdings,
  public.transactions,
  public.manual_holdings,
  public.portfolio_snapshots,
  public.csv_imports
to authenticated;

grant select on table public.fx_rates to authenticated;
