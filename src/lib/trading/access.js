/**
 * Who may open the private Paper Trading page (server-only).
 * If PAPER_TRADING_OWNER_EMAIL is not set, nobody can: the page stays hidden.
 */
export function canViewPaperTrading(user, env = process.env) {
  const owner = String(env.PAPER_TRADING_OWNER_EMAIL || '').trim().toLowerCase();
  const email = String(user?.email || '').trim().toLowerCase();
  return owner !== '' && email === owner;
}
