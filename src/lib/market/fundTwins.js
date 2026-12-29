/**
 * Funds that do the same job: each group follows one index (or, for the all-in-one funds, near
 * the same mix), trades in one currency and is hedged or not alike, so one can stand in for
 * another without changing what you own. The fees (MER) come live from the market data, so only
 * who belongs together is kept here.
 *
 * `swap` marks a fund that holds a swap on the index instead of the stocks (Global X's HXS, HXQ,
 * HXT): no payouts, so it is taxed differently and is only matched with another swap fund.
 * `close` marks a group of near twins: the same aim and mix, not one index (the weights differ a
 * little).
 *
 * Index sources: each fund's own fact sheet (iShares, Vanguard, BMO, Global X, Invesco, Schwab,
 * State Street).
 */
export const TWIN_GROUPS = [
  { name: 'S&P 500', members: ['VFV.TO', 'XUS.TO', 'ZSP.TO', { symbol: 'HXS.TO', swap: true }] },
  { name: 'S&P 500, hedged to CAD', members: ['XSP.TO', 'VSP.TO', 'ZUE.TO'] },
  { name: 'S&P 500, in USD', members: ['VOO', 'IVV', 'SPLG', 'SPY'] },
  { name: 'Nasdaq-100, in USD', members: ['QQQ', 'QQQM'] },
  {
    name: 'Nasdaq-100',
    members: ['QQC.TO', 'ZNQ.TO', 'XQQU.TO', { symbol: 'HXQ.TO', swap: true }],
  },
  { name: 'Nasdaq-100, hedged to CAD', members: ['XQQ.TO', 'ZQQ.TO'] },
  { name: 'US total market, in USD', members: ['VTI', 'ITOT', 'SCHB'] },
  { name: 'US total market', members: ['VUN.TO', 'XUU.TO'] },
  {
    name: 'Canadian stocks',
    members: ['XIC.TO', 'VCN.TO', 'ZCN.TO', { symbol: 'HXT.TO', swap: true }],
  },
  { name: 'Canadian bonds', members: ['ZAG.TO', 'XBB.TO', 'VAB.TO'] },
  { name: 'Developed markets abroad', members: ['XEF.TO', 'VIU.TO', 'ZEA.TO'] },
  { name: 'Developed markets abroad, in USD', members: ['VEA', 'IEFA'] },
  { name: 'Emerging markets', members: ['XEC.TO', 'VEE.TO', 'ZEM.TO'] },
  { name: 'Emerging markets, in USD', members: ['VWO', 'IEMG'] },
  { name: 'The world outside the US, in USD', members: ['VXUS', 'IXUS'] },
  { name: 'The world outside Canada', members: ['XAW.TO', 'VXC.TO'] },
  { name: 'All-equity, all in one', close: true, members: ['XEQT.TO', 'VEQT.TO', 'ZEQT.TO'] },
  { name: 'Growth (80/20), all in one', close: true, members: ['XGRO.TO', 'VGRO.TO', 'ZGRO.TO'] },
  {
    name: 'Balanced (60/40), all in one',
    close: true,
    members: ['XBAL.TO', 'VBAL.TO', 'ZBAL.TO'],
  },
];

/** A Canadian listing is found with or without its '.TO'. */
const keyOf = (symbol) =>
  String(symbol || '')
    .trim()
    .toUpperCase()
    .replace(/\.TO$/, '');

const GROUP_OF = new Map();
for (const group of TWIN_GROUPS) {
  const members = group.members.map((m) => (typeof m === 'string' ? { symbol: m } : m));
  const full = { ...group, members };
  for (const m of members) GROUP_OF.set(keyOf(m.symbol), { group: full, member: m });
}

/** The symbols to know the fees of, to find the twins of these: themselves and their twins. */
export function twinSymbols(symbols) {
  const out = new Set();
  for (const s of symbols) {
    const found = GROUP_OF.get(keyOf(s));
    if (found) for (const m of found.group.members) out.add(m.symbol);
  }
  return [...out];
}

/** Fees this close are the same fee: the figures are rounded to 0.01. */
const MIN_GAP_PCT = 0.02;

/**
 * The cheapest twin of a fund, or null: { symbol (written as the fund's own is, with or without
 * '.TO'), merPct, ownMerPct, gapPct, group, close }. `merOf(symbol)` gives a fund's MER in %,
 * or null when not known; a twin without a known fee is left out. With `amount`, `savesPerYear`
 * is the fee saved a year on it.
 */
export function cheaperTwin(symbol, merOf, { amount } = {}) {
  const found = GROUP_OF.get(keyOf(symbol));
  if (!found) return null;
  const own = Number(merOf(found.member.symbol));
  if (!Number.isFinite(own)) return null;
  let best = null;
  for (const m of found.group.members) {
    if (m === found.member || Boolean(m.swap) !== Boolean(found.member.swap)) continue;
    const mer = merOf(m.symbol);
    if (mer === null || mer === undefined || !Number.isFinite(Number(mer))) continue;
    if (own - Number(mer) >= MIN_GAP_PCT - 1e-9 && (!best || Number(mer) < best.merPct)) {
      best = { member: m, merPct: Number(mer) };
    }
  }
  if (!best) return null;
  const bare = !/\.TO$/i.test(String(symbol).trim());
  const gapPct = Number((own - best.merPct).toFixed(2));
  const value = Number(amount);
  return {
    symbol: bare ? keyOf(best.member.symbol) : best.member.symbol,
    merPct: best.merPct,
    ownMerPct: own,
    gapPct,
    group: found.group.name,
    close: Boolean(found.group.close),
    savesPerYear: Number.isFinite(value) && value > 0 ? (value * gapPct) / 100 : null,
  };
}

/**
 * When a fund is already the cheapest of its twins: { group, close, merPct, twins } (the twins
 * with a known fee, as written without '.TO'), else null. Ties count as the cheapest.
 */
export function cheapestOfTwins(symbol, merOf) {
  const found = GROUP_OF.get(keyOf(symbol));
  if (!found) return null;
  const own = Number(merOf(found.member.symbol));
  if (!Number.isFinite(own)) return null;
  const twins = found.group.members.filter((m) => {
    if (m === found.member || Boolean(m.swap) !== Boolean(found.member.swap)) return false;
    const mer = merOf(m.symbol);
    return mer !== null && mer !== undefined && Number.isFinite(Number(mer));
  });
  if (!twins.length || cheaperTwin(symbol, merOf)) return null;
  return {
    group: found.group.name,
    close: Boolean(found.group.close),
    merPct: own,
    twins: twins.map((m) => keyOf(m.symbol)),
    twinSymbols: twins.map((m) => m.symbol),
  };
}

/** How a fund's symbol reads: without '.TO'. */
export const twinName = (symbol) => keyOf(symbol);
