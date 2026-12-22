import { marketDayOf } from '../portfolio/dayChange';

const DAY_MS = 86400000;
const iso = (date) => date.toISOString().slice(0, 10);
const utc = (year, month, day) => new Date(Date.UTC(year, month - 1, day));
const addDays = (date, days) => new Date(date.getTime() + days * DAY_MS);

/** The nth given weekday (0 = Sunday) of a month; n = -1 is the last one. */
function nthWeekday(year, month, weekday, n) {
  if (n < 0) {
    const last = utc(year, month + 1, 0);
    return addDays(last, -((last.getUTCDay() - weekday + 7) % 7));
  }
  const first = utc(year, month, 1);
  return addDays(first, ((weekday - first.getUTCDay() + 7) % 7) + (n - 1) * 7);
}

function goodFriday(year) {
  // Easter Sunday, by the anonymous Gregorian method.
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3);
  const h = (19 * a + d + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return addDays(utc(year, Math.floor(n / 31), (n % 31) + 1), -2);
}

/** A holiday on a weekend moves to Monday, or for the US also from Saturday to Friday. */
function observed(date, saturdayToFriday) {
  const weekday = date.getUTCDay();
  if (weekday === 0) return addDays(date, 1);
  if (weekday === 6) return addDays(date, saturdayToFriday ? -1 : 2);
  return date;
}

function usHolidays(year) {
  const newYear = utc(year, 1, 1);
  return [
    // The exchange stays open on the Friday before a Saturday New Year's Day.
    ["New Year's Day", newYear.getUTCDay() === 6 ? null : observed(newYear, true)],
    ['Martin Luther King Jr. Day', nthWeekday(year, 1, 1, 3)],
    ["Presidents' Day", nthWeekday(year, 2, 1, 3)],
    ['Good Friday', goodFriday(year)],
    ['Memorial Day', nthWeekday(year, 5, 1, -1)],
    ['Juneteenth', observed(utc(year, 6, 19), true)],
    ['Independence Day', observed(utc(year, 7, 4), true)],
    ['Labor Day', nthWeekday(year, 9, 1, 1)],
    ['Thanksgiving', nthWeekday(year, 11, 4, 4)],
    ['Christmas', observed(utc(year, 12, 25), true)],
  ];
}

function canadaHolidays(year) {
  const beforeMay25 = utc(year, 5, 24);
  // Christmas and Boxing Day take the first two weekdays from December 25.
  const christmas = observed(utc(year, 12, 25), false);
  return [
    ["New Year's Day", observed(utc(year, 1, 1), false)],
    ['Family Day', nthWeekday(year, 2, 1, 3)],
    ['Good Friday', goodFriday(year)],
    ['Victoria Day', addDays(beforeMay25, -((beforeMay25.getUTCDay() + 6) % 7))],
    ['Canada Day', observed(utc(year, 7, 1), false)],
    ['Civic Holiday', nthWeekday(year, 8, 1, 1)],
    ['Labour Day', nthWeekday(year, 9, 1, 1)],
    ['Thanksgiving', nthWeekday(year, 10, 1, 2)],
    ['Christmas', christmas],
    ['Boxing Day', christmas.getUTCDay() === 5 ? addDays(christmas, 3) : addDays(christmas, 1)],
  ];
}

/** The name of the holiday that closes a market on a day (YYYY-MM-DD), else null. */
function holidayOn(market, day) {
  const holidays = (market === 'us' ? usHolidays : canadaHolidays)(Number(day.slice(0, 4)));
  return holidays.find(([, date]) => date && iso(date) === day)?.[0] ?? null;
}

const OPENS = 9 * 60 + 30;
const CLOSES = 16 * 60;
const CLOSES_EARLY = 13 * 60;

/** Days that end at 1 p.m., when they are market days at all. */
function closesEarly(market, date) {
  const monthDay = iso(date).slice(5);
  if (monthDay === '12-24') return true;
  if (market === 'canada') return false;
  const dayAfterThanksgiving = addDays(nthWeekday(date.getUTCFullYear(), 11, 4, 4), 1);
  return monthDay === '07-03' || iso(date) === iso(dayAfterThanksgiving);
}

/** Opening and closing time of a market on a day (YYYY-MM-DD), in minutes of the day; or null. */
export function marketHoursOn(market, day) {
  const date = new Date(`${day}T00:00:00Z`);
  if (date.getUTCDay() % 6 === 0) return null;
  if (holidayOn(market, day)) return null;
  return { opens: OPENS, closes: closesEarly(market, date) ? CLOSES_EARLY : CLOSES };
}

/** The day itself when the market is open on it, else the next day that it is. */
export function marketDayFrom(market, day) {
  let date = new Date(`${day}T00:00:00Z`);
  while (!marketHoursOn(market, iso(date))) date = addDays(date, 1);
  return iso(date);
}

/** The calendar day `days` after a day (YYYY-MM-DD). */
export const dayAfter = (day, days = 1) => iso(addDays(new Date(`${day}T00:00:00Z`), days));

