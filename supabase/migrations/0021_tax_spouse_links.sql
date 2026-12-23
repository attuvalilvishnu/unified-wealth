-- Filing together: two members link their accounts as spouses or common-law partners, so each
-- return can use the other's net income (spouse amount, child benefit) and both returns can be
-- made together. One member invites the other by email; nothing is shared until the other accepts.
-- Either can end it. Reads and writes go through the server (service role), which checks both sides.
create table if not exists public.tax_spouse_links (
  id uuid primary key default gen_random_uuid(),
  inviter_id uuid not null references auth.users (id) on delete cascade,
  invitee_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  constraint tax_spouse_links_no_self check (inviter_id <> invitee_id)
);

-- One link at a time on each side; the server also stops a member being on both sides of two links.
create unique index if not exists tax_spouse_links_inviter on public.tax_spouse_links (inviter_id);
create unique index if not exists tax_spouse_links_invitee on public.tax_spouse_links (invitee_id);

alter table public.tax_spouse_links enable row level security;

drop policy if exists "Own spouse link: read" on public.tax_spouse_links;
create policy "Own spouse link: read" on public.tax_spouse_links
  for select using ((select auth.uid()) = inviter_id or (select auth.uid()) = invitee_id);

grant select on table public.tax_spouse_links to authenticated;
grant select, insert, update, delete on table public.tax_spouse_links to service_role;
