-- The rest of the choices saved with the login, each its own user_settings row under the same
-- name. Supabase copies user_metadata into the sign-in token and the session cookie, which had
-- grown past what a server accepts again (HTTP 431).
alter table public.user_settings drop constraint if exists user_settings_key_check;
alter table public.user_settings
  add constraint user_settings_key_check
  check (key in (
    'dashboard', 'tax_drafts', 'notifications_read', 'tax_personal', 'resp_beneficiaries',
    'account_nicknames', 'account_uses', 'brokerage_labels', 'calculator_plans', 'cleared_chats',
    'hidden_brokerages', 'low_cash_time', 'market_alerts', 'price_alerts', 'push_off',
    'recurring_status', 'saved_mixes', 'share_finances_with_spouse', 'share_portfolio_value',
    'show_ai_button', 'target_mix', 'watchlist', 'wealthsimple_plan'
  ));

-- Copy what each member saved with the login, keeping a newer row if one is there already
with moved (key) as (
  values ('account_nicknames'), ('account_uses'), ('brokerage_labels'), ('calculator_plans'),
    ('cleared_chats'), ('hidden_brokerages'), ('low_cash_time'), ('market_alerts'),
    ('price_alerts'), ('push_off'), ('recurring_status'), ('saved_mixes'),
    ('share_finances_with_spouse'), ('share_portfolio_value'), ('show_ai_button'),
    ('target_mix'), ('watchlist'), ('wealthsimple_plan')
)
insert into public.user_settings (user_id, key, value)
select u.id, m.key, u.raw_user_meta_data -> m.key
from auth.users u
cross join moved m
where u.raw_user_meta_data ? m.key
  and jsonb_typeof(u.raw_user_meta_data -> m.key) <> 'null'
on conflict (user_id, key) do nothing;

-- Then take them out of the login, so the cookie shrinks at the next token refresh
update auth.users
set raw_user_meta_data = raw_user_meta_data
  - 'account_nicknames' - 'account_uses' - 'brokerage_labels' - 'calculator_plans'
  - 'cleared_chats' - 'hidden_brokerages' - 'low_cash_time' - 'market_alerts' - 'price_alerts'
  - 'push_off' - 'recurring_status' - 'saved_mixes' - 'share_finances_with_spouse'
  - 'share_portfolio_value' - 'show_ai_button' - 'target_mix' - 'watchlist' - 'wealthsimple_plan'
where raw_user_meta_data ?| array[
  'account_nicknames', 'account_uses', 'brokerage_labels', 'calculator_plans', 'cleared_chats',
  'hidden_brokerages', 'low_cash_time', 'market_alerts', 'price_alerts', 'push_off',
  'recurring_status', 'saved_mixes', 'share_finances_with_spouse', 'share_portfolio_value',
  'show_ai_button', 'target_mix', 'watchlist', 'wealthsimple_plan'
];
