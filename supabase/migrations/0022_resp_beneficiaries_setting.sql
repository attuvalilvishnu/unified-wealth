-- Each RESP account's beneficiary year of birth (and grants received before the records), for the
-- Canada Education Savings Grant left in the year: its own user_settings row.
alter table public.user_settings drop constraint if exists user_settings_key_check;
alter table public.user_settings
  add constraint user_settings_key_check
  check (key in ('dashboard', 'tax_drafts', 'notifications_read', 'tax_personal', 'resp_beneficiaries'));
