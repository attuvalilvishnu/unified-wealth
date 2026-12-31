-- Whether mutual funds (a group plan's, with no market price) show in stock lists:
-- 'show_mutual_funds', true or false. Hidden when there is no row.

alter table public.user_settings drop constraint if exists user_settings_key_check;
alter table public.user_settings
  add constraint user_settings_key_check
  check (key in (
    'dashboard', 'tax_drafts', 'notifications_read', 'tax_personal', 'resp_beneficiaries',
    'account_nicknames', 'account_uses', 'brokerage_labels', 'calculator_plans', 'cleared_chats',
    'hidden_brokerages', 'low_cash_time', 'market_alerts', 'price_alerts', 'push_off',
    'recurring_status', 'saved_mixes', 'share_finances_with_spouse', 'share_portfolio_value',
    'show_ai_button', 'target_mix', 'watchlist', 'wealthsimple_plan', 'swing_paper',
    'show_mutual_funds'
  ));
