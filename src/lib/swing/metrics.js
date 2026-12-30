/**
 * Figures every Swing summary shares, so each strategy is measured the same way.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

// Where the comparison tables start, when every strategy's prices reach back that far
export const COMMON_START = '2017-10-24';

/** Calendar days from one 'YYYY-MM-DD' day to another, weekends and holidays included. */
export function calendarDays(fromDay, toDay) {
  if (!fromDay || !toDay) return 0;
  return Math.round(
    (Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${fromDay}T00:00:00Z`)) / DAY_MS,
  );
}

/**
 * The yearly rate in percent, by calendar time: (end / start)^(365.25 / calendar days) - 1.
 * Null under half a year, where a yearly rate says little.
 */
export function calendarCagrPct(growth, fromDay, toDay) {
  const days = calendarDays(fromDay, toDay);
  if (!(growth > 0) || days < 365.25 / 2) return null;
  return (growth ** (365.25 / days) - 1) * 100;
}
