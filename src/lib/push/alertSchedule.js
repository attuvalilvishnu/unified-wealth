/**
 * When the automatic notifications go out. Times are minutes after midnight in New York.
 * Only the low-cash warning has a time to choose: members save theirs as `low_cash_time`, and the
 * admin sets the default for everyone else (see lib/admin/appSettings).
 */

/** Without a choice: an hour before the market opens at 9:30 a.m. */
export const DEFAULT_LOW_CASH_TIME = 8 * 60 + 30;

/** Every quarter hour from 6 a.m. to 9:15 a.m., before the recurring buys at the open. */
export const LOW_CASH_TIMES = Array.from({ length: 14 }, (_, i) => 6 * 60 + i * 15);

/** How often the low-cash check runs, which is also the step between the times. */
export const LOW_CASH_STEP = 15;

/** The minute when it is one of LOW_CASH_TIMES, else null. */
export function normalizeLowCashTime(value) {
  if (value === null || value === undefined || value === '') return null;
  const minute = Number(value);
  return LOW_CASH_TIMES.includes(minute) ? minute : null;
}

/** The time a member chose for the low-cash warning, or null to follow the default. */
export function chosenLowCashTime(user) {
  return normalizeLowCashTime(user?.user_metadata?.low_cash_time);
}

/** When a member's warning goes out. */
export function lowCashTimeOf(user, fallback = DEFAULT_LOW_CASH_TIME) {
  return chosenLowCashTime(user) ?? fallback;
}

/** "8:30 a.m.", "12 p.m." */
export function clockText(minute) {
  const hours = Math.floor(minute / 60);
  const minutes = minute % 60;
  const hour12 = hours % 12 || 12;
  return `${hour12}${minutes ? `:${String(minutes).padStart(2, '0')}` : ''} ${hours < 12 ? 'a.m.' : 'p.m.'}`;
}
