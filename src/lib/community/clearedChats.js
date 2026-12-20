/**
 * Chats someone cleared for themselves: the other person's id with the time up to which messages
 * are hidden. Kept with the login, so the other person's copy is never touched.
 */
export function clearedChatsOf(user) {
  const saved = user?.user_metadata?.cleared_chats;
  return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
}

/** Whether `user` cleared the chat after this `direct_messages` row was sent. */
export function isClearedMessage(message, user) {
  const peerId = message.sender_id === user.id ? message.recipient_id : message.sender_id;
  const clearedUpTo = Date.parse(clearedChatsOf(user)[peerId]);
  return Number.isFinite(clearedUpTo) && Date.parse(message.created_at) <= clearedUpTo;
}
