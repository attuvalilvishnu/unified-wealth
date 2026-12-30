/** New York market time, the clock both stock exchanges (New York and Toronto) keep. */

const ZONE = 'America/New_York';

/** The New York day of a moment (ms), as YYYY-MM-DD. */
export function easternDayOf(ms) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(ms));
}

/** A New York wall-clock time on a day ('YYYY-MM-DD', 'HH:MM') as an ISO moment, summer time included. */
export function nyMoment(day, hm) {
  const [y, m, d] = day.split('-').map(Number);
  const [h, mi] = hm.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: ZONE,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(new Date(guess));
  const get = (type) => Number(parts.find((p) => p.type === type).value);
  const shown = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
  return new Date(guess + (guess - shown)).toISOString();
}

/** Whether a moment (ISO) falls inside any pause ({ from, to? } ISO; no `to` means still paused). */
export function inPause(pauses, iso) {
  return (pauses || []).some((p) => p.from && iso >= p.from && (!p.to || iso < p.to));
}
