-- Direct messaging & percentage-only portfolio sharing preference

alter table public.profiles
  add column if not exists share_portfolio_pct boolean not null default true;

create table if not exists public.direct_messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 2000),
  read_at timestamptz,
  created_at timestamptz not null default now(),
  constraint direct_messages_no_self check (sender_id <> recipient_id)
);

create index if not exists idx_direct_messages_pair_created
  on public.direct_messages (least(sender_id, recipient_id), greatest(sender_id, recipient_id), created_at desc);

create index if not exists idx_direct_messages_recipient_unread
  on public.direct_messages (recipient_id, read_at)
  where read_at is null;

alter table public.direct_messages enable row level security;

create policy "direct_messages_select_own" on public.direct_messages
  for select
  using ((select auth.uid()) = sender_id or (select auth.uid()) = recipient_id);

create policy "direct_messages_insert_sender" on public.direct_messages
  for insert
  with check ((select auth.uid()) = sender_id);

create policy "direct_messages_update_recipient" on public.direct_messages
  for update
  using ((select auth.uid()) = recipient_id);

grant select, insert, update on public.direct_messages to authenticated;
