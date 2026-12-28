/** Notifications that are on unless the user turns them off. Saved as `push_off`. */
export const ALERT_KINDS = [
  { kind: 'messages', label: 'Messages' },
  { kind: 'deposits', label: 'Deposits' },
  { kind: 'dividends', label: 'Dividends' },
  { kind: 'trades', label: 'Stocks bought and sold' },
  { kind: 'low_cash', label: 'Low cash before a recurring buy' },
  { kind: 'milestones', label: 'Portfolio milestones' },
];

const isKind = (kind) => ALERT_KINDS.some((item) => item.kind === kind);

/** The kinds a user turned off. */
export function alertsOff(user) {
  const off = user?.user_metadata?.push_off;
  return Array.isArray(off) ? off.filter(isKind) : [];
}

/** The new `push_off` after one switch; null when the kind is unknown. */
export function withAlert(user, kind, on) {
  if (!isKind(kind) || typeof on !== 'boolean') return null;
  const others = alertsOff(user).filter((item) => item !== kind);
  return on ? others : [...others, kind];
}
