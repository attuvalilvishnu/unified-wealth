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
