/**
 * Brokerages the member hid (by their real name, kept with the login as `hidden_brokerages`):
 * their accounts, holdings and transactions are left out of every page, and so is their share
 * of each value recorded since the values were split by brokerage (`byBrokerage`). A value
 * recorded before that cannot be split: it still holds them (`historyIncludesHidden`).
 */
const MAX_HIDDEN = 30;

/** The list cleaned up: names trimmed, each once. */
export function normalizeHiddenBrokerages(input) {
  if (!Array.isArray(input)) return [];
  const names = input
    .map((name) =>
      String(name || '')
        .trim()
        .slice(0, 120),
    )
    .filter(Boolean);
  return [...new Set(names)].slice(0, MAX_HIDDEN);
}

/** The hidden list of a signed-in member. */
export function readHiddenBrokerages(user) {
  return normalizeHiddenBrokerages(user?.user_metadata?.hidden_brokerages);
}

const FIELDS = [
  ['totalValueCad', 'valueCad'],
  ['totalValueUsd', 'valueUsd'],
  ['totalInvestedCad', 'investedCad'],
  ['totalCashCad', 'cashCad'],
  ['netDepositsCad', 'netDepositsCad'],
];

/** A recorded value without the hidden brokerages' share, when it was split by brokerage. */
export function snapshotWithout(snapshot, hidden) {
  if (!snapshot.byBrokerage) return snapshot;
  const out = { ...snapshot };
  for (const name of hidden) {
    const part = snapshot.byBrokerage[name];
    if (!part) continue;
    for (const [field, key] of FIELDS) {
      if (out[field] !== null && out[field] !== undefined && Number.isFinite(Number(part[key]))) {
        out[field] = Number((out[field] - Number(part[key])).toFixed(2));
      }
    }
  }
  return out;
}

/**
 * The portfolio as the pages see it with some brokerages hidden: { accounts, holdings,
 * snapshots, hiddenBrokerages, historyIncludesHidden, hiddenAccountIds }.
 */
export function withoutHidden({ accounts = [], holdings = [], snapshots = [] }, hidden = []) {
  // The pages only need to know whether a value was split, not each brokerage's part
  const lean = (s) => {
    const { byBrokerage, ...rest } = s;
    return { ...rest, split: Boolean(byBrokerage) };
  };
  if (!hidden.length) {
    return {
      accounts,
      holdings,
      snapshots: snapshots.map(lean),
      hiddenBrokerages: [],
      historyIncludesHidden: false,
      hiddenAccountIds: new Set(),
    };
  }
  const names = new Set(hidden);
  const hiddenAccountIds = new Set(
    accounts.filter((a) => names.has(a.brokerageName)).map((a) => a.id),
  );
  return {
    accounts: accounts.filter((a) => !hiddenAccountIds.has(a.id)),
    holdings: holdings.filter(
      (h) => !hiddenAccountIds.has(h.accountId) && !names.has(h.brokerageName),
    ),
    snapshots: snapshots.map((s) => lean(snapshotWithout(s, hidden))),
    hiddenBrokerages: hidden,
    historyIncludesHidden: snapshots.some((s) => !s.byBrokerage),
    hiddenAccountIds,
  };
}

/** Each brokerage's part of a recorded value, for `by_brokerage` (the keys of FIELDS). */
export function byBrokerageParts(parts) {
  const out = {};
  for (const [name, part] of Object.entries(parts)) {
    const row = {};
    for (const [, key] of FIELDS) {
      if (part[key] !== null && part[key] !== undefined && Number.isFinite(Number(part[key]))) {
        row[key] = Number(Number(part[key]).toFixed(2));
      }
    }
    out[name] = row;
  }
  return out;
}
