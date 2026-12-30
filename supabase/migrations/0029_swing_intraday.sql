-- Intraday paper trading: every 5 minutes on weekdays from 13:00 to 21:55 UTC, which covers the New
-- York market hours in summer and winter. The app works only between 10:00 AM and 4:10 PM New York
-- time and sends the paper buys and sells made since its last alert ('swing_paper' keeps
-- intradayStart and intradayLastAlerted, so no new setting key is needed).

select cron.schedule('swing-intraday', '*/5 13-21 * * 1-5', $$select private.call_app('/api/cron/swing-intraday')$$);