/** What is unusual about a weekday at the exchanges: { title, detail }, or null. */
export function marketNoteOn(day) {
  if (new Date(`${day}T00:00:00Z`).getUTCDay() % 6 === 0) return null;
  const us = marketHoursOn('us', day);
  const canada = marketHoursOn('canada', day);
  if (!us || !canada) {
    return {
      title: us ? 'Canadian market closed' : canada ? 'US market closed' : 'Markets closed',
      detail: holidayOn(us ? 'canada' : 'us', day),
    };
  }
  const usEarly = us.closes === CLOSES_EARLY;
  const canadaEarly = canada.closes === CLOSES_EARLY;
  if (!usEarly && !canadaEarly) return null;
  return {
    title: usEarly && canadaEarly ? 'Markets close early' : `${usEarly ? 'US' : 'Canadian'} market closes early`,
    detail: `at ${clockLabel(CLOSES_EARLY)}`,
  };
}

// Toronto and New York share the same time.
const easternTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Toronto',
  hour: '2-digit',
  minute: '2-digit',
});

function minuteOfDay(now) {
  const [hours, minutes] = easternTime.format(new Date(now)).split(':').map(Number);
  return hours * 60 + minutes;
}

/** Whether it is `minute` (after midnight) in New York, or less than `within` minutes later. */
export function isEasternTime(now, minute, within) {
  const since = minuteOfDay(now) - minute;
  return since >= 0 && since < within;
}

/**
 * The notification when a market opened or closed in the last `within` minutes, else null.
 * `dayDone` is set once no market trades any more that day.
 */
export function marketBell(now = Date.now(), within = 30) {
  const day = marketDayOf(now);
  const minute = minuteOfDay(now);
  const isNow = (time) => minute >= time && minute < time + within;
  const us = marketHoursOn('us', day);
  const canada = marketHoursOn('canada', day);

  const usOpens = us && isNow(us.opens);
  const canadaOpens = canada && isNow(canada.opens);
  if (usOpens && canadaOpens) {
    return { title: 'The market is open', body: 'Canadian and US stocks are now trading.' };
  }
  if (usOpens) {
    return { title: 'The US market is open', body: 'The Canadian market is closed for a holiday.' };
  }
  if (canadaOpens) {
    return { title: 'The Canadian market is open', body: 'The US market is closed for a holiday.' };
  }

  const early = (market) => (market.closes === CLOSES_EARLY ? ' It closed early today.' : '');
  const usCloses = us && isNow(us.closes);
  const canadaCloses = canada && isNow(canada.closes);
  const dayDone = [us, canada].every((market) => !market || minute >= market.closes);
  if (usCloses && canadaCloses) {
    return {
      title: 'The market is closed',
      body: `Canadian and US trading is done for the day.${early(us)}`,
      dayDone,
    };
  }
  if (usCloses) {
    return {
      title: 'The US market is closed',
      body: `US trading is done for the day.${early(us)}`,
      dayDone,
    };
  }
  if (canadaCloses) {
    return {
      title: 'The Canadian market is closed',
      body: `Canadian trading is done for the day.${early(canada)}`,
      dayDone,
    };
  }
  return null;
}

const clockLabel = (time) => {
  const hours = Math.floor(time / 60);
  const minutes = time % 60;
  return `${((hours + 11) % 12) + 1}${minutes ? `:${String(minutes).padStart(2, '0')}` : ''} ${
    hours < 12 ? 'a.m.' : 'p.m.'
  } ET`;
};
const weekdayLabel = new Intl.DateTimeFormat('en-CA', { weekday: 'long', timeZone: 'UTC' });
const marketName = (us, canada) =>
  us && canada ? 'Market' : us ? 'US market' : 'Canadian market';

/** Whether stocks trade right now, and when that changes next: { isOpen, label, detail }. */
export function marketStatus(now = Date.now()) {
  const today = marketDayOf(now);
  const time = minuteOfDay(now);
  const us = marketHoursOn('us', today);
  const canada = marketHoursOn('canada', today);
  const usOpen = Boolean(us) && time >= us.opens && time < us.closes;
  const canadaOpen = Boolean(canada) && time >= canada.opens && time < canada.closes;
  if (usOpen || canadaOpen) {
    return {
      isOpen: true,
      label: `${marketName(usOpen, canadaOpen)} open`,
      detail: !canada
        ? 'Canada closed for a holiday'
        : !us
          ? 'US closed for a holiday'
          : `closes at ${clockLabel((usOpen ? us : canada).closes)}`,
    };
  }

  // Before today's opening time, else the next day a market opens.
  const start = new Date(`${today}T00:00:00Z`);
  for (let days = time < OPENS ? 0 : 1; days < 8; days += 1) {
    const date = addDays(start, days);
    const usNext = marketHoursOn('us', iso(date));
    const canadaNext = marketHoursOn('canada', iso(date));
    if (usNext || canadaNext) {
      const which = usNext && canadaNext ? '' : `${usNext ? 'US' : 'Canada'} `;
      const when = days === 0 ? '' : days === 1 ? 'tomorrow ' : `${weekdayLabel.format(date)} `;
      return {
        isOpen: false,
        label: 'Market closed',
        detail: `${which}opens ${when}at ${clockLabel(OPENS)}`,
      };
    }
  }
  return { isOpen: false, label: 'Market closed', detail: '' };
}
