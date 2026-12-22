-- Settings too big to keep with the login. Supabase puts user_metadata in the sign-in token and
-- again in the session cookie, so every saved layout or tax draft made each request heavier,
-- until the browser's cookies grew past what a server accepts (HTTP 431).
create table if not exists public.user_settings (
  user_id uuid not null references auth.users (id) on delete cascade,
  key text not null check (key in ('dashboard', 'tax_drafts', 'notifications_read')),
  value jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);

alter table public.user_settings enable row level security;

drop policy if exists "Own settings: read" on public.user_settings;
create policy "Own settings: read" on public.user_settings
  for select using (auth.uid() = user_id);
drop policy if exists "Own settings: add" on public.user_settings;
create policy "Own settings: add" on public.user_settings
  for insert with check (auth.uid() = user_id);
drop policy if exists "Own settings: change" on public.user_settings;
create policy "Own settings: change" on public.user_settings
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "Own settings: remove" on public.user_settings;
create policy "Own settings: remove" on public.user_settings
  for delete using (auth.uid() = user_id);

-- Copy what each member saved with the login, keeping a newer row if one is there already
insert into public.user_settings (user_id, key, value)
select u.id, s.key, u.raw_user_meta_data -> s.meta_key
from auth.users u
cross join (values ('dashboard', 'dashboard'), ('tax_drafts', 'uwTaxDrafts'), ('notifications_read', 'notifications_read')) as s (key, meta_key)
where jsonb_typeof(u.raw_user_meta_data -> s.meta_key) = 'object'
on conflict (user_id, key) do nothing;

-- Then take them out of the login, so the cookie shrinks at the next token refresh
update auth.users
set raw_user_meta_data = raw_user_meta_data - 'dashboard' - 'uwTaxDrafts' - 'notifications_read'
where raw_user_meta_data ?| array['dashboard', 'uwTaxDrafts', 'notifications_read'];
