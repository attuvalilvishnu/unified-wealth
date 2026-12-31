import { compareBrokerages } from './brokerages';

/** One account across holdings and transactions: its broker and its name. */
export const accountKey = (item) =>
  `${item?.brokerageName || 'Brokerage'}|${item?.accountName || 'Account'}`;

/**
 * The accounts in `items` (holdings and transactions), only the chosen broker's unless it is
 * 'ALL', sorted by broker then name: [{ key, accountName, brokerageName }].
 */
export function listAccounts(items = [], brokerage = 'ALL') {
  const byKey = new Map();
  for (const item of items) {
    if (!item) continue;
    if (brokerage !== 'ALL' && item.brokerageName !== brokerage) continue;
    const key = accountKey(item);
    if (!byKey.has(key)) {
      byKey.set(key, {
        key,
        accountName: item.accountName || 'Account',
        brokerageName: item.brokerageName || 'Brokerage',
      });
    }
  }
  return [...byKey.values()].sort(
    (a, b) =>
      compareBrokerages(a.brokerageName, b.brokerageName) ||
      a.accountName.localeCompare(b.accountName),
  );
}
