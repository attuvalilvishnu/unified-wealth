/**
 * Comparing portfolio mixes (for example 50% VFV + 30% XEQT + 20% AAPL against 80% VFV + 20%
 * QQQM) on the Analyse page: what each did over the months all their securities have prices for,
 * and a range of outcomes for the years ahead, from those same months replayed in random order.
 *
 * Everything is in Canadian dollars, with the dividends reinvested. ETF prices already have the
 * fund's expense ratio taken out, so it is shown but never subtracted again. The past is no
 * forecast: the ranges only say what the same months would do in another order.
 */

/**
 * The 15% US tax withheld on dividends paid to Canadians (Canada–US tax convention, Article X).
 * Article XXI exempts trusts for retirement income (RRSP, RRIF, LIRA); the TFSA, FHSA and RESP
 * aren't exempt, so the tax is lost there. In a taxable account it comes back as the foreign tax
 * credit (T2209), so it isn't lost. A Canadian-listed fund holding US stocks (VFV, XEQT) has it
 * withheld inside the fund in every account: its prices and dividends already show it.
 * https://www.canada.ca/en/department-finance/programs/tax-policy/tax-treaties/country/united-states-america-convention-consolidated-1980-1983-1984-1995-1997-2007.html
 */
export const US_WITHHOLDING_RATE = 0.15;

export const MIX_ACCOUNTS = [
  { value: 'TFSA', label: 'TFSA', usWithholding: US_WITHHOLDING_RATE },
  { value: 'RRSP', label: 'RRSP or RRIF', usWithholding: 0 },
  { value: 'FHSA', label: 'FHSA', usWithholding: US_WITHHOLDING_RATE },
  { value: 'RESP', label: 'RESP', usWithholding: US_WITHHOLDING_RATE },
  { value: 'TAXABLE', label: 'Non-registered', usWithholding: 0 },
];

// One for each kind of account, say: all, TFSA, RRSP, FHSA and RESP
export const MAX_MIXES = 5;
// Enough for a whole portfolio, every holding in it
export const MAX_MIX_ROWS = 30;
export const MIX_RUNS = 2000;

const CANADIAN_SUFFIXES = ['.TO', '.V', '.NE', '.CN'];

/** Listed in the US: a dividend from it has the US tax withheld at the source. */
export function isUsListed(symbol, currency) {
  const upper = String(symbol || '').toUpperCase();
  if (String(currency || '').toUpperCase() !== 'USD') return false;
  if (upper.includes('-')) return false; // crypto pairs such as BTC-USD pay no dividends
  return !CANADIAN_SUFFIXES.some((suffix) => upper.endsWith(suffix));
}

/** The share of a dividend lost to tax withheld, for a security in this kind of account. */
export function withholdingFor(symbol, currency, account) {
  if (!isUsListed(symbol, currency)) return 0;
  return MIX_ACCOUNTS.find((a) => a.value === account)?.usWithholding ?? 0;
}

/** The tax withheld as the holdings sit, across all the accounts: see heldWithholding. */
export const HELD_ACCOUNT = 'HELD';

/**
 * How much of each security sits in an account that loses the US tax withheld (TFSA, FHSA,
 * RESP), from holdings as [{ symbol, byAccountCad: { TFSA, RRSP, ... } }]. A security not held
 * counts as the share of all the money in those accounts.
 */
export function heldWithholding(holdings = []) {
  const losing = new Set(MIX_ACCOUNTS.filter((a) => a.usWithholding > 0).map((a) => a.value));
  const bySymbol = {};
  let lost = 0;
  let total = 0;
  for (const h of holdings) {
    const values = Object.entries(h.byAccountCad || {});
    const all = values.reduce((sum, [, v]) => sum + (Number(v) || 0), 0);
    if (!h.symbol || all <= 0) continue;
    const inLosing = values.reduce((sum, [a, v]) => sum + (losing.has(a) ? Number(v) || 0 : 0), 0);
    const before = bySymbol[h.symbol];
    const symbolLost = (before ? before.lost : 0) + inLosing;
    const symbolAll = (before ? before.all : 0) + all;
    bySymbol[h.symbol] = { lost: symbolLost, all: symbolAll };
    lost += inLosing;
    total += all;
  }
  const shares = Object.fromEntries(
    Object.entries(bySymbol).map(([sym, v]) => [sym, v.lost / v.all]),
  );
  return { bySymbol: shares, overall: total > 0 ? lost / total : 0 };
}

