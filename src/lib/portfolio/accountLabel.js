import { getAccountDisplayName } from '@/utils/format';

/** Account name shown across the app. Single source: getAccountDisplayName. */
export function cleanAccountLabel(acct) {
  return getAccountDisplayName(acct);
}

export function formatAccountBrokerLabel(acct) {
  const broker = acct?.brokerageName || acct?.brokerage || 'Unknown broker';
  const accountType = acct?.accountType
    ? getAccountDisplayName({ accountType: acct.accountType })
    : 'Investment account';
  return `${broker} - ${accountType}`;
}

/** Dropdown options for picking one account. */
export function buildAccountOptions(accounts = []) {
  return accounts.map((acct) => ({
    value: acct.id,
    label: [getAccountDisplayName(acct), acct.brokerageName].filter(Boolean).join(' · '),
  }));
}

export function getInvestedAccountIds(holdings = []) {
  return new Set(
    holdings
      .filter((h) => h.assetType !== 'Cash' && Number(h.quantity || 0) !== 0)
      .map((h) => h.accountId)
  );
}

/**
 * Cash is decided by contents, not by name: Questrade's "Cash" account type can hold
 * stocks. Non-registered accounts that do hold investments fall through to Others.
 */
export function getAccountCategory(acct, investedAccountIds) {
  const upper = String(acct.accountType || '').trim().toUpperCase();
  if (upper === 'TFSA' || upper === 'RRSP' || upper === 'FHSA' || upper === 'RESP') {
    return upper;
  }
  if (upper === 'CRYPTO') return 'Crypto';
  if (upper === 'MSB' || !investedAccountIds.has(acct.id)) return 'Cash';
  return 'Others';
}
