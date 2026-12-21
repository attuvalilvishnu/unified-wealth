/**
 * Who is the admin (server-only): the email in ADMIN_EMAIL, or else PAPER_TRADING_OWNER_EMAIL,
 * which held it first. The address stays in the server's settings, never in the code.
 * When neither is set, nobody is: the admin pages stay hidden.
 */
export function isAdmin(user, env = process.env) {
  const admin = String(env.ADMIN_EMAIL || env.PAPER_TRADING_OWNER_EMAIL || '').trim().toLowerCase();
  const email = String(user?.email || '').trim().toLowerCase();
  return admin !== '' && email === admin;
}