/** The share of a dividend lost to tax withheld as the holdings sit, from heldWithholding. */
export function heldWithholdingFor(symbol, currency, held) {
  if (!isUsListed(symbol, currency)) return 0;
  return US_WITHHOLDING_RATE * (held?.bySymbol?.[symbol] ?? held?.overall ?? 0);
}

const monthOf = (date) => String(date || '').slice(0, 7);

/** The month before a 'YYYY-MM' month. */
export function previousMonth(month) {
  const [y, m] = month.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/**
 * Each month's return in Canadian dollars, from the last close of the month before to the last
 * close of the month: `{ total, price }` by 'YYYY-MM' (total counts the dividends with an ex-date
 * in the month, less tax withheld, reinvested at the month's close). A month still under way is
 * left out. USD prices are turned into CAD at the Bank of Canada month-end rate.
 */
export function monthlyReturns({
  history = [],
  dividends = [],
  currency = 'CAD',
  withholding = 0,
  usdCad = {},
}) {
  const closes = new Map();
  let lastDate = '';
  for (const point of history) {
    const close = Number(point?.close);
    if (!point?.date || !(close > 0)) continue;
    closes.set(monthOf(point.date), close);
    if (point.date > lastDate) lastDate = point.date;
  }
  // The month of the last price is still under way unless it is at its very end
  if (lastDate && Number(lastDate.slice(8, 10)) < 28) closes.delete(monthOf(lastDate));
  const paid = new Map();
  for (const d of dividends) {
    const amount = Number(d?.amount);
    if (!d?.date || !(amount > 0)) continue;
    paid.set(monthOf(d.date), (paid.get(monthOf(d.date)) || 0) + amount * (1 - withholding));
  }
  const usd = String(currency).toUpperCase() === 'USD';
  const out = new Map();
  for (const [month, close] of closes) {
    const before = previousMonth(month);
    const prior = closes.get(before);
    if (!prior) continue;
    let fx = 1;
    if (usd) {
      if (!(usdCad[month] > 0) || !(usdCad[before] > 0)) continue;
      fx = usdCad[month] / usdCad[before];
    }
    out.set(month, {
      price: (close / prior) * fx - 1,
      total: ((close + (paid.get(month) || 0)) / prior) * fx - 1,
    });
  }
  return out;
}

/** The mix's rows with a ticker and a weight above zero, the weights as shares of 1. */
export function mixWeights(rows = []) {
  const used = rows
    .map((row) => ({
      symbol: String(row?.symbol || '')
        .trim()
        .toUpperCase(),
      weight: Number(row?.weight) || 0,
    }))
    .filter((row) => row.symbol && row.weight > 0);
  const total = used.reduce((sum, row) => sum + row.weight, 0);
  return {
    total,
    weights: used.map((row) => ({
      symbol: row.symbol,
      share: row.weight / 100,
    })),
  };
}

/**
 * The longest run of months, ending at the latest, in which every security has a return: the
 * same months for every mix, so they are compared over the same markets.
 */
export function commonMonths(returnsBySymbol, symbols) {
  if (!symbols.length) return [];
  const maps = symbols.map((s) => returnsBySymbol[s]);
  if (maps.some((m) => !m || m.size === 0)) return [];
  const shared = [...maps[0].keys()].filter((month) => maps.every((m) => m.has(month))).sort();
  const run = [];
  for (let i = shared.length - 1; i >= 0; i -= 1) {
    if (run.length && previousMonth(run[0]) !== shared[i]) break;
    run.unshift(shared[i]);
  }
  return run;
}

/** The mix's return each month, rebalanced to its weights every month: `{ total, price }[]`. */
export function mixMonthlyReturns(weights, returnsBySymbol, months) {
  return months.map((month) =>
    weights.reduce(
      (acc, { symbol, share }) => {
        const r = returnsBySymbol[symbol].get(month);
        return {
          total: acc.total + share * r.total,
          price: acc.price + share * r.price,
        };
      },
      { total: 0, price: 0 },
    ),
  );
}

/**
 * The months, ending at `latest`, in which every mix has at least one of its securities with a
 * return: as far back as each mix can go, its young securities aside.
 */
export function reachMonths(returnsBySymbol, weightsByMix, latest) {
  const run = [];
  for (let month = latest; month; month = previousMonth(month)) {
    const covered = weightsByMix.every((weights) =>
      weights.some((w) => returnsBySymbol[w.symbol]?.has(month)),
    );
    if (!covered) break;
    run.unshift(month);
  }
  return run;
}

/**
 * The mix's return each month, as `mixMonthlyReturns`, but a security without a return that
 * month (not listed yet) has its share spread over the rest of the mix, in their proportions.
 */
export function spreadMixReturns(weights, returnsBySymbol, months) {
  return months.map((month) => {
    const there = weights.filter((w) => returnsBySymbol[w.symbol]?.has(month));
    const total = there.reduce((a, w) => a + w.share, 0);
    return there.reduce(
      (acc, { symbol, share }) => {
        const r = returnsBySymbol[symbol].get(month);
        return {
          total: acc.total + (share / total) * r.total,
          price: acc.price + (share / total) * r.price,
        };
      },
      { total: 0, price: 0 },
    );
  });
}

/**
 * A security's monthly returns lengthened back with a stand-in's: before its own first month,
 * the months in which every part of the stand-in has a return, at the parts' shares. Its own
 * months are kept as they are. `parts` is [{ returns: Map, share }].
 */
export function withStandIn(own, parts) {
  if (!own?.size || !parts?.length || parts.some((p) => !p.returns?.size)) return own;
  const first = [...own.keys()].sort()[0];
  const out = new Map();
  for (const month of [...parts[0].returns.keys()].sort()) {
    if (month >= first || !parts.every((p) => p.returns.has(month))) continue;
    out.set(
      month,
      parts.reduce(
        (acc, p) => {
          const r = p.returns.get(month);
          return { total: acc.total + p.share * r.total, price: acc.price + p.share * r.price };
        },
        { total: 0, price: 0 },
      ),
    );
  }
  for (const [month, r] of own) out.set(month, r);
  return out;
}

/**
 * Whole calendar years, January to December, the last `years` of them that `months` hold: the
 * months to look back over. Empty when not one whole year is there.
 */
export function wholeYears(months, years) {
  const lastDec = months.findLastIndex((m) => String(m).endsWith('-12'));
  if (lastDec < 0) return [];
  const from = `${Number(String(months[lastDec]).slice(0, 4)) - years + 1}-01`;
  const first = months.findIndex((m) => m >= from && String(m).endsWith('-01'));
  return first < 0 || first > lastDec ? [] : months.slice(first, lastDec + 1);
}

/** What the money would have grown to, month by month: the start, then each month's deposit. */
export function growth(returns, { start = 0, monthly = 0, deposits = null } = {}) {
  const values = [start];
  let value = start;
  returns.forEach((r, i) => {
    // Real deposits can be withdrawals too; the value never goes below nothing
    value = Math.max(0, value * (1 + r) + (deposits ? deposits[i] : monthly));
    values.push(value);
  });
  return values;
}

/** The yearly return, ups and downs, deepest fall and worst 12 months of a run of monthly returns. */
export function mixStats(series) {
  const n = series.length;
  if (n === 0) return null;
  const totals = series.map((r) => r.total);
  const index = growth(totals, { start: 1 });
  const priceIndex = growth(
    series.map((r) => r.price),
    { start: 1 },
  );
  const years = n / 12;
  const annualReturn = index[n] ** (1 / years) - 1;
  const priceAnnualReturn = priceIndex[n] ** (1 / years) - 1;
  const mean = totals.reduce((a, b) => a + b, 0) / n;
  const variance = n > 1 ? totals.reduce((a, r) => a + (r - mean) ** 2, 0) / (n - 1) : 0;
  let peak = index[0];
  let maxDrawdown = 0;
  for (const v of index) {
    if (v > peak) peak = v;
    maxDrawdown = Math.min(maxDrawdown, v / peak - 1);
  }
  let worstYear = null;
  let bestYear = null;
  for (let i = 12; i <= n; i += 1) {
    const r = index[i] / index[i - 12] - 1;
    if (worstYear === null || r < worstYear) worstYear = r;
    if (bestYear === null || r > bestYear) bestYear = r;
  }
  return {
    months: n,
    annualReturn,
    priceAnnualReturn,
    // What the dividends added a year, on top of the price
    dividendAnnualReturn: annualReturn - priceAnnualReturn,
    volatility: Math.sqrt(variance) * Math.sqrt(12),
    maxDrawdown,
    worstYear,
    bestYear,
  };
}

/** A small seeded random number generator (mulberry32), so the same inputs give the same ranges. */
function randomFrom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const percentile = (sorted, p) => {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
};

/**
 * The years ahead, `runs` times: each run strings together 12-month stretches of the past months,
 * starting at random (wrapping round at the end), and takes the same stretches for every mix, so a
 * bad year for the market is bad for all of them at once. Returns, per mix, the low (10th
 * percentile), typical (median) and high (90th) amounts at the end and at each year's end, the
 * chance of ending with less than was put in, and the share of runs each mix ended highest.
 */
export function simulateMixes(
  mixReturns,
  { years = 10, start = 10000, monthly = 0, runs = MIX_RUNS, seed = 1 } = {},
) {
  const n = mixReturns[0]?.length || 0;
  if (!n || mixReturns.some((r) => r.length !== n)) return null;
  const months = Math.max(1, Math.round(years)) * 12;
  const block = Math.min(12, n);
  const random = randomFrom(seed);
  const deposited = start + monthly * months;
  const yearEnds = mixReturns.map(() =>
    Array.from({ length: years }, () => new Float64Array(runs)),
  );
  const finals = mixReturns.map(() => new Float64Array(runs));
  const highest = mixReturns.map(() => 0);
  const values = new Float64Array(mixReturns.length);
  for (let run = 0; run < runs; run += 1) {
    values.fill(start);
    let at = 0;
    for (let m = 0; m < months; m += 1) {
      if (m % block === 0) at = Math.floor(random() * n);
      const idx = (at + (m % block)) % n;
      for (let k = 0; k < mixReturns.length; k += 1)
        values[k] = values[k] * (1 + mixReturns[k][idx]) + monthly;
      if ((m + 1) % 12 === 0)
        for (let k = 0; k < mixReturns.length; k += 1)
          yearEnds[k][(m + 1) / 12 - 1][run] = values[k];
    }
    let best = 0;
    for (let k = 0; k < mixReturns.length; k += 1) {
      finals[k][run] = values[k];
      if (values[k] > values[best]) best = k;
    }
    highest[best] += 1;
  }
  return {
    years,
    runs,
    deposited,
    mixes: finals.map((final, k) => {
      const sorted = Array.from(final).sort((a, b) => a - b);
      return {
        low: percentile(sorted, 0.1),
        typical: percentile(sorted, 0.5),
        high: percentile(sorted, 0.9),
        belowDeposits: sorted.filter((v) => v < deposited).length / runs,
        endedHighest: highest[k] / runs,
        byYear: yearEnds[k].map((ends) => {
          const s = Array.from(ends).sort((a, b) => a - b);
          return {
            low: percentile(s, 0.1),
            typical: percentile(s, 0.5),
            high: percentile(s, 0.9),
          };
        }),
      };
    }),
  };
}

/** The dividends paid over the last 12 months as a share of the price, less tax withheld. */
export function trailingYield({ dividends = [], price, withholding = 0, asOf }) {
  if (!(price > 0) || !asOf) return null;
  const from = new Date(`${asOf}T00:00:00Z`);
  from.setUTCFullYear(from.getUTCFullYear() - 1);
  const since = from.toISOString().slice(0, 10);
  const paid = dividends
    .filter((d) => d.date > since && d.date <= asOf)
    .reduce((sum, d) => sum + Number(d.amount || 0), 0);
  return (paid * (1 - withholding)) / price;
}

/** A weighted figure for a mix, and the weight it couldn't count (a missing figure). */
export function weighted(weights, valueOf) {
  let value = 0;
  let missing = 0;
  for (const { symbol, share } of weights) {
    const v = valueOf(symbol);
    if (v === null || v === undefined || !Number.isFinite(v)) missing += share;
    else value += share * v;
  }
  return { value, missing };
}

/**
 * The dividends the money would have earned, month by month, in CAD and after tax withheld: each
 * month, the value at its start times the dividend part of its return (total less price). They
 * are reinvested, as in `growth`. Returns the last 12 months' and the whole period's.
 */
export function pastDividends(series, { start = 0, monthly = 0, deposits = null } = {}) {
  let value = start;
  const byMonth = [];
  series.forEach((r, i) => {
    byMonth.push(value * Math.max(0, r.total - r.price));
    value = Math.max(0, value * (1 + r.total) + (deposits ? deposits[i] : monthly));
  });
  return {
    lastYear: byMonth.slice(-12).reduce((a, b) => a + b, 0),
    total: byMonth.reduce((a, b) => a + b, 0),
  };
}

/**
 * The past run, a calendar year at a time (January to December); the first and the latest year
 * may be part years. For each, the value at its end, its own return (the months chained, deposits
 * aside), the dividends paid in it, and what had been put in by its end.
 */
export function pastByYear(series, months, { start = 0, monthly = 0, deposits = null } = {}) {
  const out = [];
  let value = start;
  let putIn = start;
  let i = 0;
  while (i < series.length) {
    const year = String(months[i]).slice(0, 4);
    let size = 1;
    while (i + size < series.length && String(months[i + size]).slice(0, 4) === year) size += 1;
    let chained = 1;
    let dividends = 0;
    for (let m = i; m < i + size; m += 1) {
      const r = series[m];
      dividends += value * Math.max(0, r.total - r.price);
      chained *= 1 + r.total;
      const added = deposits ? deposits[m] : monthly;
      value = Math.max(0, value * (1 + r.total) + added);
      putIn += added;
    }
    out.push({
      year,
      from: months[i],
      to: months[i + size - 1],
      months: size,
      value,
      putIn,
      returnRate: chained - 1,
      dividends,
    });
    i += size;
  }
  return out;
}

/**
 * The dividends each year ahead, at today's yield: the yield on the typical amount over the year
 * (the average of the typical amounts at its start and end, the start amount for the first), and
 * their total. An estimate: the yield and the amounts will both move.
 */
export function dividendsByYear(byYear, { start = 0, yieldRate = 0 } = {}) {
  let before = start;
  const years = byYear.map((y, i) => {
    const paid = yieldRate * ((before + y.typical) / 2);
    before = y.typical;
    return { year: i + 1, paid };
  });
  return { years, total: years.reduce((sum, y) => sum + y.paid, 0) };
}

/**
 * The broad Canadian bond fund the lower and medium risk suggestions add (BMO Aggregate Bond
 * Index ETF): bonds are the usual way to make a portfolio of stocks swing less.
 */
export const SUGGESTION_BOND = 'ZAG.TO';

/**
 * The yearly ups and downs of a security over its last `months` months (at least 24), or null.
 */
export function recentVolatility(returns, months = 60) {
  const totals = [...returns.keys()]
    .sort()
    .slice(-months)
    .map((m) => returns.get(m).total);
  if (totals.length < 24) return null;
  const mean = totals.reduce((a, b) => a + b, 0) / totals.length;
  const variance = totals.reduce((a, r) => a + (r - mean) ** 2, 0) / (totals.length - 1);
  return Math.sqrt(variance) * Math.sqrt(12);
}

/** Shares of 1 as whole percents adding up to 100 (largest remainder), smallest dropped. */
export function wholePercents(shares) {
  // Whole percents read best; if a small holding would round to 0%, tenths keep it in
  const inSteps = (perHundred) => {
    const raw = shares.map((s) => ({ ...s, units: s.share * 100 * perHundred }));
    const floors = raw.map((s) => Math.floor(s.units + 1e-9));
    let left = 100 * perHundred - floors.reduce((a, b) => a + b, 0);
    const order = raw.map((s, i) => [s.units - floors[i], i]).sort((a, b) => b[0] - a[0]);
    for (const [, i] of order) {
      if (left <= 0) break;
      floors[i] += 1;
      left -= 1;
    }
    return raw.map((s, i) => ({ symbol: s.symbol, units: floors[i] }));
  };
  let perHundred = 1;
  let steps = inSteps(1);
  if (steps.some((s, i) => s.units === 0 && shares[i].share > 0)) {
    perHundred = 10;
    steps = inSteps(10);
  }
  return steps
    .filter((s) => s.units > 0)
    .map((s) => ({ symbol: s.symbol, weight: String(+(s.units / perHundred).toFixed(1)) }))
    .sort((a, b) => Number(b.weight) - Number(a.weight));
}

/** The weights leaned toward the steadier (`power` -1) or the more volatile (`power` 1) holdings. */
function tilted(weights, volOf, power) {
  const known = weights.filter((w) => volOf[w.symbol] > 0);
  if (!known.length) return weights;
  const avg =
    known.reduce((a, w) => a + w.share * volOf[w.symbol], 0) /
    known.reduce((a, w) => a + w.share, 0);
  const leaned = weights.map((w) => ({
    symbol: w.symbol,
    share: w.share * (volOf[w.symbol] > 0 ? (volOf[w.symbol] / avg) ** power : 1),
  }));
  const total = leaned.reduce((a, w) => a + w.share, 0);
  return leaned.map((w) => ({ symbol: w.symbol, share: w.share / total }));
}

/**
 * Three versions of a portfolio, from its own holdings: lower risk (60% of it leaned toward its
 * steadier holdings, 40% the bond fund), medium (80% as it is, 20% the bond fund) and higher (all
 * of it, leaned toward its more volatile holdings). `weights` are shares of 1, `volOf` each
 * holding's yearly ups and downs. A holding already in the bond fund is merged with it. At most
 * `maxRows` securities each, as the mixes allow. An illustration from past prices, not advice.
 */
export function suggestMixes(
  weights,
  volOf,
  { bond = SUGGESTION_BOND, maxRows = MAX_MIX_ROWS } = {},
) {
  const stocks = weights.filter((w) => w.symbol !== bond).slice(0, maxRows - 1);
  const held = stocks.reduce((a, w) => a + w.share, 0);
  if (!held) return null;
  const norm = stocks.map((w) => ({ symbol: w.symbol, share: w.share / held }));
  const withBond = (parts, bondShare) => [
    ...parts.map((w) => ({ symbol: w.symbol, share: w.share * (1 - bondShare) })),
    { symbol: bond, share: bondShare },
  ];
  return {
    lower: wholePercents(withBond(tilted(norm, volOf, -1), 0.4)),
    medium: wholePercents(withBond(norm, 0.2)),
    higher: wholePercents(tilted(norm, volOf, 1)),
  };
}

/**
 * Which of the comparison's accounts an account of this type counts as, for the tax withheld:
 * RRSP, RRIF, LIRA and LIF as the RRSP; TFSA, FHSA and RESP as themselves; any other (cash,
 * margin, non-registered) as a taxable account.
 */
export function mixAccountOf(type) {
  const t = String(type || '').toUpperCase();
  if (t.includes('TFSA')) return 'TFSA';
  if (t.includes('FHSA')) return 'FHSA';
  if (t.includes('RESP')) return 'RESP';
  if (/RRSP|RRIF|LIRA|\bLIF\b|\bRSP\b/.test(t)) return 'RRSP';
  return 'TAXABLE';
}

/**
 * The money that went in and out each month, in CAD, for each kind of account and for all of
 * them ('ALL'): deposits, contributions, transfers in and grants less withdrawals and transfers
 * out. Moves between two of one's own accounts cancel out within a kind and in 'ALL'.
 * `flowOf(tx)` gives a transaction's signed amount in CAD, or null when it is not money in or out.
 */
export function depositsByMonth(transactions = [], accounts = [], flowOf) {
  const kindOf = new Map(accounts.map((a) => [a.id, mixAccountOf(a.accountType)]));
  const out = { ALL: new Map() };
  for (const tx of transactions) {
    const amount = flowOf(tx);
    const month = String(tx?.transactionDate || '').slice(0, 7);
    if (!amount || !/^\d{4}-\d{2}$/.test(month)) continue;
    const kind = kindOf.get(tx.accountId) || 'TAXABLE';
    for (const key of ['ALL', kind]) {
      if (!out[key]) out[key] = new Map();
      out[key].set(month, (out[key].get(month) || 0) + amount);
    }
  }
  return out;
}

/**
 * Real deposits lined up with the months compared: what went in before the first month (the
 * start), then each month's own. Null when nothing went in.
 */
export function realDeposits(byMonth, months) {
  if (!byMonth || byMonth.size === 0 || months.length === 0) return null;
  let start = 0;
  for (const [month, amount] of byMonth) if (month < months[0]) start += amount;
  const each = months.map((m) => byMonth.get(m) || 0);
  if (start <= 0 && each.every((d) => d === 0)) return null;
  return { start: Math.max(0, start), each };
}
