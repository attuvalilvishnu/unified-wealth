/**
 * Which brokerages a member asks to link, and the admin's answer for each: safe to use in the
 * browser and on the server.
 */

/**
 * The brokerages a member can ask for, as [id, name, SnapTrade's code]. Only ones SnapTrade can
 * link; "Another brokerage" has no code, so approving it lets the member pick any.
 */
export const BROKERAGE_CHOICES = [
  ['wealthsimple', 'Wealthsimple', 'WEALTHSIMPLETRADE'],
  ['questrade', 'Questrade', 'QUESTRADE'],
  ['td', 'TD Direct Investing', 'TD-DIRECT-INVESTING'],
  ['bmo', 'BMO InvestorLine', 'BMO-INVESTORLINE'],
  ['cibc', 'CIBC Investor’s Edge', 'CIBC-INVESTORS-EDGE'],
  ['nbdb', 'National Bank Direct Brokerage', 'NATIONAL-BANK-DIRECT-BROKERAGE'],
  ['ibkr', 'Interactive Brokers', 'INTERACTIVE-BROKERS-FLEX'],
  ['other', 'Another brokerage', null],
];

const STATUSES = new Set(['requested', 'approved', 'declined']);

/** The brokerage's name for an id from BROKERAGE_CHOICES; null for anything else. */
export function brokerageNameOf(id) {
  return BROKERAGE_CHOICES.find(([value]) => value === id)?.[1] || null;
}

/** SnapTrade's code for the brokerage, to open its connect screen straight to it; null for none. */
export function snapTradeSlugOf(id) {
  return BROKERAGE_CHOICES.find(([value]) => value === id)?.[2] || null;
}

/** The ids asked for, known ones only and each once, from one id or a list of them. */
export function wantedIdsOf(value) {
  const list = Array.isArray(value) ? value : value ? [value] : [];
  return [...new Set(list.filter((id) => typeof id === 'string' && brokerageNameOf(id)))];
}

/**
 * Names in words: "Wealthsimple", "Wealthsimple and Questrade",
 * "Wealthsimple, Questrade and another brokerage", or "a brokerage" when none is named.
 */
export function wantedNamesText(value) {
  const ids = wantedIdsOf(value);
  const named = ids.filter((id) => id !== 'other').map(brokerageNameOf);
  if (named.length === 0) return 'a brokerage';
  const names = ids.includes('other') ? [...named, 'another brokerage'] : named;
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/**
 * The member's requests, each brokerage with 'requested', 'approved' or 'declined', from their
 * app_metadata. `any` is an approval from before brokerages were asked for one by one: it covers
 * them all. Requests saved then, with or without the brokerages named, are read the same way.
 * @returns {{ requests: Record<string, string>, any: boolean }}
 */
export function brokerRequestsOf(appMetadata = {}) {
  const saved = appMetadata?.broker_requests;
  if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
    const requests = {};
    for (const [id, status] of Object.entries(saved)) {
      if (brokerageNameOf(id) && STATUSES.has(status)) requests[id] = status;
    }
    return { requests, any: false };
  }
  const old = appMetadata?.broker_access;
  if (old === 'approved') return { requests: {}, any: true };
  if (old === 'requested' || old === 'declined') {
    const ids = wantedIdsOf(appMetadata?.broker_wanted);
    return { requests: Object.fromEntries((ids.length > 0 ? ids : ['other']).map((id) => [id, old])), any: false };
  }
  return { requests: {}, any: false };
}

/** The ids with each status, in the order of BROKERAGE_CHOICES. */
export function idsByStatus(requests = {}) {
  const of = (status) => BROKERAGE_CHOICES.map(([id]) => id).filter((id) => requests[id] === status);
  return { requested: of('requested'), approved: of('approved'), declined: of('declined') };
}

/** What the member asked to link and is still waiting for, for messages. */
export function wantedBrokerageText(user) {
  return wantedNamesText(idsByStatus(brokerRequestsOf(user?.app_metadata).requests).requested);
}
