-- People can delete the messages they sent (for both sides), never the ones they received.

drop policy if exists "direct_messages_delete_sender" on public.direct_messages;
create policy "direct_messages_delete_sender" on public.direct_messages
  for delete
  to authenticated
  using ((select auth.uid()) = sender_id);

grant delete on public.direct_messages to authenticated;
