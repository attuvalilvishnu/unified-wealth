-- Contributions read from a screenshot on the device ('screenshot'), kept apart from those read
-- from a tax receipt or CRA PDF so they can be shown as not verified; and an employer pension
-- plan's contributions so far ('RPP'), kept beside the registered accounts' room, not in it.
alter table public.contribution_entries
  drop constraint if exists contribution_entries_source_check;
alter table public.contribution_entries
  add constraint contribution_entries_source_check
  check (source in ('manual', 'csv', 'cra_pdf', 'cra_text', 'screenshot'));

alter table public.contribution_entries
  drop constraint if exists contribution_entries_account_type_check;
alter table public.contribution_entries
  add constraint contribution_entries_account_type_check
  check (account_type in ('TFSA', 'FHSA', 'RRSP', 'RESP', 'RPP'));
