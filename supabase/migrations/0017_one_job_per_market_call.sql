-- One job for each market call in place of a summer and a winter one. pg_cron runs in UTC, so
-- each job runs at both hours; the app knows the time of year and sends nothing at the wrong one.
select cron.unschedule(jobname)
from cron.job
where jobname in (
  'market-open-summer', 'market-open-winter',
  'market-early-close-summer', 'market-early-close-winter',
  'market-close-summer', 'market-close-winter'
);

select cron.schedule('market-open', '30 13,14 * * 1-5', $$select private.call_app('/api/cron/market-hours')$$);
select cron.schedule('market-early-close', '0 17,18 * * 1-5', $$select private.call_app('/api/cron/market-hours')$$);
select cron.schedule('market-close', '0 20,21 * * 1-5', $$select private.call_app('/api/cron/market-hours')$$);
