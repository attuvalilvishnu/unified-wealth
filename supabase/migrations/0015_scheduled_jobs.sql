-- Scheduled calls to the app, made by the database itself (pg_cron + pg_net). GitHub's scheduled
-- workflows start late or not at all, so these replace them for anything that has to be on time.
--
-- Before running: add the app's CRON_SECRET to the Vault under the name 'cron_secret'
-- (Project Settings > Vault, or vault.create_secret). It is read at the moment of each call and
-- never stored in a table or in this file.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Not exposed through the API: only the scheduler calls it.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create or replace function private.call_app(path text)
returns bigint
language sql
security definer
set search_path = ''
as $$
  select net.http_post(
    url := 'https://unified-wealth.vercel.app' || path,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (
        select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'
      )
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
$$;
revoke all on function private.call_app(text) from public, anon, authenticated;

-- Market open and close, Monday to Friday. Times are UTC: each pair covers summer and winter
-- time in New York. The app knows the holidays and the time of year, so the call that does not
-- match sends nothing.
select cron.schedule('market-open-summer', '30 13 * * 1-5', $$select private.call_app('/api/cron/market-hours')$$);
select cron.schedule('market-open-winter', '30 14 * * 1-5', $$select private.call_app('/api/cron/market-hours')$$);
select cron.schedule('market-early-close-summer', '0 17 * * 1-5', $$select private.call_app('/api/cron/market-hours')$$);
select cron.schedule('market-early-close-winter', '0 18 * * 1-5', $$select private.call_app('/api/cron/market-hours')$$);
select cron.schedule('market-close-summer', '0 20 * * 1-5', $$select private.call_app('/api/cron/market-hours')$$);
select cron.schedule('market-close-winter', '0 21 * * 1-5', $$select private.call_app('/api/cron/market-hours')$$);

-- Brokerage sync every 30 minutes, and the price alerts that were reached (each sent once).
select cron.schedule('brokerage-sync', '*/30 * * * *', $$select private.call_app('/api/cron/sync')$$);
select cron.schedule('price-alerts', '5,20,35,50 * * * *', $$select private.call_app('/api/cron/price-alerts')$$);
