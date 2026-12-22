-- 0018 made user_settings without table grants, so signed-in members could not read or write it
-- (row level security only narrows what a grant allows). Every save went back to the login, as
-- the code does when the table is missing. Grant it like the other tables; the policies from
-- 0018 still keep each member to their own rows.
grant select, insert, update, delete on table public.user_settings to authenticated;
grant select, insert, update, delete on table public.user_settings to service_role;

-- What was saved with the login since 0018 is newer than the table's copy: move it over
insert into public.user_settings (user_id, key, value, updated_at)
select u.id, s.key, u.raw_user_meta_data -> s.meta_key, now()
from auth.users u
cross join (values ('dashboard', 'dashboard'), ('tax_drafts', 'uwTaxDrafts'), ('notifications_read', 'notifications_read')) as s (key, meta_key)
where jsonb_typeof(u.raw_user_meta_data -> s.meta_key) = 'object'
on conflict (user_id, key) do update set value = excluded.value, updated_at = excluded.updated_at;

-- Then take them out of the login again, so the cookie shrinks at the next token refresh
update auth.users
set raw_user_meta_data = raw_user_meta_data - 'dashboard' - 'uwTaxDrafts' - 'notifications_read'
where raw_user_meta_data ?| array['dashboard', 'uwTaxDrafts', 'notifications_read'];
