-- Server-only SnapTrade user credentials for commercial API mode
create table if not exists public.snaptrade_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  snaptrade_user_id text not null,
  snaptrade_user_secret text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger set_snaptrade_users_updated_at
before update on public.snaptrade_users
for each row execute function public.set_updated_at();

alter table public.snaptrade_users enable row level security;
