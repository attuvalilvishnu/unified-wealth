-- Non-partial unique constraints so PostgREST ON CONFLICT upserts match cleanly
-- (PostgreSQL still allows multiple NULL external IDs for CSV/manual rows.)
alter table public.brokerage_connections
  add constraint brokerage_connections_user_external_unique
  unique (user_id, external_connection_id);

alter table public.investment_accounts
  add constraint investment_accounts_user_external_unique
  unique (user_id, external_account_id);
