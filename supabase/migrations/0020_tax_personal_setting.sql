-- The T1 worksheet's Step 1 details (name, date of birth, address, marital status, and the SIN
-- only when the member agrees), one set per tax year, as their own user_settings row: read only
-- when the details form opens, never with a page.
alter table public.user_settings drop constraint if exists user_settings_key_check;
alter table public.user_settings
  add constraint user_settings_key_check
  check (key in ('dashboard', 'tax_drafts', 'notifications_read', 'tax_personal'));
