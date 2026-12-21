/** The order brokerages are listed in everywhere. Any others follow by name. */
const BROKERAGE_ORDER = ['Wealthsimple', 'Questrade'];

export function compareBrokerages(a, b) {
  const rank = (name) => {
    const index = BROKERAGE_ORDER.findIndex((known) => String(name || '').startsWith(known));
    return index === -1 ? BROKERAGE_ORDER.length : index;
  };
  return rank(a) - rank(b) || String(a || '').localeCompare(String(b || ''));
}

/** Names of the brokerages in a list of accounts, holdings or transactions, in order. */
export function listBrokerages(items = []) {
  return [...new Set(items.map((item) => item.brokerageName).filter(Boolean))].sort(
    compareBrokerages
  );
}

/**
 * A linked brokerage that hasn't sent any accounts yet (a new link, e.g. the first
 * Interactive Brokers sync can take hours). It has been checked, not synced.
 */
export function isWaitingForAccounts(conn) {
  return (
    conn?.provider === 'snaptrade' &&
    conn?.connectionStatus === 'connected' &&
    Number(conn?.accountCount || 0) === 0
  );
}

export const WAITING_FOR_ACCOUNTS_NOTE =
  'Connected. Waiting for its accounts; the first sync can take a few hours.';

export function sortByBrokerage(items = []) {
  return [...items].sort((a, b) => compareBrokerages(a.brokerageName, b.brokerageName));
}
