-- Paper trading by swing rules: the member's choices ('swing_paper': { start, alerts, amount,
-- lastAlerted }), and a daily call after the market's close that sends the day's paper buys and
-- sells.

alter table public.user_settings drop constraint if exists user_settings_key_check;
alter table public.user_settings
  add constraint user_settings_key_check
  check (key in (
    'dashboard', 'tax_drafts', 'notifications_read', 'tax_personal', 'resp_beneficiaries',
    'account_nicknames', 'account_uses', 'brokerage_labels', 'calculator_plans', 'cleared_chats',
    'hidden_brokerages', 'low_cash_time', 'market_alerts', 'price_alerts', 'push_off',
    'recurring_status', 'saved_mixes', 'share_finances_with_spouse', 'share_portfolio_value',
    'show_ai_button', 'target_mix', 'watchlist', 'wealthsimple_plan', 'swing_paper'
  ));

-- 4:20 PM in New York, Monday to Friday (UTC: summer, then winter). The app sends nothing from the
-- call that does not match the time of year, nor on a day the market was closed.
select cron.schedule('swing-paper-summer', '20 20 * * 1-5', $$select private.call_app('/api/cron/swing')$$);
select cron.schedule('swing-paper-winter', '20 21 * * 1-5', $$select private.call_app('/api/cron/swing')$$);
