import { getAccountDisplayName } from '@/utils/format';

/** Account name shown across the app. Single source: getAccountDisplayName. */
export function cleanAccountLabel(acct) {
  return getAccountDisplayName(acct);
}

const asIs = (name) => name;

/** "Brokerage - Type". `label` gives the member's own name for the brokerage. */
export function formatAccountBrokerLabel(acct, label = asIs) {
  const broker = label(acct?.brokerageName || acct?.brokerage) || 'Unknown broker';
  const accountType = acct?.accountType
    ? getAccountDisplayName({ accountType: acct.accountType })
    : 'Investment account';
  return `${broker} - ${accountType}`;
}

const TYPE_NAMES = { MSB: 'Cash', PERSONAL: 'Personal', CRYPTO: 'Crypto', SRRSP: 'Spousal RRSP' };
const TYPE_CODES = ['TFSA', 'RRSP', 'FHSA', 'RESP', 'LIRA', 'RRIF', 'LIF', 'RDSP'];

/** An account type as words, for a filter: "MSB" is Cash, "NON_REGISTERED" Non registered. */
export function accountTypeLabel(type) {
  const upper = String(type || '').trim().toUpperCase();
  if (TYPE_CODES.includes(upper)) return upper;
  if (TYPE_NAMES[upper]) return TYPE_NAMES[upper];
  const words = upper.replace(/[_-]+/g, ' ').toLowerCase().trim();
  return words ? words[0].toUpperCase() + words.slice(1) : 'Other';
}

/** Dropdown options for picking one account. */
export function buildAccountOptions(accounts = [], label = asIs) {
  return accounts.map((acct) => ({
    value: acct.id,
    label: [getAccountDisplayName(acct), label(acct.brokerageName)].filter(Boolean).join(' · '),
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
  // An employer's pension plan
  if (upper === 'RPP') return 'RPP';
  if (upper === 'CRYPTO') return 'Crypto';
  if (upper === 'MSB' || !investedAccountIds.has(acct.id)) return 'Cash';
  return 'Others';
}

// The official names of registered accounts, which say "savings" but can hold investments.
const REGISTERED_NAMES =
  /(tax[- ]free|first home) savings account|(retirement|education) savings plan/gi;

/** What the user can set an account to; saved as `accountUse`. */
export const ACCOUNT_USES = ['trading', 'cash'];

/**
 * A savings or chequing account: its cash earns interest but cannot buy investments.
 * The user's own choice decides. Without one it goes by the name, because brokers report a
 * registered savings account like any other TFSA or RRSP. An account that holds investments always counts as a trading one.
 */
export function isSavingsAccount(acct, investedAccountIds = new Set()) {
  if (!acct || investedAccountIds.has(acct.id)) return false;
  if (ACCOUNT_USES.includes(acct.accountUse)) return acct.accountUse === 'cash';
  if (String(acct.accountType || '').trim().toUpperCase() === 'MSB') return true;
  const names = `${acct.nickname || ''} ${acct.accountName || ''}`.replace(REGISTERED_NAMES, '');
  return /\bsavings?\b/i.test(names);
}
