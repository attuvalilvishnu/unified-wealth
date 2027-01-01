const DAY_MS = 24 * 60 * 60 * 1000;
// The usual gap between payments, in days, up to which each label applies.
const STEPS = [
  [10, 'Weekly'],
  [20, 'Twice a month'],
  [45, 'Monthly'],
  [75, 'Every 2 months'],
  [135, 'Quarterly'],
  [250, 'Twice a year'],
  [420, 'Yearly'],
];

/**
 * How often a stock or fund pays, from its recent payments ([{ date: 'YYYY-MM-DD', amount }]):
 * 'Monthly', 'Quarterly' and so on, from the usual (median) gap between its last few payments.
 * Null with fewer than two payments, an irregular gap, or none in the last 15 months.
 */
export function dividendFrequency(dividends, now = Date.now()) {
  if (!Array.isArray(dividends)) return null;
  const times = dividends
    .map((d) => Date.parse(`${d?.date}T00:00:00Z`))
    .filter((t) => Number.isFinite(t) && t <= now)
    .sort((a, b) => a - b)
    .slice(-7);
  if (times.length < 2 || now - times.at(-1) > 456 * DAY_MS) return null;
  const gaps = times
    .slice(1)
    .map((t, i) => (t - times[i]) / DAY_MS)
    .sort((a, b) => a - b);
  const mid = Math.floor(gaps.length / 2);
  const gap = gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
  return STEPS.find(([most]) => gap <= most)?.[1] ?? null;
}

const PER_YEAR = {
  Weekly: 52,
  'Twice a month': 24,
  Monthly: 12,
  'Every 2 months': 6,
  Quarterly: 4,
  'Twice a year': 2,
  Yearly: 1,
};

/**
 * The yield (%) its regular payment makes in a year at this price: the usual (median) payment of
 * the last year times how often it pays, so a one-off special payment does not count. Null
 * without payments in the last year or a regular schedule (`knownFrequency`, such as 'Monthly',
 * stands in when there are too few payments to tell).
 */
export function regularDividendYield(dividends, price, now = Date.now(), knownFrequency = null) {
  // A new fund with one payment so far: how often it pays comes from its fund page instead
  const often = PER_YEAR[dividendFrequency(dividends, now) ?? knownFrequency];
  const yearAgo = now - 365 * DAY_MS;
  const amounts = (Array.isArray(dividends) ? dividends : [])
    .filter((d) => {
      const t = Date.parse(`${d?.date}T00:00:00Z`);
      return Number.isFinite(t) && t > yearAgo && t <= now && Number(d.amount) > 0;
    })
    .map((d) => Number(d.amount))
    .sort((a, b) => a - b);
  if (!often || amounts.length === 0 || !(price > 0)) return null;
  const mid = Math.floor(amounts.length / 2);
  const usual = amounts.length % 2 ? amounts[mid] : (amounts[mid - 1] + amounts[mid]) / 2;
  return Number((((usual * often) / price) * 100).toFixed(2));
}

function paidWithinYear(dividends, now) {
  const yearAgo = now - 365 * DAY_MS;
  return (Array.isArray(dividends) ? dividends : []).some((d) => {
    const t = Date.parse(`${d?.date}T00:00:00Z`);
    return Number.isFinite(t) && t > yearAgo && t <= now && Number(d.amount) > 0;
  });
}

/**
 * The dividend yield (%) to show: Yahoo's figure, unless it is far off what the regular payments
 * make at today's price. Yahoo works some out from a dividend in another currency than the price
 * (a Korean share's won over its US dollar price, say), which can make 9,000%. Then, and when
 * Yahoo has none, the regular payments' own yield; null when neither can be trusted.
 */
export function checkedDividendYield(yahooPct, dividends, price, now = Date.now(), knownFrequency = null) {
  const regular = regularDividendYield(dividends, price, now, knownFrequency);
  const yahoo = Number.isFinite(yahooPct) && yahooPct >= 0 ? yahooPct : null;
  if (yahoo === null) return regular;
  // 0% for a fund that paid in the last year (a new fund, say) is not its yield
  if (yahoo === 0 && paidWithinYear(dividends, now)) return regular;
  if (regular === null) return yahoo > 100 ? null : yahoo;
  const ratio = yahoo > regular ? yahoo / regular : regular / Math.max(yahoo, 1e-9);
  return ratio > 3 ? regular : yahoo;
}
